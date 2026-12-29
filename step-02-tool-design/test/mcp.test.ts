import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

const PROTOCOL_VERSION = "2026-07-28";

type ToolResult = {
	content: { type: string; text: string }[];
	// any: each test knows the shape of the tool it calls.
	structuredContent?: any;
	isError?: boolean;
	tools?: { name: string; description?: string; annotations?: Record<string, boolean> }[];
};

/** Sends one MCP request the way a 2026-07-28 client does, with no handshake first. */
async function mcp(method: string, params: Record<string, unknown> = {}) {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		Accept: "application/json, text/event-stream",
		"MCP-Protocol-Version": PROTOCOL_VERSION,
		"Mcp-Method": method,
	};
	if (method === "tools/call") headers["Mcp-Name"] = String(params.name);

	const response = await exports.default.fetch("https://example.com/mcp", {
		method: "POST",
		headers,
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method,
			params: {
				...params,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
					"io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	});
	return (await response.json()) as { result?: ToolResult; error?: { message: string } };
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
	const reply = await mcp("tools/call", { name, arguments: args });
	if (!reply.result) throw new Error(`No result from ${name}: ${JSON.stringify(reply.error)}`);
	return reply.result;
}

const ali = {
	title: "Karachi Foods: Ali wants a price list on Friday",
	body: "Called Ali at Karachi Foods. He wants a price list on Friday.",
	tags: ["price list"],
};

// Every test starts with no notes.
beforeEach(async () => {
	const { keys } = await env.NOTES.list();
	await Promise.all(keys.map((key) => env.NOTES.delete(key.name)));
});

describe("the four notes tools", () => {
	it("are listed with the right safety hints", async () => {
		const tools = (await mcp("tools/list")).result?.tools ?? [];
		const hints = Object.fromEntries(
			tools.map((tool) => [tool.name, [tool.annotations?.readOnlyHint, tool.annotations?.destructiveHint]]),
		);
		expect(hints).toEqual({
			list_notes: [true, false],
			get_note: [true, false],
			create_note: [false, false],
			delete_note: [false, true],
		});
	});

	it("save a note, list it, read it and delete it", async () => {
		const created = await call("create_note", ali);
		const id = created.structuredContent.id;

		const listed = await call("list_notes");
		expect(listed.structuredContent.notes).toEqual([created.structuredContent]);

		const read = await call("get_note", { id });
		expect(read.structuredContent).toMatchObject({ id, ...ali });

		const deleted = await call("delete_note", { id });
		expect(deleted.structuredContent).toEqual({ id, title: ali.title, deleted: true });
		expect((await call("get_note", { id })).isError).toBe(true);
	});
});

describe("list_notes", () => {
	it("leaves out the body, and pages through the notes without repeating one", async () => {
		for (let i = 1; i <= 5; i++) await call("create_note", { title: `Note ${i}`, body: "SECRET BODY" });

		const first = await call("list_notes", { limit: 3 });
		expect(first.structuredContent.notes).toHaveLength(3);
		expect(JSON.stringify(first)).not.toContain("SECRET BODY");

		const second = await call("list_notes", { limit: 3, cursor: first.structuredContent.nextCursor });
		expect(second.structuredContent.nextCursor).toBeUndefined();

		const titles = [...first.structuredContent.notes, ...second.structuredContent.notes].map((n) => n.title);
		expect(titles.sort()).toEqual(["Note 1", "Note 2", "Note 3", "Note 4", "Note 5"]);
	});

	it("shows the newest note first", async () => {
		await call("create_note", { title: "Older", body: "x" });
		await new Promise((resolve) => setTimeout(resolve, 5));
		await call("create_note", { title: "Newer", body: "x" });
		const { notes } = (await call("list_notes")).structuredContent;
		expect(notes.map((note: { title: string }) => note.title)).toEqual(["Newer", "Older"]);
	});

	it("says so when there are no notes", async () => {
		const reply = await call("list_notes");
		expect(reply.isError).toBeFalsy();
		expect(reply.content[0]?.text).toBe("There are no notes to show.");
	});
});

describe("errors the model can act on", () => {
	it.each(["get_note", "delete_note"])("%s with an unknown ID says what to do next", async (tool) => {
		const reply = await call(tool, { id: "missing" });
		expect(reply.isError).toBe(true);
		expect(reply.content[0]?.text).toBe(
			"No note found with id 'missing'. Check the ID or call list_notes to see available note IDs.",
		);
	});

	it.each([
		["no title", { body: "x" }, "title"],
		["an empty body", { title: "x", body: "   " }, "body"],
		["a title that is too long", { title: "x".repeat(121), body: "x" }, "title"],
		["a title on two lines", { title: "one\ntwo", body: "x" }, "title"],
		["six tags", { title: "x", body: "x", tags: ["1", "2", "3", "4", "5", "6"] }, "tags"],
	])("create_note refuses %s, names the field and saves nothing", async (_case, args, field) => {
		const reply = await call("create_note", args);
		expect(reply.isError).toBe(true);
		expect(reply.content[0]?.text).toContain(field);
		expect((await call("list_notes")).structuredContent.notes).toEqual([]);
	});
});

it("the longest allowed title and tags, in Urdu, still fit in KV", async () => {
	const reply = await call("create_note", {
		title: "ن".repeat(120),
		body: "x".repeat(5_000),
		tags: Array.from({ length: 5 }, () => "ن".repeat(30)),
	});
	expect(reply.isError).toBeFalsy();
});

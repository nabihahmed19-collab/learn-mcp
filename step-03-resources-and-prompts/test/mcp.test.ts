import { createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index.ts";

const PROTOCOL_VERSION = "2026-07-28";

type ToolResult = {
	content: { type: string; text: string }[];
	// any: each test knows the shape of the tool it calls.
	structuredContent?: any;
	isError?: boolean;
	tools?: { name: string; description?: string; annotations?: Record<string, boolean> }[];
};

/** Sends one MCP request the way a 2026-07-28 client does, with no handshake first. */
function mcpRequest(method: string, params: Record<string, unknown> = {}): Request<unknown, IncomingRequestCfProperties> {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		Accept: "application/json, text/event-stream",
		"MCP-Protocol-Version": PROTOCOL_VERSION,
		"Mcp-Method": method,
	};
	if (method === "tools/call") headers["Mcp-Name"] = String(params.name);
	if (method === "prompts/get") headers["Mcp-Name"] = String(params.name);
	if (method === "resources/read") headers["Mcp-Name"] = String(params.uri);

	return new Request("https://example.com/mcp", {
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
}

// any: resources and prompts each have their own result shape, which the test checks.
type Reply<T = any> = { result?: T; error?: { code: number; message: string; data?: { uri?: string } } };

async function mcp<T = any>(method: string, params: Record<string, unknown> = {}): Promise<Reply<T>> {
	return (await exports.default.fetch(mcpRequest(method, params))).json();
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
	const reply = await mcp<ToolResult>("tools/call", { name, arguments: args });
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
		const tools = (await mcp<ToolResult>("tools/list")).result?.tools ?? [];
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

describe("notes as resources", () => {
	it("a new note is listed, and can be read by its address", async () => {
		const { id } = (await call("create_note", ali)).structuredContent;

		const { result: list } = await mcp("resources/list");
		expect(list.resources).toMatchObject([{ uri: `note://${id}`, title: ali.title, mimeType: "text/plain" }]);
		expect(JSON.stringify(list)).not.toContain(ali.body);

		const { result: read } = await mcp("resources/read", { uri: `note://${id}` });
		expect(read.contents).toHaveLength(1);
		expect(read.contents[0]).toMatchObject({ uri: `note://${id}`, mimeType: "text/plain" });
		expect(read.contents[0].text).toContain(ali.body);
		expect(read).toMatchObject({ ttlMs: 0, cacheScope: "private" });
	});

	it("offers a template, so an address that is not in the menu still works", async () => {
		const { result } = await mcp("resources/templates/list");
		expect(result.resourceTemplates).toMatchObject([{ uriTemplate: "note://{id}" }]);
	});

	it("the menu shows only the 20 newest notes, and an older one can still be read", async () => {
		const oldest = (await call("create_note", { title: "Oldest", body: "still here" })).structuredContent.id;
		await new Promise((resolve) => setTimeout(resolve, 5));
		for (let i = 1; i <= 20; i++) await call("create_note", { title: `Note ${i}`, body: "x" });

		const { result: list } = await mcp("resources/list");
		expect(list.resources).toHaveLength(20);
		expect(list.resources.map((r: { uri: string }) => r.uri)).not.toContain(`note://${oldest}`);

		const { result: read } = await mcp("resources/read", { uri: `note://${oldest}` });
		expect(read.contents[0].text).toContain("still here");
	});

	it("a deleted note gives a clear error, never an empty note", async () => {
		const { id } = (await call("create_note", ali)).structuredContent;
		await call("delete_note", { id });

		const { result, error } = await mcp("resources/read", { uri: `note://${id}` });
		expect(result).toBeUndefined();
		expect(error).toMatchObject({ code: -32602, data: { uri: `note://${id}` } });
		expect(error?.message).toContain(
			`Note '${id}' was deleted or does not exist. Check the attach menu or call list_notes to see available notes.`,
		);
	});

	it("tells an app with an open stream when a note is saved or deleted", async () => {
		// Workers doesn't let a test finish a read that another request started, so this test calls
		// the Worker's code directly. That keeps the stream and the changes in one context.
		const direct = (method: string, params: Record<string, unknown>) =>
			worker.fetch(mcpRequest(method, params), env, createExecutionContext());
		const change = async (name: string, args: Record<string, unknown>) =>
			(await (await direct("tools/call", { name, arguments: args })).json()) as Reply<ToolResult>;

		const stream = await direct("subscriptions/listen", { notifications: { resourcesListChanged: true } });
		const reader = stream.body!.getReader();
		const decoder = new TextDecoder();
		let seen = "";
		const waitFor = async (text: string, times: number) => {
			while (seen.split(text).length - 1 < times) {
				const { value, done } = await reader.read();
				if (done) throw new Error(`The stream ended early: ${seen}`);
				seen += decoder.decode(value, { stream: true });
			}
		};

		await waitFor("notifications/subscriptions/acknowledged", 1);
		const { id } = (await change("create_note", ali)).result?.structuredContent;
		await waitFor("notifications/resources/list_changed", 1);
		await change("delete_note", { id });
		await waitFor("notifications/resources/list_changed", 2);
		await reader.cancel();
	});
});

describe("the summarize_notes prompt", () => {
	const get = async (args?: Record<string, string>) =>
		mcp("prompts/get", { name: "summarize_notes", ...(args && { arguments: args }) });

	it("is listed with two optional arguments", async () => {
		const { result } = await mcp("prompts/list");
		expect(result.prompts).toHaveLength(1);
		const args = result.prompts[0].arguments.map((a: { name: string; required?: boolean }) => [a.name, a.required ?? false]);
		expect(args).toEqual([["tag", false], ["length", false]]);
	});

	it.each([
		["no arguments", undefined],
		["empty boxes", { tag: "", length: "" }],
	])("works with %s, and points the model at the notes tools", async (_case, args) => {
		const text = (await get(args)).result.messages[0].content.text;
		expect(text).toContain("with any tag");
		expect(text).toContain("list_notes");
		expect(text).toContain("get_note");
		expect(text).toContain("at most five bullet points");
	});

	it("uses the tag and the length", async () => {
		const text = (await get({ tag: "price list", length: "detailed" })).result.messages[0].content.text;
		expect(text).toContain('the tag "price list"');
		expect(text).toContain("short paragraph");
	});

	it("refuses a length it doesn't know", async () => {
		expect((await get({ length: "huge" })).error?.code).toBe(-32602);
	});
});

import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openNoteBox, saveNote } from "../src/notes.ts";
import { as, connect, type Person, type ToolResult } from "./helpers.ts";

// The notes features from steps 2 and 3, now used by one signed-in person.
let sana: Person;
let mcp: ReturnType<typeof as>["mcp"];
let call: ReturnType<typeof as>["call"];
let sure: ReturnType<typeof as>["sure"];

beforeAll(async () => {
	sana = await connect("Sana");
	({ mcp, call, sure } = as(sana.tokens.access_token));
});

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

describe("the notes tools", () => {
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
			list_company_members: [true, false],
			describe_schema: [true, false],
			answer_business_question: [true, false],
			compare_designs: [true, false],
			list_orders: [true, false],
			get_sales_summary: [true, false],
			create_order: [false, false],
			list_my_companies: [true, false],
			get_company_settings: [true, false],
			update_company_settings: [false, true],
			update_company_playbook: [false, true],
			invite_member: [false, false],
			change_member_role: [false, true],
			remove_member: [false, true],
			search_sales_policy: [true, false],
			find_products: [true, false],
			add_policy_document: [false, true],
			open_order_form: [true, false],
			add_to_draft: [false, false],
			view_draft: [true, false],
			clear_draft: [false, true],
			submit_draft: [false, false],
			bulk_import_orders: [false, false],
			get_import_status: [true, false],
			generate_sales_report: [false, false],
			cancel_report: [false, true],
			start_sales_report: [false, false],
			get_report_status: [true, false],
			approve_report: [false, true],
			list_recent_events: [true, false],
		});
	});

	it("save a note, list it, read it and delete it", async () => {
		const created = await call("create_note", ali);
		const id = created.structuredContent.id;

		const listed = await call("list_notes");
		expect(listed.structuredContent.notes).toEqual([created.structuredContent]);

		const read = await call("get_note", { id });
		expect(read.structuredContent).toMatchObject({ id, ...ali });

		const deleted = await sure("delete_note", { id });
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

		// resources/list also carries the three widget ui:// resources from step 9, alongside notes.
		const { result: list } = await mcp("resources/list");
		const notes = list.resources.filter((r: { uri: string }) => r.uri.startsWith("note://"));
		expect(notes).toMatchObject([{ uri: `note://${id}`, title: ali.title, mimeType: "text/plain" }]);
		expect(JSON.stringify(list)).not.toContain(ali.body);

		const { result: read } = await mcp("resources/read", { uri: `note://${id}` });
		expect(read.contents).toHaveLength(1);
		expect(read.contents[0]).toMatchObject({ uri: `note://${id}`, mimeType: "text/plain" });
		expect(read.contents[0].text).toContain(ali.body);
		expect(read).toMatchObject({ ttlMs: 0, cacheScope: "private" });
	});

	it("offers a template, so an address that is not in the menu still works", async () => {
		const { result } = await mcp("resources/templates/list");
		expect(result.resourceTemplates).toMatchObject([{ uriTemplate: "note://{id}" }, { uriTemplate: "skill://{+path}" }]);
	});

	it("the menu shows only the 20 newest notes, and an older one can still be read", async () => {
		const oldest = (await call("create_note", { title: "Oldest", body: "still here" })).structuredContent.id;
		await new Promise((resolve) => setTimeout(resolve, 5));
		for (let i = 1; i <= 20; i++) await saveNote(openNoteBox(env.NOTES, sana), { title: `Note ${i}`, body: "x", tags: [] }); // not with the tool, which allows 20 a minute

		const { result: list } = await mcp("resources/list");
		const notes = list.resources.filter((r: { uri: string }) => r.uri.startsWith("note://"));
		expect(notes).toHaveLength(20);
		expect(notes.map((r: { uri: string }) => r.uri)).not.toContain(`note://${oldest}`);

		const { result: read } = await mcp("resources/read", { uri: `note://${oldest}` });
		expect(read.contents[0].text).toContain("still here");
	});

	it("a deleted note gives a clear error, never an empty note", async () => {
		const { id } = (await call("create_note", ali)).structuredContent;
		await sure("delete_note", { id });

		const { result, error } = await mcp("resources/read", { uri: `note://${id}` });
		expect(result).toBeUndefined();
		expect(error).toMatchObject({ code: -32602, data: { uri: `note://${id}` } });
		expect(error?.message).toContain(
			`Note '${id}' was deleted or does not exist. Check the attach menu or call list_notes to see available notes.`,
		);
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

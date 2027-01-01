import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openCompanyEvents } from "../src/events/company.ts";
import { approve, as, authorizeUrl, Browser, claimsOf, connect, goesTo, mcpRequest, REDIRECT, send, setRole, type ToolResult } from "./helpers.ts";
import { openReceiver, SECRET } from "./receiver.ts";

const CHATGPT = "https://chatgpt.com/oauth/client.json";
const note = { title: "Karachi Foods", body: "Wants a price list." };

// Our server fetches ChatGPT's document. The tests answer with a made-up one, so they need no internet.
beforeEach(() => {
	vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
		Response.json({
			client_id: CHATGPT, client_name: "ChatGPT", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none",
			grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
		}),
	);
});
afterEach(() => vi.restoreAllMocks());

/** A new person who connects ChatGPT. */
async function connectChatGPT(name: string, scope: string) {
	const browser = new Browser();
	const { url, verifier } = await authorizeUrl(CHATGPT, scope);
	const signIn = goesTo(await browser.open(url));
	const email = `${name}-${crypto.randomUUID().slice(0, 8)}@example.com`;
	const made = await browser.open(`/sign-up${signIn.search}`, { name, email, password: "a long test password" });
	const tokens = await approve(browser, CHATGPT, verifier, goesTo(made));
	const claims = claimsOf(tokens.access_token);
	return { browser, token: tokens.access_token, userId: claims.sub as string, orgId: claims.org_id as string };
}
type Asked = ToolResult & { _meta?: Record<string, string[]> };
const question = (result: ToolResult) => (result as Asked)._meta?.["mcp/www_authenticate"]?.[0] ?? "";

describe("ChatGPT", () => {
	it("learns from the tool list which permissions each tool needs", async () => {
		const { tokens } = await connect("Lister", "notes:read");
		const tools = (await as(tokens.access_token).mcp("tools/list")).result.tools as { name: string; _meta: { securitySchemes: unknown } }[];
		expect(Object.fromEntries(tools.map((tool) => [tool.name, tool._meta.securitySchemes]))).toEqual({
			list_notes: [{ type: "oauth2", scopes: ["notes:read"] }],
			get_note: [{ type: "oauth2", scopes: ["notes:read"] }],
			create_note: [{ type: "oauth2", scopes: ["notes:read", "notes:write"] }],
			delete_note: [{ type: "oauth2", scopes: ["notes:read", "notes:write"] }],
			list_company_members: [{ type: "oauth2", scopes: ["notes:read", "members:read"] }],
			describe_schema: [{ type: "oauth2", scopes: ["notes:read"] }],
			answer_business_question: [{ type: "oauth2", scopes: ["notes:read"] }],
			compare_designs: [{ type: "oauth2", scopes: ["notes:read"] }],
			list_orders: [{ type: "oauth2", scopes: ["notes:read"] }],
			get_sales_summary: [{ type: "oauth2", scopes: ["notes:read"] }],
			create_order: [{ type: "oauth2", scopes: ["notes:read", "sales:write"] }],
			list_my_companies: [{ type: "oauth2", scopes: ["notes:read"] }],
			get_company_settings: [{ type: "oauth2", scopes: ["notes:read"] }],
			update_company_settings: [{ type: "oauth2", scopes: ["notes:read", "company:write"] }],
			update_company_playbook: [{ type: "oauth2", scopes: ["notes:read", "company:write"] }],
			invite_member: [{ type: "oauth2", scopes: ["notes:read", "company:write"] }],
			change_member_role: [{ type: "oauth2", scopes: ["notes:read", "company:write"] }],
			remove_member: [{ type: "oauth2", scopes: ["notes:read", "company:write"] }],
			search_sales_policy: [{ type: "oauth2", scopes: ["notes:read"] }],
			find_products: [{ type: "oauth2", scopes: ["notes:read"] }],
			add_policy_document: [{ type: "oauth2", scopes: ["notes:read", "company:write"] }],
			open_order_form: [{ type: "oauth2", scopes: ["notes:read"] }],
			add_to_draft: [{ type: "oauth2", scopes: ["notes:read", "sales:write"] }],
			view_draft: [{ type: "oauth2", scopes: ["notes:read"] }],
			clear_draft: [{ type: "oauth2", scopes: ["notes:read", "sales:write"] }],
			submit_draft: [{ type: "oauth2", scopes: ["notes:read", "sales:write"] }],
			bulk_import_orders: [{ type: "oauth2", scopes: ["notes:read", "sales:write"] }],
			get_import_status: [{ type: "oauth2", scopes: ["notes:read"] }],
			generate_sales_report: [{ type: "oauth2", scopes: ["notes:read", "sales:write"] }],
			cancel_report: [{ type: "oauth2", scopes: ["notes:read", "sales:write"] }],
			start_sales_report: [{ type: "oauth2", scopes: ["notes:read", "sales:write"] }],
			get_report_status: [{ type: "oauth2", scopes: ["notes:read"] }],
			approve_report: [{ type: "oauth2", scopes: ["notes:read", "company:write"] }],
			list_recent_events: [{ type: "oauth2", scopes: ["notes:read"] }],
		});
	});

	it("gets the question inside a tool result, and nothing is saved or shown", async () => {
		const person = await connectChatGPT("Asker", "notes:read");
		const { call } = as(person.token);
		const saved = await call("create_note", note);
		expect(saved.isError).toBe(true);
		expect(question(saved)).toBe(
			'Bearer resource_metadata="https://example.com/.well-known/oauth-protected-resource/mcp", scope="notes:read notes:write", error="insufficient_scope", error_description="Approve one more permission to continue"',
		);
		expect((await call("list_notes")).structuredContent.notes).toEqual([]);

		const members = await call("list_company_members");
		expect(question(members)).toContain('scope="notes:read members:read"');
		expect(JSON.stringify(members)).not.toContain("@example.com");
	});

	it("works after the person approves, and the next question keeps that permission", async () => {
		const person = await connectChatGPT("Approver", "notes:read");
		const { url, verifier } = await authorizeUrl(CHATGPT, "notes:read notes:write");
		const more = await approve(person.browser, CHATGPT, verifier, goesTo(await person.browser.open(url)));
		const { call } = as(more.access_token);
		expect((await call("create_note", note)).isError).toBeFalsy();
		expect(question(await call("list_company_members"))).toContain('scope="notes:read notes:write members:read"');
	});

	it("still refuses a member, without asking them to approve anything", async () => {
		const person = await connectChatGPT("Member", "notes:read");
		await setRole(person.orgId, person.userId, "member");
		const reply = await as(person.token).call("list_company_members");
		expect(reply.content[0]?.text).toContain("Permission denied: only admins");
		expect(question(reply)).toBe("");
	});

	it("gets events in the form that its documents ask for", async () => {
		const person = await connectChatGPT("Listener", "notes:read");
		const { mcp } = as(person.token);
		const list = openCompanyEvents({ orgId: person.orgId });
		const receiver = openReceiver();
		const ask = { name: "order.created", arguments: {}, delivery: { mode: "webhook", url: "https://hooks.chatgpt.example.com/1", secret: SECRET }, cursor: null };
		receiver.state.challenge = () => Response.json({});
		expect((await mcp("events/subscribe", ask)).error).toMatchObject({ code: -32_015, data: { reason: "challenge_failed" } });
		receiver.state.challenge = (word) => Response.json({ challenge: word });
		expect((await mcp("events/subscribe", ask)).error).toBeUndefined();
		const eventId = crypto.randomUUID();
		await list.accept([{ position: 1, eventId, name: "order.created", causedBy: "x", data: { order_no: "SO-1", total: "1.00", customer_name: "Shop" }, timestamp: new Date().toISOString() }]);
		await vi.waitFor(() => expect(receiver.events()).toMatchObject([{ id: eventId, signed: true }]));
		for (let twice = 0; twice < 2; twice++) expect((await mcp("events/unsubscribe", ask)).error).toBeUndefined();
	});

	it("is the only app that gets this form", async () => {
		const { tokens } = await connect("Other", "notes:read");
		const response = await send(mcpRequest(tokens.access_token, "tools/call", { name: "create_note", arguments: note }));
		expect(response.status).toBe(403);
		expect((await env.NOTES.list({ prefix: `org:${claimsOf(tokens.access_token).org_id}:` })).keys).toEqual([]);
	});
});

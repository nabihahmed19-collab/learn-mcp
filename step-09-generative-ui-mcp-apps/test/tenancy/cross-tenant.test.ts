import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tenantKey } from "../../src/tenant/names.ts";
import { addMember, as, authorizeUrl, connect, goesTo, mcpRequest, type Person, reconnect, removeMember, send, setDatabase, type ToolResult } from "../helpers.ts";
import { ENTERPRISE_OWNER_URL, hasDatabase, OWNER_URL, removeCompanies, seedCompany, withClient } from "./sales-db.ts";

// The cross-tenant suite. Two companies use the real server: Ali Traders on the shared database,
// and MegaMart on its own. Each one tries to reach the other, and every try must fail.
// data-matrix.test.ts does the same inside the database, also with the WHERE clause removed.

const MARK = "Cross-tenant test city";
const SCOPES = "notes:read notes:write sales:write members:read company:write offline_access";
const BOTH = [OWNER_URL, ENTERPRISE_OWNER_URL];

let ali: Person;
let mega: Person;
const tools = (person: Person) => as(person.tokens.access_token);

/** Something of each company that must never show up for the other one. */
const secretOf = (person: Person) => `SECRET-${person.orgId.slice(0, 8)}`;

describe.skipIf(!hasDatabase)("two companies on one server", () => {
	beforeAll(async () => {
		[ali, mega] = await Promise.all([connect("Ali", SCOPES), connect("Mega", SCOPES)]);
		await setDatabase(mega.orgId, "enterprise", "HYPERDRIVE_ENTERPRISE");
		await Promise.all(BOTH.map((url) => withClient(url, (owner) => removeCompanies(owner, MARK))));
		const seed = (url: string, person: Person, price: number) =>
			withClient(url, async (owner) => {
				await seedCompany(owner, person.orgId, MARK, price);
				await owner.query("INSERT INTO staging.customers VALUES ($1, $2, $3)", [person.orgId, secretOf(person), MARK]);
				await owner.query("INSERT INTO staging.orders (org_id, order_no, order_date, customer_name, ship_to_city) VALUES ($1, $2, '2026-03-01', $3, $4)", [
					person.orgId, `SO-${price}`, secretOf(person), MARK]);
			});
		await Promise.all([seed(OWNER_URL, ali, 10), seed(ENTERPRISE_OWNER_URL, mega, 777)]);
		for (const person of [ali, mega]) await tools(person).call("create_note", { title: secretOf(person), body: secretOf(person) });
	});
	afterAll(() => Promise.all(BOTH.map((url) => withClient(url, (owner) => removeCompanies(owner, MARK)))));

	it("each company's rows are only in its own database", async () => {
		const count = (url: string, person: Person) =>
			withClient(url, async (owner) => (await owner.query<{ n: number }>("SELECT count(*)::int AS n FROM staging.orders WHERE org_id = $1", [person.orgId])).rows[0]!.n);
		expect(await Promise.all([count(OWNER_URL, ali), count(ENTERPRISE_OWNER_URL, mega)])).toEqual([3, 3]);
		expect(await Promise.all([count(OWNER_URL, mega), count(ENTERPRISE_OWNER_URL, ali)])).toEqual([0, 0]);
	});

	it("every reading tool, resource and list shows a company its own data only", async () => {
		const READS: [string, Record<string, unknown>][] = [
			["list_orders", { limit: 50 }],
			["open_order_form", {}],
			...["month", "product", "customer"].map((group_by): [string, Record<string, unknown>] => ["get_sales_summary", { group_by }]),
			...["monthly_revenue", "top_products", "top_customers", "orders_per_customer", "customers_without_orders"].map((question): [string, Record<string, unknown>] => ["answer_business_question", { question }]),
			["compare_designs", { check: "total_revenue" }],
			["describe_schema", {}],
			["list_notes", {}],
			["list_company_members", {}],
			["list_my_companies", {}],
			["get_company_settings", {}],
			["search_sales_policy", { question: "Can I give a discount to a new customer?" }],
			["find_products", { need: "something for cooking" }],
		];
		// A new reading tool must be added above, or this fails.
		const listed = (await tools(ali).mcp<ToolResult>("tools/list")).result!.tools!.filter((tool) => tool.annotations?.readOnlyHint).map((tool) => tool.name);
		expect(new Set([...READS.map(([name]) => name), "get_note"])).toEqual(new Set(listed));

		for (const [me, other] of [[ali, mega], [mega, ali]] as const) {
			const seen = await Promise.all(
				READS.map(async ([name, args]) => {
					const reply = await tools(me).call(name, args);
					expect(reply.isError, name).toBeFalsy();
					return JSON.stringify(reply);
				}),
			);
			seen.push(JSON.stringify(await tools(me).mcp("resources/list")));
			const all = seen.join("\n");
			expect(all).toContain(secretOf(me));
			for (const hidden of [secretOf(other), other.orgId, other.email]) expect(all).not.toContain(hidden);
		}
	});

	it("a guessed order number, customer, note or address finds nothing", async () => {
		const megaNote = (await tools(mega).call("list_notes")).structuredContent.notes[0].id;
		const { call, mcp } = tools(ali);
		expect((await tools(mega).call("list_orders", { order_no: "SO-777" })).structuredContent.orders).toHaveLength(1);
		for (const args of [{ order_no: "SO-777" }, { customer: secretOf(mega) }]) {
			expect((await call("list_orders", args)).structuredContent.orders).toEqual([]);
		}
		const key = tenantKey(mega, "user", mega.userId, "note", megaNote);
		for (const id of [megaNote, key.slice(0, 64), `../${megaNote}`]) {
			expect((await call("get_note", { id })).isError).toBe(true);
			expect((await call("delete_note", { id })).isError).toBe(true);
			expect((await mcp("resources/read", { uri: `note://${encodeURIComponent(id)}` })).result).toBeUndefined();
		}
		expect((await tools(mega).call("get_note", { id: megaNote })).structuredContent.body).toBe(secretOf(mega));
	});

	it("naming another company in a tool's input changes nothing", async () => {
		const mine = await tools(ali).call("list_orders", { limit: 50 });
		for (const field of ["org_id", "orgId", "company", "user_id"]) {
			const reply = await tools(ali).call("list_orders", { limit: 50, [field]: mega.orgId });
			// The tool may refuse the extra field or ignore it, but it never obeys it.
			if (!reply.isError) expect(reply.structuredContent).toEqual(mine.structuredContent);
			expect(JSON.stringify(reply)).not.toContain(secretOf(mega));
		}
		const list = (await tools(ali).mcp("tools/list")).result.tools as { name: string; inputSchema: unknown }[];
		for (const tool of list) expect(JSON.stringify(tool.inputSchema), tool.name).not.toMatch(/"(org|company|tenant|user|owner|organization)_?id"/i);
	});

	it("an order for another company's customer is refused, and is saved nowhere", async () => {
		const reply = await tools(ali).call("create_order", { customer: secretOf(mega), items: [{ product: "Rice", quantity: 1 }] });
		expect(reply.isError).toBe(true);
		expect((await tools(mega).call("list_orders", { limit: 50 })).structuredContent.orders).toHaveLength(3);
	});

	it("settings stay apart, also in the cache, and a change shows at once", async () => {
		const read = async (person: Person) => (await tools(person).call("get_company_settings")).structuredContent;
		expect((await read(ali)).sales_threshold).toBe(10);
		expect((await read(mega)).sales_threshold).toBe(777);
		expect(await env.NOTES.get(tenantKey(ali, "settings"), "json")).toMatchObject({ sales_threshold: 10 });

		await tools(ali).call("update_company_settings", { currency: "USD", fiscal_year_start: "07-01" });
		expect(await read(ali)).toMatchObject({ currency: "USD", fiscal_year_start: "07-01", sales_threshold: 10 });
		expect(await read(mega)).toMatchObject({ currency: "PKR", fiscal_year_start: null, sales_threshold: 777 });
		for (const bad of [{}, { currency: "rupees" }, { fiscal_year_start: "02-30" }]) {
			expect((await tools(ali).call("update_company_settings", bad)).isError).toBe(true);
		}
	});

	it("nobody can connect to a company they are not in, and a removed person loses it at once", async () => {
		const guest = await connect("Guest");
		await addMember(ali.orgId, guest.userId, "member");
		const { url } = await authorizeUrl(guest.clientId, "notes:read");
		const choose = goesTo(await guest.browser.open(url));
		expect((await guest.browser.open(choose.href, { company: mega.orgId })).status).toBe(400);

		const inAli = await reconnect(guest, "notes:read", ali.orgId);
		expect(JSON.stringify(await as(inAli.access_token).call("list_orders", { limit: 50 }))).toContain(secretOf(ali));
		await removeMember(ali.orgId, guest.userId);
		expect((await send(mcpRequest(inAli.access_token, "tools/call", { name: "list_orders", arguments: {} }))).status).toBe(403);
	});

	it("a company whose database can't be reached gets an error, never the shared database", async () => {
		const lost = await connect("Lost", SCOPES);
		await setDatabase(lost.orgId, "enterprise", "HYPERDRIVE_NOT_THERE");
		// Rows with this company's ID in the shared database would show up if the router fell back.
		await withClient(OWNER_URL, (owner) => seedCompany(owner, lost.orgId, MARK, 5));
		const reply = await tools(lost).call("list_orders");
		expect(reply.isError).toBe(true);
		expect(reply.content[0]!.text).toContain("could not finish this request");
		// The rest of the server still works for them.
		expect((await tools(lost).call("list_notes")).isError).toBeFalsy();
	});
});

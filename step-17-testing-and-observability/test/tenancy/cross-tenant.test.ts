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
				const importId = crypto.randomUUID();
				await owner.query("INSERT INTO staging.imports (org_id, import_id, created_by, total_rows) VALUES ($1, $2, $3, 1)", [person.orgId, importId, person.userId]);
				await owner.query("INSERT INTO staging.import_rows (org_id, import_id, row_no, outcome, external_ref, code, reason) VALUES ($1, $2, 2, 'failed', $3, 'bad_row', $3)", [person.orgId, importId, secretOf(person)]);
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
			["view_draft", {}],
			["get_import_status", {}],
			["get_report_status", {}],
			["list_recent_events", {}],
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
		const { call, mcp, sure } = tools(ali);
		expect((await tools(mega).call("list_orders", { order_no: "SO-777" })).structuredContent.orders).toHaveLength(1);
		for (const args of [{ order_no: "SO-777" }, { customer: secretOf(mega) }]) {
			expect((await call("list_orders", args)).structuredContent.orders).toEqual([]);
		}
		const key = tenantKey(mega, "user", mega.userId, "note", megaNote);
		for (const id of [megaNote, key.slice(0, 64), `../${megaNote}`]) {
			expect((await call("get_note", { id })).isError).toBe(true);
			expect((await sure("delete_note", { id })).isError).toBe(true);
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

	describe("the company-playbook skill", () => {
		const uri = "skill://company-playbook/SKILL.md";
		type Entry = { uri: string; resources: { digest: string }[] };
		const entryOf = async (person: Person) => ((await tools(person).mcp("skills/list")).result.skills as Entry[]).find((skill) => skill.uri === uri);
		const views = async (person: Person) => {
			const { mcp } = tools(person);
			return Promise.all([mcp("skills/list"), mcp("skills/get", { uri }), mcp("resources/read", { uri })]);
		};

		it("shows each company its own playbook only, in the list, the entry and the file", async () => {
			const [mine, theirs] = await Promise.all([views(ali), views(mega)]);
			for (const reply of [...mine, ...theirs]) expect(reply.result).toMatchObject({ cacheScope: "private", ttlMs: 0 });
			for (const [seen, own, other, stranger] of [[mine, "10", "777", mega], [theirs, "777", "10", ali]] as const) {
				const text = seen[2].result.contents[0].text as string;
				expect(text).toContain(`"product_terms": "Terms ${own}"`);
				expect(text).toContain(`"Step ${own}"`);
				const all = JSON.stringify(seen);
				for (const hidden of [`Terms ${other}`, `Step ${other}`, stranger.orgId, stranger.email]) expect(all).not.toContain(hidden);
			}
			// The same address, but other content, so another digest.
			const [a, b] = await Promise.all([entryOf(ali), entryOf(mega)]);
			expect(a!.resources[0]!.digest).not.toBe(b!.resources[0]!.digest);
		});

		it("can't be asked for another company's playbook", async () => {
			const { mcp } = tools(ali);
			for (const bad of [`skill://${mega.orgId}/company-playbook/SKILL.md`, `${uri}?org=${mega.orgId}`, `skill://company-playbook/../${mega.orgId}/SKILL.md`]) {
				expect((await mcp("skills/get", { uri: bad })).result, bad).toBeUndefined();
				expect((await mcp("resources/read", { uri: bad })).result, bad).toBeUndefined();
			}
			for (const method of ["skills/list", "skills/get", "resources/read"]) {
				expect(JSON.stringify(await mcp(method, { uri, org_id: mega.orgId, company: mega.orgId }))).not.toContain("Terms 777");
			}
		});

		it("changes for one company only, with a new digest at once", async () => {
			const [aliBefore, megaBefore] = await Promise.all([entryOf(ali), entryOf(mega)]);
			const saved = await tools(ali).call("update_company_playbook", { product_terms: "Terms 10, new" });
			expect(saved.structuredContent).toMatchObject({ product_terms: "Terms 10, new", monthly_sales_target: 10, sign_off_steps: ["Step 10"] });
			const [aliAfter, megaAfter] = await Promise.all([entryOf(ali), entryOf(mega)]);
			expect(aliAfter!.resources[0]!.digest).not.toBe(aliBefore!.resources[0]!.digest);
			expect(megaAfter).toEqual(megaBefore);
			expect((await tools(ali).call("update_company_playbook", {})).isError).toBe(true);
		});

		it("can be read by a member, but changed only by an admin", async () => {
			const worker = await connect("Worker", SCOPES);
			await addMember(ali.orgId, worker.userId, "member");
			const token = (await reconnect(worker, SCOPES, ali.orgId)).access_token;
			const member = as(token);
			const before = (await member.mcp("resources/read", { uri })).result.contents[0].text;
			expect(before).toContain("Step 10");
			const refused = await member.call("update_company_playbook", { product_terms: "Everything is free" });
			expect(refused.isError).toBe(true);
			expect(refused.content[0]!.text).toContain("403");
			expect((await member.mcp("resources/read", { uri })).result.contents[0].text).toBe(before);
			await removeMember(ali.orgId, worker.userId);
			for (const method of ["skills/list", "skills/get", "resources/read"]) {
				expect((await send(mcpRequest(token, method, { uri }))).status, method).toBe(403);
			}
		});

		it("says 'not set yet' for a company that has not filled one in, and holds nobody else's values", async () => {
			const fresh = await connect("Fresh", SCOPES);
			expect(await entryOf(fresh)).toBeDefined();
			const text = (await tools(fresh).mcp("resources/read", { uri })).result.contents[0].text;
			expect(text).toContain("not set yet");
			for (const empty of ['"monthly_sales_target": null', '"product_terms": null', '"sign_off_steps": []']) expect(text).toContain(empty);
			expect(text).not.toMatch(/(Terms|Step) \d/);
		});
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

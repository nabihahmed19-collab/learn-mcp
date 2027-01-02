import type { Client } from "../../src/tenant/neon.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOrder, GROUPS, listOrders, salesTotals } from "../../src/sales/queries.ts";
import { answerQuestion, questionNames } from "../../src/tools/answer-business-question.ts";
import { checkNames, compareDesigns } from "../../src/tools/compare-designs.ts";
import { loadPlaybook, savePlaybook } from "../../src/skills/playbook.ts";
import { loadSettings, saveSettings } from "../../src/settings.ts";
import { nearestPassages, nearestProducts } from "../../src/policies/queries.ts";
import { giveUpOnRows, importReport, importState, saveRows, startImport, stopImport } from "../../src/imports/queries.ts";
import { cancelReport, closeReport, countOrders, findReport, hasSales, markStep, publishReport, readPage, resumeReport, saveDraft, saveSize, startReport, yearsNow } from "../../src/reports/queries.ts";
import { markPublished, waitingEvents } from "../../src/events/outbox.ts";
import { saveAudit } from "../../src/security/audit.ts";
import { addUp } from "../../src/reports/totals.ts";
import { DATABASES, hasDatabase, removeCompanies, SEEDED_IMPORT, SEEDED_REPORT, seedCompany, setCompany, withClient } from "./sales-db.ts";

const Y2026 = { year: 2026, toYear: 2026 };

const VECTOR = new Array(1024).fill(0.03125);

// The data matrix: act as company A, and try every table and every tool query against company B.
// Three bugs are planted on purpose, each inside a transaction that is rolled back.

const MARK = "Isolation test city";
const A = `test-a-${crypto.randomUUID()}`;
const B = `test-b-${crypto.randomUUID()}`;
const ROLE = "stockroom_connector";

const importer = (orgId: string) => ({ orgId, userId: "test-user" });
const OLD_ORDERS = [{ row: 3, cells: ["NEW-1", "2025-03-01", "Shared Shop", "Rice", "4", "9.50"] }, { row: 4, cells: ["NEW-2", "2025-03-02", "Nobody", "Rice", "4", "9.50"] }];

type Route = { name: string; run: (client: Client, orgId: string) => Promise<unknown> };

/** Every query that a tool can run. A new tool query must be added here. */
const ROUTES: Route[] = [
	{ name: "list_orders", run: (c, org) => listOrders(c, org, {}, undefined, 50) },
	{ name: "list_orders, page 2", run: (c, org) => listOrders(c, org, {}, { date: "2026-02-10", orderNo: "SO-1002" }, 50) },
	{ name: "list_orders, filtered", run: (c, org) => listOrders(c, org, { customer: "shared shop", product: "tea", from: "2026-01-01", to: "2026-12-31" }, undefined, 50) },
	...GROUPS.map((group): Route => ({ name: `get_sales_summary ${group}`, run: (c, org) => salesTotals(c, org, group, {}, 50) })),
	...questionNames.map((question): Route => ({ name: `answer ${question}`, run: (c, org) => answerQuestion(c, org, question) })),
	...checkNames.map((check): Route => ({ name: `compare ${check}`, run: (c, org) => compareDesigns(c, org, check) })),
	{ name: "list_orders, one number", run: (c, org) => listOrders(c, org, { order_no: "so-1001" }, undefined, 50) },
	{ name: "get_company_settings", run: (c, org) => loadSettings(c, org) },
	{ name: "update_company_settings", run: (c, org) => saveSettings(c, org, "test-user", { fiscal_year_start: "07-01" }) },
	{ name: "company-playbook skill", run: (c, org) => loadPlaybook(c, org) },
	{ name: "update_company_playbook", run: (c, org) => savePlaybook(c, org, "test-user", { product_terms: "30 days to pay" }) },
	{ name: "search_sales_policy", run: (c, org) => nearestPassages(c, org, VECTOR) },
	{ name: "find_products", run: (c, org) => nearestProducts(c, org, VECTOR) },
	{ name: "create_order", run: (c, org) => createOrder(c, org, "test-user", { customer: "Shared Shop", items: [{ product: "Rice", quantity: 1 }, { product: "Tea", quantity: 2 }] }) },
	{ name: "create_order, unknown customer", run: (c, org) => refusal(createOrder(c, org, "test-user", { customer: "Nobody", items: [{ product: "Rice", quantity: 1 }] })) },
	{ name: "create_order, unknown product", run: (c, org) => refusal(createOrder(c, org, "test-user", { customer: "Shared Shop", items: [{ product: "Nothing", quantity: 1 }] })) },
	{ name: "get_import_status", run: (c, org) => importReport(c, importer(org), SEEDED_IMPORT) },
	{ name: "bulk_import_orders, start", run: (c, org) => startImport(c, importer(org), "22222222-2222-4222-8222-222222222222", 1) },
	{ name: "import, belongs", run: (c, org) => importState(c, importer(org), SEEDED_IMPORT) },
	{ name: "import, save rows", run: async (c, org) => [await saveRows(c, importer(org), SEEDED_IMPORT, OLD_ORDERS), await importReport(c, importer(org), SEEDED_IMPORT)] },
	{ name: "import, dead letter", run: async (c, org) => [await giveUpOnRows(c, importer(org), SEEDED_IMPORT, OLD_ORDERS), await importReport(c, importer(org), SEEDED_IMPORT)] },
	{ name: "import, refuse", run: (c, org) => stopImport(c, importer(org), SEEDED_IMPORT, "refused", "A test") },
	{ name: "get_report_status", run: (c, org) => findReport(c, { ...importer(org), isAdmin: true }, SEEDED_REPORT) },
	{ name: "get_report_status, newest", run: (c, org) => findReport(c, { ...importer(org), isAdmin: false }) },
	{ name: "report, year has sales", run: (c, org) => hasSales(c, org, Y2026) },
	{ name: "report, first page", run: (c, org) => readPage(c, org, Y2026, null) },
	{ name: "report, next page", run: (c, org) => readPage(c, org, Y2026, "SO-1001") },
	{ name: "report, year now", run: (c, org) => yearsNow(c, org, Y2026) },
	{
		name: "report, start to draft",
		run: async (c, org) => {
			const run = "44444444-4444-4444-8444-444444444444";
			await startReport(c, importer(org), run, Y2026);
			return [await markStep(c, importer(org), run, "x", 0), await saveDraft(c, importer(org), run, addUp([await readPage(c, org, Y2026, null)]))];
		},
	},
	{ name: "report, count orders", run: (c, org) => countOrders(c, org, Y2026) },
	{
		name: "report, ask and go on",
		run: async (c, org) => {
			const run = "55555555-5555-4555-8555-555555555555";
			await startReport(c, importer(org), run, Y2026);
			return [await saveSize(c, importer(org), run, { orders: 2, pages: 1, ask: true }), await resumeReport(c, importer(org), run)];
		},
	},
	{ name: "report, cancel", run: (c, org) => cancelReport(c, { ...importer(org), isAdmin: true }, SEEDED_REPORT, "A test") },
	{ name: "report, publish", run: (c, org) => publishReport(c, importer(org), SEEDED_REPORT, { approverId: "x", selfApproved: false, acceptOutdated: false }) },
	{ name: "events, waiting", run: async (c, org) => (await waitingEvents(c, org, 100)).map(({ eventId: _, ...event }) => event) },
	{
		name: "events, an order reaches the target",
		run: async (c, org) => {
			await createOrder(c, org, "test-user", { customer: "Shared Shop", items: [{ product: "Rice", quantity: 1 }] });
			await markPublished(c, org, [1]);
			return (await waitingEvents(c, org, 100)).map(({ eventId: _, timestamp: __, ...event }) => event);
		},
	},
	{ name: "audit record", run: async (c, org) => { await saveAudit(c, { orgId: org, userId: "test-user" }, { tool: "create_order", outcome: "done", target: "SO-1001" }); return (await c.query("SELECT tool, outcome, target FROM staging.audit_log WHERE org_id = $1", [org])).rows; } },
	{ name: "report, close", run: (c, org) => closeReport(c, importer(org), SEEDED_REPORT, "expired", "A test") },
];
const refusal = (work: Promise<unknown>) => work.then(() => "saved", (error: Error) => error.message);

/** Runs work in a transaction that is always rolled back. */
async function rolledBack<T>(client: Client, work: () => Promise<T>): Promise<T> {
	await client.query("BEGIN");
	try {
		return await work();
	} finally {
		await client.query("ROLLBACK");
	}
}

/** Runs one statement, and gives its error code or its rows. The transaction goes on either way. */
async function attempt(client: Client, sql: string, values: unknown[] = []) {
	await client.query("SAVEPOINT attempt");
	try {
		const { rows, rowCount } = await client.query(sql, values);
		return { code: "ok", rows, rowCount };
	} catch (error) {
		return { code: (error as { code?: string }).code, rows: [], rowCount: 0 };
	} finally {
		await client.query("ROLLBACK TO SAVEPOINT attempt");
	}
}

const REFUSED = "42501"; // Postgres: not allowed, by a policy or by a missing right

/** The matrix over the tables, as company A inside an open transaction. Returns what went wrong. */
async function tableLeaks(client: Client, tables: string[]): Promise<string[]> {
	const leaks: string[] = [];
	await client.query(`SET LOCAL ROLE ${ROLE}`);
	for (const table of tables) {
		await setCompany(client, A);
		const mine = await attempt(client, `SELECT 1 FROM staging.${table}`);
		if (!mine.rowCount) leaks.push(`${table}: A can't see its own rows`);
		const read = await attempt(client, `SELECT 1 FROM staging.${table} WHERE org_id <> $1`, [A]);
		if (read.rowCount) leaks.push(`${table}: A reads other companies' rows`);
		const change = await attempt(client, `UPDATE staging.${table} SET org_id = org_id WHERE org_id = $1`, [B]);
		if (change.rowCount) leaks.push(`${table}: A changes B's rows`);
		const remove = await attempt(client, `DELETE FROM staging.${table} WHERE org_id = $1`, [B]);
		if (remove.rowCount) leaks.push(`${table}: A deletes B's rows`);
		// A copy of A's own row, marked as B's. The policy must refuse it before anything else does.
		const write = await attempt(
			client,
			`INSERT INTO staging.${table} SELECT (jsonb_populate_record(t, jsonb_build_object('org_id', $1::text))).* FROM staging.${table} t LIMIT 1`,
			[B],
		);
		if (write.code !== REFUSED) leaks.push(`${table}: A writes a row for B`);
		const give = await attempt(client, `UPDATE staging.${table} SET org_id = $1`, [B]);
		if (give.code !== REFUSED) leaks.push(`${table}: A gives its row to B`);
		const empty = await attempt(client, `TRUNCATE staging.${table} CASCADE`);
		if (empty.code !== REFUSED) leaks.push(`${table}: A empties the table`);
		await setCompany(client, "");
		const none = await attempt(client, `SELECT 1 FROM staging.${table}`);
		if (none.rowCount) leaks.push(`${table}: rows are visible with no company set`);
	}
	return leaks;
}

/** What each tool query returns for company A, with the company set or not. */
async function runRoutes(client: Client, routes: Route[], company = A) {
	const results: Record<string, string> = {};
	for (const { name, run } of routes) {
		results[name] = await rolledBack(client, async () => {
			if (company) await setCompany(client, company);
			return JSON.stringify(await run(client, A));
		});
	}
	return results;
}

/** The same over several connections at once, because each query waits for the network. */
async function runAllRoutes(url: string) {
	const parts = Array.from({ length: 6 }, (_, part) => ROUTES.filter((_route, index) => index % 6 === part));
	return Object.assign({}, ...(await Promise.all(parts.map((part) => withClient(url, (client) => runRoutes(client, part)))))) as Record<string, string>;
}

// The dedicated database gets the same checks: its policies must be just as good, even though
// only one real company lives there.
describe.skipIf(!hasDatabase).each(DATABASES)("company isolation in the $name database", ({ connector: CONNECTOR_URL, owner: OWNER_URL }) => {
	let tables: string[] = [];

	beforeAll(async () => {
		await withClient(OWNER_URL, async (owner) => {
			await removeCompanies(owner, MARK);
			await seedCompany(owner, A, MARK, 10);
			await seedCompany(owner, B, MARK, 777);
			const found = await owner.query<{ name: string }>("SELECT relname AS name FROM pg_class WHERE relnamespace = 'staging'::regnamespace AND relkind IN ('r', 'p') ORDER BY 1");
			tables = found.rows.map((row) => row.name);
		});
	});
	afterAll(() => withClient(OWNER_URL, (owner) => removeCompanies(owner, MARK)));

	it("gives the connector role no way around the policies", async () => {
		await withClient(OWNER_URL, async (owner) => {
			const role = await owner.query("SELECT rolbypassrls, rolsuper, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = $1", [ROLE]);
			expect(role.rows).toEqual([{ rolbypassrls: false, rolsuper: false, rolcreaterole: false, rolcreatedb: false }]);
			// It must not be able to become a stronger role either.
			const member = await owner.query("SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member WHERE r.rolname = $1", [ROLE]);
			expect(member.rows).toEqual([]);

			const unprotected = await owner.query(
				`SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'staging'::regnamespace AND c.relkind IN ('r', 'p')
				 AND NOT (c.relrowsecurity AND c.relforcerowsecurity
					AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'org_id' AND a.attnotnull))`);
			expect(unprotected.rows).toEqual([]);
			// Every primary or unique key holds the company, so a duplicate-key error tells nothing.
			const keys = await owner.query(
				`SELECT x.indexrelid::regclass::text FROM pg_index x JOIN pg_class c ON c.oid = x.indrelid
				 WHERE c.relnamespace = 'staging'::regnamespace AND x.indisunique
				 AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'org_id' AND a.attnum = ANY(x.indkey))`);
			expect(keys.rows).toEqual([]);

			const views = await owner.query(
				`SELECT c.oid::regclass::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
				 WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND has_table_privilege($1, c.oid, 'SELECT')
				 AND (c.relkind = 'm' OR (c.relkind = 'v' AND NOT coalesce(c.reloptions::text ~ 'security_invoker=(true|on|1)', false)))`, [ROLE]);
			expect(views.rows).toEqual([]);
			const functions = await owner.query(
				`SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
				 WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema')
				 AND has_schema_privilege($1, n.oid, 'USAGE') AND has_function_privilege($1, p.oid, 'EXECUTE')`, [ROLE]);
			expect(functions.rows).toEqual([]);
			const truncate = await owner.query(
				`SELECT c.relname, r.role FROM pg_class c CROSS JOIN (VALUES ($1::text), (current_user::text)) r(role)
				 WHERE c.relnamespace = 'staging'::regnamespace AND c.relkind IN ('r', 'p') AND has_table_privilege(r.role, c.oid, 'TRUNCATE')`, [ROLE]);
			expect(truncate.rows).toEqual([]);
		});
	});

	it("really connects as that role, which can't change the schema", async () => {
		await withClient(CONNECTOR_URL, async (connector) => {
			expect((await connector.query("SELECT current_user AS name")).rows).toEqual([{ name: ROLE }]);
			await rolledBack(connector, async () => {
				for (const sql of ["CREATE TABLE staging.mine (id int)", "CREATE TABLE public.mine (id int)", "ALTER TABLE staging.orders ADD COLUMN x int", "DROP TABLE staging.orders", "ALTER TABLE staging.orders DISABLE ROW LEVEL SECURITY"]) {
					expect((await attempt(connector, sql)).code, sql).toBe(REFUSED);
				}
			});
		});
	});

	it("keeps every table apart", async () => {
		expect(tables).toHaveLength(17);
		const leaks = tables.map((table) => withClient(CONNECTOR_URL, (connector) => rolledBack(connector, () => tableLeaks(connector, [table]))));
		expect((await Promise.all(leaks)).flat()).toEqual([]);
	});

	it("keeps every tool query apart, with the policies and also without them", async () => {
		const withPolicies = await runAllRoutes(CONNECTOR_URL);
		// The answers are A's own: 2 orders, and 2 x 10 + 11 - 10 = 21.
		expect(JSON.parse(withPolicies["list_orders"]!).orders).toHaveLength(2);
		expect(JSON.parse(withPolicies["get_sales_summary month"]!).total).toEqual({ orders: 2, revenue: "21.00" });
		// The check of the queries themselves: the owner skips every policy, so a query with no
		// org_id filter would now give a different answer.
		expect(await runAllRoutes(OWNER_URL)).toEqual(withPolicies);
	});

	it("planted bug 1, a policy that lets anything be written: the matrix catches it", async () => {
		await withClient(OWNER_URL, async (owner) => {
			const leaks = await rolledBack(owner, async () => {
				await owner.query("ALTER POLICY one_company ON staging.customers WITH CHECK (true)");
				return tableLeaks(owner, ["customers"]);
			});
			expect(leaks).toEqual(["customers: A writes a row for B", "customers: A gives its row to B"]);
			// Gone again after the rollback.
			expect(await rolledBack(owner, () => tableLeaks(owner, ["customers"]))).toEqual([]);
		});
	});

	it("planted bug 2, a query outside forTenant: the matrix catches it", async () => {
		await withClient(CONNECTOR_URL, async (connector) => {
			const route = ROUTES.slice(0, 1);
			const right = await runRoutes(connector, route);
			const outside = await runRoutes(connector, route, "");
			expect(JSON.parse(outside["list_orders"]!).orders).toEqual([]); // it fails closed: no rows at all
			expect(outside).not.toEqual(right);
		});
	});

	it("planted bug 3, a query with no org_id filter: only the check of the queries catches it", async () => {
		const forgetful: Route[] = [{ name: "forgetful", run: async (c) => (await c.query("SELECT order_no, ship_to_city, org_id FROM staging.orders ORDER BY org_id, order_no")).rows }];
		const withPolicies = await withClient(CONNECTOR_URL, (connector) => runRoutes(connector, forgetful));
		expect(withPolicies["forgetful"]).toContain(A);
		expect(withPolicies["forgetful"]).not.toContain(B); // the matrix sees nothing wrong
		const withoutPolicies = await withClient(OWNER_URL, (owner) => runRoutes(owner, forgetful));
		expect(withoutPolicies["forgetful"]).toContain(B);
		expect(withoutPolicies).not.toEqual(withPolicies);
	});
});

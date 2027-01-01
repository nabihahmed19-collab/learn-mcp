import { env } from "cloudflare:workers";
import type { Client } from "../../src/tenant/neon.ts";
import { connectNeon } from "../../src/tenant/neon.ts";

const urls = env as unknown as Record<"TEST_CONNECTOR_URL" | "TEST_OWNER_URL" | "TEST_ENTERPRISE_CONNECTOR_URL" | "TEST_ENTERPRISE_OWNER_URL", string>;
/** The Worker's role: row-level security holds it to one company. */
export const CONNECTOR_URL = urls.TEST_CONNECTOR_URL;
/** The owner on Neon has BYPASSRLS: no policy stops it, so only a query's own filter does. */
export const OWNER_URL = urls.TEST_OWNER_URL;
/** The same two roles on the dedicated database. */
export const ENTERPRISE_CONNECTOR_URL = urls.TEST_ENTERPRISE_CONNECTOR_URL;
export const ENTERPRISE_OWNER_URL = urls.TEST_ENTERPRISE_OWNER_URL;
export const hasDatabase = Boolean(CONNECTOR_URL && OWNER_URL && ENTERPRISE_CONNECTOR_URL && ENTERPRISE_OWNER_URL);
export const DATABASES = [
	{ name: "shared", connector: CONNECTOR_URL, owner: OWNER_URL },
	{ name: "dedicated", connector: ENTERPRISE_CONNECTOR_URL, owner: ENTERPRISE_OWNER_URL },
];

export async function withClient<T>(url: string, work: (client: Client) => Promise<T>): Promise<T> {
	const client = await connectNeon(url);
	try {
		return await work(client);
	} finally {
		await client.end();
	}
}

export const setCompany = (client: Client, orgId: string) => client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);

/** A fixed 1024-number vector. It has no real meaning: these tests check isolation, not search. */
const VECTOR = new Array(1024).fill(0.03125).join(",");

/** Both companies have an import with this same ID, so only the company tells them apart. */
export const SEEDED_IMPORT = "11111111-1111-4111-8111-111111111111";

/** The same for a report that waits for approval. */
export const SEEDED_REPORT = "33333333-3333-4333-8333-333333333333";

/** Two orders. Both companies use the same names, so a query with no company filter mixes them up. */
export async function seedCompany(client: Client, orgId: string, mark: string, price: number) {
	await client.query("BEGIN");
	await setCompany(client, orgId);
	const run = (sql: string, ...values: unknown[]) => client.query(sql, [orgId, ...values]);
	await run("INSERT INTO staging.customers VALUES ($1, 'Shared Shop', $2), ($1, 'No Orders Yet', $2)", mark);
	await run(
		`INSERT INTO staging.products (org_id, product_name, category, current_price)
		 VALUES ($1, 'Rice', 'Grains', $2::numeric), ($1, 'Tea', 'Drinks', $2::numeric + 1), ($1, 'Unpriced', 'Other', NULL)`, price);
	await run(
		`INSERT INTO staging.orders (org_id, order_no, order_date, customer_name, ship_to_city)
		 VALUES ($1, 'SO-1001', '2026-01-10', 'Shared Shop', $2), ($1, 'SO-1002', '2026-02-10', 'Shared Shop', $2)`, mark);
	await run(
		`INSERT INTO staging.order_items (org_id, order_no, line_no, product_name, unit_price, quantity)
		 VALUES ($1, 'SO-1001', 1, 'Rice', $2::numeric, 2), ($1, 'SO-1001', 2, 'Tea', $2::numeric + 1, 1), ($1, 'SO-1002', 1, 'Rice', $2::numeric, -1)`, price);
	await run("INSERT INTO staging.order_counters VALUES ($1, 1002)");
	await run("UPDATE staging.products SET description = 'A test product', description_embedding = $2::vector WHERE org_id = $1 AND product_name = 'Rice'", `[${VECTOR}]`);
	await run("INSERT INTO staging.policy_documents (org_id, document_id, title, updated_by) VALUES ($1, 'test-policy', 'Test policy', 'seed')");
	await run("INSERT INTO staging.policy_passages (org_id, document_id, line, content, embedding) VALUES ($1, 'test-policy', 1, '1. A test rule.', $2::vector)", `[${VECTOR}]`);
	await run("INSERT INTO staging.company_settings (org_id, currency, sales_threshold, updated_by) VALUES ($1, 'PKR', $2, 'test')", price);
	await run("INSERT INTO staging.company_playbooks (org_id, monthly_sales_target, product_terms, sign_off_steps, updated_by) VALUES ($1, $2::numeric, 'Terms ' || $2, ARRAY['Step ' || $2], 'test')", String(price));
	await run("INSERT INTO staging.imports (org_id, import_id, created_by, total_rows) VALUES ($1, $2, 'test-user', 3)", SEEDED_IMPORT);
	await run("INSERT INTO staging.import_rows (org_id, import_id, row_no, outcome, external_ref) VALUES ($1, $2, 2, 'skipped', $3)", SEEDED_IMPORT, `OLD-${price}`);
	const top = JSON.stringify({ months: [], top_products: [{ name: `Product ${price}`, orders: 1, units: 1, revenue: `${price}.00` }], top_customers: [] });
	await run("INSERT INTO staging.sales_reports (org_id, run_id, report_year, report_to_year, created_by, status, orders, units, revenue, totals, fingerprint, created_at, approve_by) VALUES ($1, $2, 2026, 2026, 'test-user', 'awaiting_approval', 1, 1, $3, $4, $3, '2026-12-31', '2099-01-01')", SEEDED_REPORT, price, top);
	await run("INSERT INTO staging.company_event_state (org_id, last_position) VALUES ($1, 1)");
	await run("INSERT INTO staging.company_events (org_id, position, name, caused_by, data, occurred_at) VALUES ($1, 1, 'order.created', 'test-user', jsonb_build_object('order_no', 'SO-1001', 'total', $2::text, 'customer_name', 'Shared Shop'), '2026-01-10')", `${price}.00`);
	await run("INSERT INTO staging.audit_log (org_id, user_id, tool, outcome) VALUES ($1, 'test-user', 'create_order', 'done')");
	for (const table of ["flat_sales", "sales_1nf"]) {
		await run(`INSERT INTO staging.${table} VALUES (1, $1, 'SO-1001', '2026-01-10', 'Shared Shop', $2, 'Rice', 'Grains', $3::numeric, 2)`, mark, price);
	}
	await client.query("COMMIT");
}

/** Deletes the companies of this test file, also those that a stopped run left behind. */
export async function removeCompanies(client: Client, mark: string) {
	const { rows } = await client.query<{ org_id: string }>("SELECT DISTINCT org_id FROM staging.customers WHERE city = $1", [mark]);
	for (const { org_id } of rows) {
		await client.query("BEGIN");
		await setCompany(client, org_id);
		for (const table of ["audit_log", "company_events", "company_event_state", "sales_reports", "import_rows", "imports", "order_items", "orders", "customers", "products", "order_counters", "company_settings", "company_playbooks", "flat_sales", "sales_1nf", "policy_passages", "policy_documents"]) {
			await client.query(`DELETE FROM staging.${table} WHERE org_id = $1`, [org_id]);
		}
		await client.query("COMMIT");
	}
}

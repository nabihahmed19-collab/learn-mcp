import { env } from "cloudflare:workers";
import type { Client } from "pg";
import { connectNeon } from "../src/db/neon.ts";

const urls = env as unknown as { TEST_CONNECTOR_URL: string; TEST_OWNER_URL: string };
/** The Worker's role: row-level security holds it to one company. */
export const CONNECTOR_URL = urls.TEST_CONNECTOR_URL;
/** The owner on Neon has BYPASSRLS: no policy stops it, so only a query's own filter does. */
export const OWNER_URL = urls.TEST_OWNER_URL;
export const hasDatabase = Boolean(CONNECTOR_URL && OWNER_URL);

export async function withClient<T>(url: string, work: (client: Client) => Promise<T>): Promise<T> {
	const client = await connectNeon(url);
	try {
		return await work(client);
	} finally {
		await client.end();
	}
}

export const setCompany = (client: Client, orgId: string) => client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);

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
		for (const table of ["order_items", "orders", "customers", "products", "order_counters", "flat_sales", "sales_1nf"]) {
			await client.query(`DELETE FROM staging.${table} WHERE org_id = $1`, [org_id]);
		}
		await client.query("COMMIT");
	}
}

// Copies the demo company's sales to your own company, once, so that you have orders to try.
//   npm run db:demo -- <company id> [production]
// Each step has its own sign-in database, so your company has a new ID in each step.
import { connectNeon } from "../src/db/neon.ts";
import { ownerUrl } from "./target.ts";

const orgId = process.argv.slice(2).find((word) => word !== "production");
if (!orgId) {
	console.error("Add your company's ID.");
	process.exit(1);
}

// In this order, so an order never comes before its customer.
const TABLES = ["flat_sales", "sales_1nf", "products", "customers", "orders", "order_items", "order_counters"];
const client = await connectNeon(ownerUrl());
const setCompany = (id: string) => client.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
try {
	await client.query("BEGIN");
	for (const table of TABLES) {
		// The policies hold for scripts too: read as the demo company, then write as yours.
		await setCompany("demo-company");
		const { rows } = await client.query<{ row: object }>(`SELECT to_jsonb(t) AS row FROM staging.${table} t WHERE org_id = 'demo-company'`);
		await setCompany(orgId);
		const mine = rows.map(({ row }) => ({ ...row, org_id: orgId }));
		await client.query(`INSERT INTO staging.${table} SELECT * FROM jsonb_populate_recordset(NULL::staging.${table}, $1)`, [JSON.stringify(mine)]);
		console.log(`${table}: ${mine.length} row(s)`);
	}
	await client.query("COMMIT");
} catch (error) {
	await client.query("ROLLBACK");
	console.error("Nothing was copied. Error code:", (error as { code?: string }).code, "(23505 means that this company already has data)");
	process.exitCode = 1;
} finally {
	await client.end();
}

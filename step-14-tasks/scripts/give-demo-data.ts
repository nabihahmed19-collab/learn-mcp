// Gives your own company the demo company's sales, once, so that you have orders to try.
//   npm run db:demo -- <company id> [enterprise] [production]
// On the shared database it copies them. On a dedicated database it MOVES them, because that
// database may hold one company only.
import { connectNeon } from "../src/tenant/neon.ts";
import { ownerUrl, TARGETS } from "./target.ts";

const words = process.argv.slice(2);
const orgId = words.find((word) => word !== "production" && word !== "enterprise");
const target = TARGETS.find((one) => one.name === (words.includes("enterprise") ? "enterprise" : "shared"))!;
if (!orgId) {
	console.error("Add your company's ID.");
	process.exit(1);
}

// In this order, so an order never comes before its customer.
const TABLES = ["flat_sales", "sales_1nf", "products", "customers", "orders", "order_items", "order_counters"];
const client = await connectNeon(ownerUrl(target));
const setCompany = (id: string) => client.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
try {
	await client.query("BEGIN");
	for (const table of TABLES) {
		// The policies hold for scripts too: read as the demo company, then write as yours.
		await setCompany("demo-company");
		const { rows } = await client.query<{ row: object }>(`SELECT to_jsonb(t) AS row FROM staging.${table} t WHERE org_id = 'demo-company'`);
		await setCompany(orgId);
		const mine = rows.map(({ row }) => ({ ...row, org_id: orgId }));
		// A company that already tried an import has a counter, even with no orders. Never lower it.
		const onClash = table === "order_counters" ? " ON CONFLICT (org_id) DO UPDATE SET last_no = greatest(staging.order_counters.last_no, excluded.last_no)" : "";
		await client.query(`INSERT INTO staging.${table} SELECT * FROM jsonb_populate_recordset(NULL::staging.${table}, $1)${onClash}`, [JSON.stringify(mine)]);
		console.log(`${table}: ${mine.length} row(s)`);
	}
	if (target.name === "enterprise") {
		await setCompany("demo-company");
		for (const table of TABLES.toReversed()) await client.query(`DELETE FROM staging.${table} WHERE org_id = 'demo-company'`);
		console.log("The demo company was removed from the dedicated database.");
	}
	await client.query("COMMIT");
} catch (error) {
	await client.query("ROLLBACK");
	console.error("Nothing was changed. Error code:", (error as { code?: string }).code, "(23505 means that this company already has data)");
	process.exitCode = 1;
} finally {
	await client.end();
}

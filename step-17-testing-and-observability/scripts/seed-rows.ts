// Writes the raw order lines of one company to verification/order-lines.csv, for working out the
// oracle answers by hand. It adds nothing up on purpose: the sums are a person's job.
//   npm run oracle:rows -- <company id> production
import { writeFileSync } from "node:fs";
import { connectNeon } from "../src/tenant/neon.ts";
import { ownerUrl, TARGETS } from "./target.ts";

const orgId = process.argv[2];
if (!orgId) throw new Error("Add the company's ID.");
const client = await connectNeon(ownerUrl(TARGETS[0]!));
try {
	await client.query("BEGIN READ ONLY");
	await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
	const { rows } = await client.query<Record<string, string>>(
		`SELECT o.order_no, o.order_date::text AS order_date, o.customer_name, i.product_name, i.quantity::text AS quantity, i.unit_price::text AS unit_price
		 FROM staging.orders o JOIN staging.order_items i ON i.org_id = o.org_id AND i.order_no = o.order_no
		 WHERE o.org_id = $1 AND o.order_date < '2027-01-01' ORDER BY o.order_no, i.line_no`,
		[orgId],
	);
	await client.query("COMMIT");
	const head = ["order_no", "order_date", "customer_name", "product_name", "quantity", "unit_price"];
	writeFileSync("verification/order-lines.csv", [head.join(","), ...rows.map((row) => head.map((key) => row[key]).join(","))].join("\n") + "\n");
	console.log(`${rows.length} order lines written to verification/order-lines.csv`);
} finally {
	await client.end();
}

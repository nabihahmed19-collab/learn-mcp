// Shows whether a search uses the vector index at this table size, and how many passages there are.
//   npm run explain
import { connectNeon } from "../src/tenant/neon.ts";
import { need } from "./policies.ts";

const production = process.argv.includes("production");
const client = await connectNeon(need(production ? "PRODUCTION_DATABASE_URL" : "CONNECTOR_DATABASE_URL"));
try {
	const count = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM staging.policy_passages");
	console.log(`policy_passages has ${count.rows[0]!.n} row(s) across every company.\n`);
	const vector = `[${new Array(1024).fill(0.03125).join(",")}]`;
	const plan = await client.query(
		"EXPLAIN SELECT 1 FROM staging.policy_passages WHERE org_id = current_setting('app.tenant_id', true) ORDER BY embedding <=> $1::vector LIMIT 3", [vector]);
	console.log(plan.rows.map((r: any) => r["QUERY PLAN"]).join("\n"));
} finally {
	await client.end();
}

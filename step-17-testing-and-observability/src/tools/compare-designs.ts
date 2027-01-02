import type { McpServer } from "@modelcontextprotocol/server";
import type { Client } from "../tenant/database.ts";
import { z } from "zod";
import { forTenant, type SalesData } from "../tenant/database.ts";
import { scopeLabel } from "../auth/scopes.ts";

// Runs the same question against the flat spreadsheet table and the normalized tables, so the
// model can show the difference. Both queries are fixed, and both are limited to the caller's company.
const CHECKS = {
	customer_count: {
		label: "Number of customers",
		flat: `SELECT count(DISTINCT customer_name)::int AS value FROM staging.flat_sales WHERE org_id = $1`,
		normalized: `SELECT count(*)::int AS value FROM staging.customers WHERE org_id = $1`,
	},
	cities_per_customer: {
		label: "Customers with more than one city",
		flat: `SELECT count(*)::int AS value FROM (
			SELECT customer_name FROM staging.flat_sales WHERE org_id = $1
			GROUP BY customer_name HAVING count(DISTINCT customer_city) > 1) t`,
		normalized: `SELECT count(*)::int AS value FROM (
			SELECT customer_name FROM staging.customers WHERE org_id = $1
			GROUP BY customer_name HAVING count(DISTINCT city) > 1) t`,
	},
	total_revenue: {
		label: "Total revenue",
		flat: `SELECT round(sum(unit_price * quantity), 2)::text AS value FROM staging.flat_sales WHERE org_id = $1`,
		normalized: `SELECT round(sum(unit_price * quantity), 2)::text AS value FROM staging.order_items WHERE org_id = $1`,
	},
} as const;

export async function compareDesigns(client: Client, orgId: string, check: keyof typeof CHECKS) {
	const value = async (sql: string) => (await client.query<{ value: string | number | null }>(sql, [orgId])).rows[0]?.value ?? null;
	return { flat: await value(CHECKS[check].flat), normalized: await value(CHECKS[check].normalized) };
}

export const checkNames = Object.keys(CHECKS) as [keyof typeof CHECKS, ...(keyof typeof CHECKS)[]];

const inputSchema = z.object({
	check: z.enum(checkNames).describe(
		"Which comparison to run: " + checkNames.map((name) => `${name} (${CHECKS[name].label})`).join("; ") + ".",
	),
});

export function registerCompareDesigns(server: McpServer, ctx: SalesData): void {
	server.registerTool(
		"compare_designs",
		{
			title: "Compare the flat table with the normalized tables",
			description:
				"Run one fixed check on the old flat spreadsheet table and on the normalized tables, and report both results. Use this to show why the design matters, for example when a customer has two cities in the flat table. It never changes data.",
			inputSchema,
			_meta: scopeLabel("compare_designs"),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async ({ check }) => {
			const { label } = CHECKS[check];
			const { flat, normalized } = await forTenant(ctx, (client) => compareDesigns(client, ctx.orgId, check));
			const text = `${label}\nFlat spreadsheet table: ${flat}\nNormalized tables: ${normalized}`;
			return { content: [{ type: "text", text }], structuredContent: { check, label, flat, normalized } };
		},
	);
}

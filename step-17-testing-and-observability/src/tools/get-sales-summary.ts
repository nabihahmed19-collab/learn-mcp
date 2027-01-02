import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { scopeLabel } from "../auth/scopes.ts";
import { forTenant, type SalesData } from "../tenant/database.ts";
import { GROUPS, salesTotals } from "../sales/queries.ts";
import { uiMeta, WIDGETS } from "../widgets/ui.ts";

const ROWS_MAX = 24;

const inputSchema = z.object({
	group_by: z.enum(GROUPS).describe("What each row is a total of: a month, a product or a customer."),
	from: z.iso.date().optional().describe("First order date to include, such as 2026-03-01."),
	to: z.iso.date().optional().describe("Last order date to include, such as 2026-03-31."),
});

const outputSchema = z.object({
	group_by: z.enum(GROUPS),
	rows: z.array(z.object({ name: z.string(), orders: z.number(), units: z.number(), revenue: z.string() })),
	total: z.object({ orders: z.number(), revenue: z.string() }),
	more: z.boolean(),
});

export function registerGetSalesSummary(server: McpServer, ctx: SalesData): void {
	server.registerTool(
		"get_sales_summary",
		{
			title: "Sum up sales",
			description: `Total this company's sales by month, product or customer, for all time or a date range. Shows a bar chart in the chat. Months come newest first, products and customers by revenue. Returns at most ${ROWS_MAX} rows, but 'total' always covers every order in the range. Use list_orders to see single orders.`,
			inputSchema,
			outputSchema,
			_meta: { ...scopeLabel("get_sales_summary"), ...uiMeta(WIDGETS.salesChart) },
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async ({ group_by, ...range }) => {
			const result = await forTenant(ctx, (client) => salesTotals(client, ctx.orgId, group_by, range, ROWS_MAX));
			const text = [
				`Sales by ${group_by}. Total: ${result.total.revenue} from ${result.total.orders} order(s).`,
				...result.rows.map((row) => `${row.name}: ${row.revenue} (${row.orders} order(s), ${row.units} units)`),
				...(result.more ? [`Only the first ${ROWS_MAX} rows are shown. Use a shorter date range to see others.`] : []),
			].join("\n");
			return { content: [{ type: "text", text }], structuredContent: { group_by, ...result } };
		},
	);
}

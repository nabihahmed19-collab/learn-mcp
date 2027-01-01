import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { scopeLabel } from "../auth/scopes.ts";
import { forTenant, type SalesData } from "../tenant/database.ts";
import { toolError } from "../errors.ts";
import { type After, listOrders } from "../sales/queries.ts";
import { uiMeta, WIDGETS } from "../widgets/ui.ts";

export const PAGE_MAX = 50;

const name = z.string().trim().min(1).max(200);
const inputSchema = z.object({
	order_no: name.optional().describe("Only the order with this number, such as SO-1004. Numbers count separately in each company."),
	from: z.iso.date().optional().describe("First order date to include, such as 2026-03-01."),
	to: z.iso.date().optional().describe("Last order date to include, such as 2026-03-31."),
	customer: name.optional().describe("Only this customer's orders. The full name, in upper or lower case."),
	product: name.optional().describe("Only orders that contain this product. The full name, in upper or lower case."),
	limit: z.int().min(1).max(PAGE_MAX).default(20).describe(`Orders per page, up to ${PAGE_MAX}.`),
	cursor: z.string().max(400).optional().describe("The next_cursor of the page before, exactly as it was. Keep the same filters. Leave it out for the first page."),
});

const outputSchema = z.object({
	orders: z.array(
		z.object({ order_no: z.string(), order_date: z.string(), customer_name: z.string(), ship_to_city: z.string(), lines: z.number(), total: z.string() }),
	),
	next_cursor: z.string().optional(),
});

// A cursor only says where the last page ended. It holds no company, so changing it can't
// open another company's orders.
const cursorSchema = z.object({ date: z.iso.date(), orderNo: z.string().max(100) });
export const writeCursor = (after: After) => btoa(encodeURIComponent(JSON.stringify(after)));
function readCursor(cursor: string): After | undefined {
	try {
		return cursorSchema.parse(JSON.parse(decodeURIComponent(atob(cursor))));
	} catch {
		return undefined;
	}
}

export function registerListOrders(server: McpServer, ctx: SalesData): void {
	server.registerTool(
		"list_orders",
		{
			title: "List orders",
			description:
				"List this company's orders, newest first, one page at a time, with each order's total. Filter by order number, date range, customer or product. Shows an orders table in the chat. If next_cursor comes back, there are more orders: call again with it. For totals over many orders use get_sales_summary instead of adding up pages.",
			inputSchema,
			outputSchema,
			_meta: { ...scopeLabel("list_orders"), ...uiMeta(WIDGETS.ordersTable) },
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async ({ cursor, limit, ...filters }) => {
			const after = cursor === undefined ? undefined : readCursor(cursor);
			if (cursor !== undefined && !after) return toolError("That cursor is not valid. Call list_orders without a cursor to start from the first page.");
			const { orders, next } = await forTenant(ctx, (client) => listOrders(client, ctx.orgId, filters, after, limit));
			const structuredContent = { orders, ...(next && { next_cursor: writeCursor(next) }) };
			const text =
				orders.length === 0
					? "No orders match."
					: orders.map((o) => `${o.order_no} | ${o.order_date} | ${o.customer_name} | ${o.lines} line(s) | ${o.total}`).join("\n") +
						(structuredContent.next_cursor ? `\nMore orders follow. next_cursor: ${structuredContent.next_cursor}` : "\nEnd of the list.");
			return { content: [{ type: "text", text }], structuredContent };
		},
	);
}

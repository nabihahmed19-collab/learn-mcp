import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { scopeLabel } from "../auth/scopes.ts";
import { listCustomersAndProducts } from "../sales/queries.ts";
import { forTenant, type SalesData } from "../tenant/database.ts";
import { uiMeta, WIDGETS } from "../widgets/ui.ts";

const outputSchema = z.object({
	customers: z.array(z.object({ name: z.string(), city: z.string() })),
	products: z.array(z.object({ name: z.string(), price: z.string().nullable() })),
});

/**
 * Opens the order-entry widget with this company's current customers and priced products, so a
 * clerk can pick from them instead of typing exact names. The widget itself calls create_order
 * (through the host, never bypassing the server's own checks) once the form is filled in.
 */
export function registerOpenOrderForm(server: McpServer, ctx: SalesData): void {
	server.registerTool(
		"open_order_form",
		{
			title: "Open the order form",
			description:
				"Open an order-entry form in the chat, with this company's customers and priced products to pick from. Call this right away, with no other message first, whenever the user says they want to place or record an order and has not already given every detail (the customer, and every product with its quantity) in that same message: don't ask them for those details in text, and don't wait for them to confirm opening a form, just open it. The form itself shows its own review step and saves the order (it calls create_order); don't call create_order yourself after opening the form.",
			inputSchema: z.object({}),
			outputSchema,
			_meta: { ...scopeLabel("open_order_form"), ...uiMeta(WIDGETS.orderForm) },
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async () => {
			const data = await forTenant(ctx, (client) => listCustomersAndProducts(client, ctx.orgId));
			const text =
				data.customers.length === 0 || data.products.length === 0
					? "This company has no customers or no priced products yet, so the form has nothing to pick from. Add them first."
					: `Order form opened, with ${data.customers.length} customer(s) and ${data.products.length} product(s) to choose from.`;
			return { content: [{ type: "text", text }], structuredContent: data };
		},
	);
}

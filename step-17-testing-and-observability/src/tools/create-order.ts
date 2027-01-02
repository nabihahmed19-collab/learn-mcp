import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { scopeLabel } from "../auth/scopes.ts";
import { forTenant, Refusal, type SalesData } from "../tenant/database.ts";
import { toolError } from "../errors.ts";
import { type EventMessage, withEvents } from "../events/publisher.ts";
import { createOrder } from "../sales/queries.ts";
import { checkWriteLimit, type UserState } from "../tenant/user-state.ts";

const name = z.string().trim().min(1).max(200);
const inputSchema = z.object({
	customer: name.describe("The customer's full name, exactly as it is stored, such as 'Ali Traders'."),
	items: z
		.array(
			z.object({
				product: name.describe("The product's full name, exactly as it is stored, such as 'Rice 5kg'."),
				quantity: z.int().min(1).max(10_000).describe("How many units, a whole number from 1."),
			}),
		)
		.min(1)
		.max(50)
		.refine((items) => new Set(items.map((item) => item.product)).size === items.length, "Put each product on one line only, with its full quantity.")
		.describe("One line for each product. There is no price here: the server uses today's price."),
});

const outputSchema = z.object({
	order_no: z.string(),
	order_date: z.string(),
	customer_name: z.string(),
	ship_to_city: z.string(),
	items: z.array(z.object({ product: z.string(), quantity: z.number(), unit_price: z.string(), amount: z.string() })),
	total: z.string(),
});

export function registerCreateOrder(server: McpServer, ctx: SalesData, userState: UserState, events: Queue<EventMessage>): void {
	server.registerTool(
		"create_order",
		{
			title: "Record an order",
			description:
				"Record a new order for an existing customer, dated today, at today's prices. Use this only when the user has ALREADY given, in their own message, the customer, every product and every quantity: call it right away then, without asking them to confirm first. If any of that is missing, or the user only says something like \"I want to place an order\" with no details yet, call open_order_form instead of asking questions in text: it lets them pick everything and review it before saving, and it calls this tool itself. The whole order is saved, or nothing is. Each call makes a new order, so never repeat a call that worked.",
			inputSchema,
			outputSchema,
			_meta: scopeLabel("create_order"),
			// It writes, but only adds. Calling it twice makes two orders, so it isn't idempotent.
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		async (input) => {
			const limited = await checkWriteLimit(userState);
			if (limited) return limited;
			try {
				const order = await withEvents(events, ctx, () => forTenant(ctx, (client) => createOrder(client, ctx.orgId, ctx.userId, input)));
				const text = `Saved order ${order.order_no} for ${order.customer_name}, total ${order.total}:\n${order.items.map((i) => `${i.quantity} x ${i.product} at ${i.unit_price} = ${i.amount}`).join("\n")}`;
				return { content: [{ type: "text", text }], structuredContent: order };
			} catch (error) {
				if (error instanceof Refusal) return toolError(error.message);
				throw error;
			}
		},
	);
}

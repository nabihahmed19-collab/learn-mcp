import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { scopeLabel } from "../auth/scopes.ts";
import { type EventMessage, withEvents } from "../events/publisher.ts";
import { createOrder } from "../sales/queries.ts";
import { forTenant, Refusal, type SalesData } from "../tenant/database.ts";
import { checkWriteLimit, type UserState } from "../tenant/user-state.ts";

const draftSchema = z.object({
	customer: z.string().nullable().describe("The customer's full name, or null if not chosen yet."),
	items: z.array(z.object({ product: z.string(), quantity: z.number() })).describe("One line per product. Adding the same product again adds to its quantity."),
});

const draftText = (draft: { customer: string | null; items: { product: string; quantity: number }[] }) =>
	draft.items.length === 0 && !draft.customer
		? "The draft is empty."
		: `Draft for ${draft.customer ?? "no customer yet"}:\n${draft.items.map((i) => `${i.quantity} x ${i.product}`).join("\n") || "(no items yet)"}`;

/**
 * A draft order that a rep builds over several messages before it becomes a real order. It
 * lives in this person's own UserState Durable Object (tenant/user-state.ts), never in Neon: it
 * is often abandoned, and it must read its own last change instantly, every time.
 */
export function registerDraftOrderTools(server: McpServer, ctx: SalesData, userState: UserState, events: Queue<EventMessage>): void {
	server.registerTool(
		"add_to_draft",
		{
			title: "Add to the draft order",
			description:
				"Add a customer, a product and a quantity to this person's one open draft order, or just the customer or just one product. Call this as the user gives you each piece, across as many messages as it takes: don't wait for the whole order before calling it. Adding a product that is already in the draft adds to its quantity; it never replaces it. The draft is private to you: nothing is saved to the company's orders until submit_draft is called.",
			inputSchema: z.object({
				customer: z.string().trim().min(1).max(200).optional().describe("The customer's full name, exactly as it is stored."),
				product: z.string().trim().min(1).max(200).optional().describe("One product's full name, exactly as it is stored. Give quantity with it."),
				quantity: z.int().min(1).max(10_000).optional().describe("How many more units of that product to add. Give product with it."),
			}),
			outputSchema: draftSchema,
			_meta: scopeLabel("add_to_draft"),
			// It only changes this person's own draft, which is never itself an order: calling it
			// again with the same arguments adds the quantity again, so it is not idempotent.
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		async (input) => {
			const limited = await checkWriteLimit(userState);
			if (limited) return limited;
			const draft = await userState.addToDraft(input);
			return { content: [{ type: "text", text: draftText(draft) }], structuredContent: draft };
		},
	);

	server.registerTool(
		"view_draft",
		{
			title: "View the draft order",
			description: "Show this person's one open draft order: the customer and the product lines added so far, if any.",
			inputSchema: z.object({}),
			outputSchema: draftSchema,
			_meta: scopeLabel("view_draft"),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async () => {
			const draft = await userState.viewDraft();
			return { content: [{ type: "text", text: draftText(draft) }], structuredContent: draft };
		},
	);

	server.registerTool(
		"clear_draft",
		{
			title: "Clear the draft order",
			description: "Empty this person's open draft order without saving it. Use this when the user says to start over or cancel the order they were building.",
			inputSchema: z.object({}),
			outputSchema: draftSchema,
			_meta: scopeLabel("clear_draft"),
			annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
		},
		async () => {
			const limited = await checkWriteLimit(userState);
			if (limited) return limited;
			const draft = await userState.clearDraft();
			return { content: [{ type: "text", text: "The draft was cleared." }], structuredContent: draft };
		},
	);

	server.registerTool(
		"submit_draft",
		{
			title: "Submit the draft order",
			description:
				"Save this person's open draft order as a real order, at today's prices, the same way create_order does. The draft is cleared only once the order is saved; if saving fails, the draft is left exactly as it was, so the user can fix the problem and try again without retyping it.",
			inputSchema: z.object({}),
			outputSchema: z.object({
				order_no: z.string(),
				order_date: z.string(),
				customer_name: z.string(),
				ship_to_city: z.string(),
				items: z.array(z.object({ product: z.string(), quantity: z.number(), unit_price: z.string(), amount: z.string() })),
				total: z.string(),
			}),
			_meta: scopeLabel("submit_draft"),
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		async () => {
			const limited = await checkWriteLimit(userState);
			if (limited) return limited;
			const draft = await userState.viewDraft();
			if (!draft.customer) return { isError: true, content: [{ type: "text", text: "The draft has no customer yet. Add one with add_to_draft before submitting." }] };
			if (draft.items.length === 0) return { isError: true, content: [{ type: "text", text: "The draft has no products yet. Add at least one with add_to_draft before submitting." }] };
			try {
				const order = await withEvents(events, ctx, () =>
					forTenant(ctx, (client) => createOrder(client, ctx.orgId, ctx.userId, { customer: draft.customer!, items: draft.items })),
				);
				// Only once Neon has confirmed the order is saved does the draft disappear.
				await userState.clearDraft();
				const text = `Saved order ${order.order_no} for ${order.customer_name}, total ${order.total}:\n${order.items.map((i) => `${i.quantity} x ${i.product} at ${i.unit_price} = ${i.amount}`).join("\n")}`;
				return { content: [{ type: "text", text }], structuredContent: order };
			} catch (error) {
				if (error instanceof Refusal) return { isError: true, content: [{ type: "text", text: `${error.message} The draft was kept, so you can fix this and submit again.` }] };
				throw error;
			}
		},
	);
}

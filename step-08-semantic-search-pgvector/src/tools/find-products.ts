import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { scopeLabel } from "../auth/scopes.ts";
import type { Embedder } from "../policies/embedder.ts";
import { nearestProducts } from "../policies/queries.ts";
import { forTenant, type SalesData } from "../tenant/database.ts";
import { embedQuestion, round, searchUnavailable } from "./search-sales-policy.ts";

const outputSchema = z.object({
	abstained: z.boolean(),
	message: z.string(),
	products: z.array(z.object({ product: z.string(), category: z.string(), description: z.string(), price: z.string().nullable(), similarity: z.number() })),
});

export function registerFindProducts(server: McpServer, ctx: SalesData, embedder: Embedder): void {
	server.registerTool(
		"find_products",
		{
			title: "Find products by what they are for",
			description:
				"Find this company's products from a need or a use, such as 'something to fry with', when the user doesn't know the product's name. It returns up to three products, best first, with their exact names, which create_order needs. Name the products you use, and claim only what their descriptions say. If abstained is true, tell the user that the catalog has nothing that fits. To find orders of a product whose name is known, use list_orders.",
			inputSchema: z.object({ need: z.string().trim().min(3).max(300).describe("What the product should do or be, in the user's own words.") }),
			outputSchema,
			_meta: scopeLabel("find_products"),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async ({ need }) => {
			const vector = await embedQuestion(embedder, need);
			if (!vector) return searchUnavailable();
			const nearest = await forTenant(ctx, (client) => nearestProducts(client, ctx.orgId, vector));
			const products = nearest.filter((p) => p.similarity >= embedder.threshold).map((p) => ({ ...p, similarity: round(p.similarity) }));
			const abstained = products.length === 0;
			const message = abstained
				? "Nothing in this company's catalog fits. Tell the user so, and don't suggest a product that is not in the catalog."
				: "These are the nearest products. Check each description against the need before you suggest it. A price of null is not set: don't guess it.";
			const text = abstained ? message : `${products.map((p) => `${p.product} | ${p.category} | ${p.price ?? "no price set"} | ${p.description}`).join("\n")}\n\n${message}`;
			return { content: [{ type: "text", text }], structuredContent: { abstained, message, products } };
		},
	);
}

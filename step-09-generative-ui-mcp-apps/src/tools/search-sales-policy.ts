import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { scopeLabel } from "../auth/scopes.ts";
import { toolError } from "../errors.ts";
import type { Embedder } from "../policies/embedder.ts";
import { nearestPassages } from "../policies/queries.ts";
import { forTenant, type SalesData } from "../tenant/database.ts";

const NOT_COVERED =
	"The company's policies don't cover this question. Tell the user exactly that, and suggest that they ask their manager. Don't answer from general knowledge, and don't guess a rule.";

const outputSchema = z.object({
	abstained: z.boolean(),
	message: z.string(),
	passages: z.array(z.object({ document: z.string(), title: z.string(), line: z.int(), text: z.string(), similarity: z.number() })),
});

export const round = (similarity: number) => Math.round(similarity * 1000) / 1000;

/** The same words for both search tools. The real error may hold the user's question, so only its kind is logged. */
export async function embedQuestion(embedder: Embedder, text: string): Promise<number[] | undefined> {
	try {
		return (await embedder.embed([text]))[0];
	} catch (error) {
		console.error(JSON.stringify({ event: "embedding_failed", kind: (error as Error).name }));
		return undefined;
	}
}
export const searchUnavailable = () => toolError("The search is not available at the moment. Say so, and try again in a minute. Don't answer from memory.");

export function registerSearchSalesPolicy(server: McpServer, ctx: SalesData, embedder: Embedder): void {
	server.registerTool(
		"search_sales_policy",
		{
			title: "Search the company's sales policies",
			description:
				"Find the rules in this company's own policies (discounts, returns, credit terms) that fit a question. Use this for every question about what is allowed, and never answer one from memory. It returns up to three rules, each with its document and line: answer only from them, and cite the document and line of each rule you use, such as (discounts, line 4). If abstained is true, no rule fits: tell the user that the policies don't cover it.",
			inputSchema: z.object({
				question: z.string().trim().min(3).max(500).describe("The user's question in their own words, such as: can I give a new customer 15% off?"),
			}),
			outputSchema,
			_meta: scopeLabel("search_sales_policy"),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async ({ question }) => {
			// Before the transaction, so that no database connection waits for the model.
			const vector = await embedQuestion(embedder, question);
			if (!vector) return searchUnavailable();
			const nearest = await forTenant(ctx, (client) => nearestPassages(client, ctx.orgId, vector));
			const passages = nearest.filter((p) => p.similarity >= embedder.threshold).map((p) => ({ ...p, similarity: round(p.similarity) }));
			const abstained = passages.length === 0;
			const message = abstained ? NOT_COVERED : "Answer only from these rules, and cite the document and line of each one you use. If none of them answers the question, say that the policies don't cover it.";
			const text = abstained ? message : `${passages.map((p) => `[${p.document}, line ${p.line}] ${p.text}`).join("\n")}\n\n${message}`;
			return { content: [{ type: "text", text }], structuredContent: { abstained, message, passages } };
		},
	);
}

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { scopeLabel } from "../auth/scopes.ts";
import { adminOnly, toolError } from "../errors.ts";
import type { Embedder } from "../policies/embedder.ts";
import { savePolicyDocument } from "../policies/queries.ts";
import { BadDocument, MAX_DOCUMENT, MAX_RULE, MAX_RULES, type Passage, splitPolicy, textToEmbed } from "../policies/split.ts";
import type { TenantContext } from "../tenant/context.ts";
import { forTenant, type SalesData } from "../tenant/database.ts";
import { checkWriteLimit, type UserState } from "../tenant/user-state.ts";

export function registerAddPolicyDocument(server: McpServer, ctx: SalesData, embedder: Embedder, tenant: TenantContext, userState: UserState): void {
	server.registerTool(
		"add_policy_document",
		{
			title: "Add or replace a policy document",
			description: `Save one policy document for everybody in this company, so that search_sales_policy can find its rules. Only a company admin may do it. If a document with this name exists, the new text replaces all of it, and the old rules are gone: confirm that with the user first. Each rule starts on its own line with its number ("1. ..."), and lines right below a rule belong to it. At most ${MAX_RULES} rules, ${MAX_RULE} characters per rule and ${MAX_DOCUMENT} in all. Pass the user's text unchanged: don't shorten, correct or add rules.`,
			inputSchema: z.object({
				document: z.string().max(60).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use small letters, numbers and hyphens, such as credit-terms.").describe("The document's short name, used in citations, such as returns or credit-terms. The same name replaces the old version."),
				title: z.string().trim().min(3).max(120).describe("The document's title, such as Returns policy. It helps the search, so say what the rules are about."),
				// Longer texts are refused below with a clearer message. This limit only stops huge ones.
				text: z.string().min(1).max(200_000).describe("The whole document, with one numbered rule per line."),
			}),
			outputSchema: z.object({ document: z.string(), title: z.string(), rules: z.int(), replaced: z.boolean() }),
			_meta: scopeLabel("add_policy_document"),
			// Destructive, because it can replace an older version.
			annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
		},
		async ({ document, title, text }) => {
			if (tenant.role !== "admin") return adminOnly("add policy documents", tenant.role);
			const limited = await checkWriteLimit(userState);
			if (limited) return limited;
			let passages: Passage[];
			try {
				passages = splitPolicy(text);
			} catch (error) {
				if (error instanceof BadDocument) return toolError(`${error.message} Nothing was saved.`);
				throw error;
			}
			let vectors: number[][];
			try {
				vectors = await embedder.embed(passages.map((passage) => textToEmbed(title, passage)));
			} catch (error) {
				console.error(JSON.stringify({ event: "embedding_failed", kind: (error as Error).name }));
				return toolError("The document could not be prepared for search, so nothing was saved and the old version is still there. Try again in a minute.");
			}
			const { replaced } = await forTenant(ctx, (client) => savePolicyDocument(client, ctx.orgId, ctx.userId, { document, title, passages, vectors }));
			const structuredContent = { document, title, rules: passages.length, replaced };
			return { content: [{ type: "text", text: `${replaced ? "Replaced" : "Added"} "${title}" (${document}) for ${tenant.orgName}: ${passages.length} rule(s).` }], structuredContent };
		},
	);
}

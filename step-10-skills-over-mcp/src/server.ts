import { McpServer } from "@modelcontextprotocol/server";
import { createAuth } from "./auth/auth.ts";
import { openNoteBox } from "./notes.ts";
import { registerSummarizeNotes } from "./prompts/summarize-notes.ts";
import { registerNoteResource } from "./resources/note.ts";
import { registerCompareDesigns } from "./tools/compare-designs.ts";
import { registerAnswerBusinessQuestion } from "./tools/answer-business-question.ts";
import { registerDescribeSchema } from "./tools/describe-schema.ts";
import type { TenantContext } from "./tenant/context.ts";
import { type DatabaseEnv, openSales } from "./tenant/database.ts";
import { registerCompanySettings } from "./tools/company-settings.ts";
import { registerListMyCompanies } from "./tools/list-my-companies.ts";
import { registerMemberTools } from "./tools/members.ts";
import { registerCreateOrder } from "./tools/create-order.ts";
import { registerGetSalesSummary } from "./tools/get-sales-summary.ts";
import { registerListOrders } from "./tools/list-orders.ts";
import { registerCreateNote } from "./tools/create-note.ts";
import { registerDeleteNote } from "./tools/delete-note.ts";
import { registerGetNote } from "./tools/get-note.ts";
import { registerListCompanyMembers } from "./tools/list-company-members.ts";
import { registerListNotes } from "./tools/list-notes.ts";
import { createEmbedder } from "./policies/embedder.ts";
import { registerAddPolicyDocument } from "./tools/add-policy-document.ts";
import { registerFindProducts } from "./tools/find-products.ts";
import { registerSearchSalesPolicy } from "./tools/search-sales-policy.ts";
import { registerOpenOrderForm } from "./tools/open-order-form.ts";
import { registerWidgetResources } from "./widgets/register.ts";
import { registerSkills } from "./skills/source.ts";
import { registerUpdateCompanyPlaybook } from "./tools/update-company-playbook.ts";

type ServerEnv = DatabaseEnv & Pick<Env, "NOTES" | "AUTH_DB" | "AI" | "EMBEDDER" | "BETTER_AUTH_SECRET" | "BETTER_AUTH_URL">;

/**
 * The per-request factory. createMcpHandler calls this for every request, so each
 * request gets its own McpServer and nothing from one call can leak into another.
 * Keep it cheap: it only registers features. The notes live in KV, never in here.
 *
 * Everything here is built from one tenant context. The tools get a note box and sales data that
 * open only this caller's company, never the whole store.
 */
export function createServer(env: ServerEnv, tenant: TenantContext): McpServer {
	const server = new McpServer({
		name: "learn-mcp-step-10",
		version: "1.0.0",
	});
	const box = openNoteBox(env.NOTES, tenant);
	const sales = openSales(env, tenant);
	const embedder = createEmbedder(env);

	registerListNotes(server, box);
	registerGetNote(server, box);
	registerCreateNote(server, box);
	registerDeleteNote(server, box);
	registerListMyCompanies(server, env.AUTH_DB, tenant);
	registerListCompanyMembers(server, env.AUTH_DB, tenant);
	registerMemberTools(server, () => createAuth(env), env.AUTH_DB, env.BETTER_AUTH_URL, tenant);
	registerCompanySettings(server, env.NOTES, sales, tenant);
	registerUpdateCompanyPlaybook(server, sales, tenant);
	registerDescribeSchema(server, sales);
	registerAnswerBusinessQuestion(server, sales);
	registerCompareDesigns(server, sales);
	registerListOrders(server, sales);
	registerGetSalesSummary(server, sales);
	registerCreateOrder(server, sales);
	registerSearchSalesPolicy(server, sales, embedder);
	registerFindProducts(server, sales, embedder);
	registerAddPolicyDocument(server, sales, embedder, tenant);
	registerOpenOrderForm(server, sales);

	registerNoteResource(server, box);
	registerWidgetResources(server);
	registerSkills(server, sales, tenant);
	// It only writes a message, and reads no company data, so it needs no tenant.
	registerSummarizeNotes(server);

	return server;
}

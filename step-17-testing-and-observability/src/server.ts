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
import { registerDraftOrderTools } from "./tools/draft-order.ts";
import { registerBulkImportOrders } from "./tools/bulk-import-orders.ts";
import { registerGetImportStatus } from "./tools/get-import-status.ts";
import { registerReportTools } from "./tools/sales-reports.ts";
import { openReports } from "./reports/runs.ts";
import { registerTasks } from "./tasks/register.ts";
import { registerEvents } from "./events/register.ts";
import { openCompanyEvents } from "./events/company.ts";
import { registerListRecentEvents } from "./tools/list-recent-events.ts";
import { openAudit } from "./security/audit.ts";
import { openConfirmations } from "./security/confirm.ts";
import { guardTools } from "./security/guard.ts";
import { UNTRUSTED } from "./security/text.ts";
import { openUserState } from "./tenant/user-state.ts";

type ServerEnv = DatabaseEnv & Pick<Env, "NOTES" | "ORDER_IMPORTS" | "EVENTS" | "SALES_REPORTS" | "AUTH_DB" | "AI" | "EMBEDDER" | "BETTER_AUTH_SECRET" | "CONFIRMATION_KEY" | "AI_CALLS" | "BETTER_AUTH_URL">;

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
		name: "learn-mcp-step-17",
		version: "1.0.0",
	}, { instructions: `Sales and notes of one company. ${UNTRUSTED}` });
	const box = openNoteBox(env.NOTES, tenant);
	const sales = openSales(env, tenant);
	const embedder = createEmbedder(env);
	// This caller's own Durable Object (tenant/user-state.ts): a draft order and a write-rate
	// limit, named only from the verified company and user, never from tool input.
	const userState = openUserState(tenant);

	// Both come before the first tool: every tool below gets the same checks and an audit record.
	const audit = openAudit(sales, tenant, env.AUTH_DB);
	guardTools(server, tenant, audit, env.AI_CALLS);
	const confirm = openConfirmations(env.CONFIRMATION_KEY, tenant, userState);

	registerListNotes(server, box);
	registerGetNote(server, box);
	registerCreateNote(server, box, userState);
	registerDeleteNote(server, box, confirm, userState);
	registerListMyCompanies(server, env.AUTH_DB, tenant);
	registerListCompanyMembers(server, env.AUTH_DB, tenant);
	registerMemberTools(server, () => createAuth(env), env.AUTH_DB, env.BETTER_AUTH_URL, tenant, userState, confirm);
	registerCompanySettings(server, env.NOTES, sales, tenant, userState);
	registerUpdateCompanyPlaybook(server, sales, tenant, userState);
	registerDescribeSchema(server, sales);
	registerAnswerBusinessQuestion(server, sales);
	registerCompareDesigns(server, sales);
	registerListOrders(server, sales);
	registerGetSalesSummary(server, sales);
	registerCreateOrder(server, sales, userState, env.EVENTS);
	registerSearchSalesPolicy(server, sales, embedder);
	registerFindProducts(server, sales, embedder);
	registerAddPolicyDocument(server, sales, embedder, tenant, userState, confirm);
	registerOpenOrderForm(server, sales);
	registerDraftOrderTools(server, sales, userState, env.EVENTS);
	registerBulkImportOrders(server, sales, tenant, env.ORDER_IMPORTS, userState, confirm);
	registerGetImportStatus(server, sales);
	const reports = openReports(sales, tenant, env.SALES_REPORTS, env.AUTH_DB);
	registerReportTools(server, reports, tenant, env.SALES_REPORTS, env.AUTH_DB, userState, confirm);
	registerTasks(server, reports, userState, audit);
	const events = openCompanyEvents(tenant);
	registerEvents(server, tenant, events, userState, audit);
	registerListRecentEvents(server, tenant, events);

	registerNoteResource(server, box);
	registerWidgetResources(server);
	registerSkills(server, sales, tenant);
	// It only writes a message, and reads no company data, so it needs no tenant.
	registerSummarizeNotes(server);

	return server;
}

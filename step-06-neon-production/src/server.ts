import { McpServer } from "@modelcontextprotocol/server";
import type { Caller } from "./auth/caller.ts";
import { openNoteBox } from "./notes.ts";
import { registerSummarizeNotes } from "./prompts/summarize-notes.ts";
import { registerNoteResource } from "./resources/note.ts";
import { registerCompareDesigns } from "./tools/compare-designs.ts";
import { registerAnswerBusinessQuestion } from "./tools/answer-business-question.ts";
import { registerDescribeSchema } from "./tools/describe-schema.ts";
import type { TenantContext } from "./db/tenant.ts";
import { registerCreateOrder } from "./tools/create-order.ts";
import { registerGetSalesSummary } from "./tools/get-sales-summary.ts";
import { registerListOrders } from "./tools/list-orders.ts";
import { registerCreateNote } from "./tools/create-note.ts";
import { registerDeleteNote } from "./tools/delete-note.ts";
import { registerGetNote } from "./tools/get-note.ts";
import { registerListCompanyMembers } from "./tools/list-company-members.ts";
import { registerListNotes } from "./tools/list-notes.ts";

/**
 * The per-request factory. createMcpHandler calls this for every request, so each
 * request gets its own McpServer and nothing from one call can leak into another.
 * Keep it cheap: it only registers features. The notes live in KV, never in here.
 *
 * The tools get a note box that opens only this caller's notes, never the whole store.
 */
export function createServer(env: Pick<Env, "NOTES" | "AUTH_DB" | "HYPERDRIVE">, caller: Caller): McpServer {
	const server = new McpServer({
		name: "learn-mcp-step-06",
		version: "1.0.0",
	});
	const box = openNoteBox(env.NOTES, caller);
	// Hyperdrive gives a connection string that only works inside this Worker.
	const sales: TenantContext = { connectionString: env.HYPERDRIVE.connectionString, orgId: caller.orgId, userId: caller.userId };

	registerListNotes(server, box);
	registerGetNote(server, box);
	registerCreateNote(server, box);
	registerDeleteNote(server, box);
	registerListCompanyMembers(server, env.AUTH_DB, caller);
	registerDescribeSchema(server, sales);
	registerAnswerBusinessQuestion(server, sales);
	registerCompareDesigns(server, sales);
	registerListOrders(server, sales);
	registerGetSalesSummary(server, sales);
	registerCreateOrder(server, sales);

	registerNoteResource(server, box);
	registerSummarizeNotes(server);

	return server;
}

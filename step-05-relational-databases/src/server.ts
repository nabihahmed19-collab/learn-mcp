import { McpServer } from "@modelcontextprotocol/server";
import type { Caller } from "./auth/caller.ts";
import { openNoteBox } from "./notes.ts";
import { registerSummarizeNotes } from "./prompts/summarize-notes.ts";
import { registerNoteResource } from "./resources/note.ts";
import { registerCompareDesigns } from "./tools/compare-designs.ts";
import { registerAnswerBusinessQuestion } from "./tools/answer-business-question.ts";
import { registerDescribeSchema } from "./tools/describe-schema.ts";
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
export function createServer(env: Pick<Env, "NOTES" | "AUTH_DB"> & { DATABASE_URL?: string }, caller: Caller): McpServer {
	const server = new McpServer({
		name: "learn-mcp-step-05",
		version: "1.0.0",
	});
	const box = openNoteBox(env.NOTES, caller);

	registerListNotes(server, box);
	registerGetNote(server, box);
	registerCreateNote(server, box);
	registerDeleteNote(server, box);
	registerListCompanyMembers(server, env.AUTH_DB, caller);
	registerDescribeSchema(server, env.DATABASE_URL);
	registerAnswerBusinessQuestion(server, env.DATABASE_URL, caller.orgId);
	registerCompareDesigns(server, env.DATABASE_URL, caller.orgId);

	registerNoteResource(server, box);
	registerSummarizeNotes(server);

	return server;
}

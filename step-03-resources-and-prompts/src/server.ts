import { McpServer } from "@modelcontextprotocol/server";
import { registerSummarizeNotes } from "./prompts/summarize-notes.ts";
import { registerNoteResource } from "./resources/note.ts";
import { registerCreateNote } from "./tools/create-note.ts";
import { registerDeleteNote } from "./tools/delete-note.ts";
import { registerGetNote } from "./tools/get-note.ts";
import { registerListNotes } from "./tools/list-notes.ts";

/**
 * The per-request factory. createMcpHandler calls this for every request, so each
 * request gets its own McpServer and nothing from one call can leak into another.
 * Keep it cheap: it only registers features. The notes live in KV, never in here.
 *
 * `onNotesChanged` runs after a note is saved or deleted, so apps can hear that the list changed.
 */
export function createServer(notes: KVNamespace, onNotesChanged: () => void): McpServer {
	const server = new McpServer({
		name: "learn-mcp-step-03",
		version: "1.0.0",
	});

	registerListNotes(server, notes);
	registerGetNote(server, notes);
	registerCreateNote(server, notes, onNotesChanged);
	registerDeleteNote(server, notes, onNotesChanged);

	registerNoteResource(server, notes);
	registerSummarizeNotes(server);

	return server;
}

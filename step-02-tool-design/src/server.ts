import { McpServer } from "@modelcontextprotocol/server";
import { registerCreateNote } from "./tools/create-note.ts";
import { registerDeleteNote } from "./tools/delete-note.ts";
import { registerGetNote } from "./tools/get-note.ts";
import { registerListNotes } from "./tools/list-notes.ts";

/**
 * The per-request factory. createMcpHandler calls this for every request, so each
 * request gets its own McpServer and nothing from one call can leak into another.
 * Keep it cheap: it only registers tools. The notes live in KV, never in here.
 */
export function createServer(notes: KVNamespace): McpServer {
	const server = new McpServer({
		name: "learn-mcp-step-02",
		version: "1.0.0",
	});

	registerListNotes(server, notes);
	registerGetNote(server, notes);
	registerCreateNote(server, notes);
	registerDeleteNote(server, notes);

	return server;
}

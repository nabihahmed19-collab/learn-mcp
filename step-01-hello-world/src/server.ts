import { McpServer } from "@modelcontextprotocol/server";
import { registerGetTime } from "./tools/get-time.ts";
import { registerGreet } from "./tools/greet.ts";

/**
 * The per-request factory. createMcpHandler calls this for every request, so each
 * request gets its own McpServer and nothing from one call can leak into another.
 * Keep it cheap: it only registers tools, and does no I/O.
 */
export function createServer(): McpServer {
	const server = new McpServer({
		name: "learn-mcp-step-01",
		version: "1.0.0",
	});

	registerGreet(server);
	registerGetTime(server);

	return server;
}

import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Created once, when the Worker starts. The handler holds no request data: it only
// remembers the factory, which it calls on every request to build a fresh McpServer.
// `legacy: "stateless"` (the default, written out here so it's visible) lets clients
// still on the older protocol connect, with each of their POSTs also served statelessly.
//
// notify.resourcesChanged() reaches only apps with a subscriptions/listen stream open on
// this same handler, in this same copy of the Worker. Others read the list again when they need it.
const mcpHandler = createMcpHandler(() => createServer(env.NOTES, () => mcpHandler.notify.resourcesChanged()), {
	route: "/mcp",
	legacy: "stateless",
});

// Export an object with `fetch`, not the handler itself: a function default export
// is treated as a WorkerEntrypoint class.
export default {
	fetch(request, env, ctx): Promise<Response> {
		return mcpHandler(request, env, ctx);
	},
} satisfies ExportedHandler<Env>;

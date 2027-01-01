import { env } from "cloudflare:workers";
import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler } from "agents/mcp/server";
import { createInsufficientScopeError } from "better-auth/oauth2";
import { askInChatGPT, createAskingServer, isChatGPT, questionFrom } from "./auth/ask-for-more.ts";
import { createAuth, mcpResource } from "./auth/auth.ts";
import { FIRST_SCOPES, scopesForMethod, scopesForTool, scopesToAskFor } from "./auth/scopes.ts";
import { handleImportBatch } from "./imports/consumer.ts";
import { handleEventBatch } from "./events/publisher.ts";
import { handlePage } from "./pages/pages.ts";
import { createServer } from "./server.ts";
import { tenantObjectName } from "./tenant/names.ts";
import { resolveTenant, type TenantContext, tenantFrom, toAuthInfo } from "./tenant/context.ts";

// Re-exported so cloudflare.config.ts's entrypoint module carries this class, and so
// `exports.UserState` (../tenant/user-state.ts) resolves to it at runtime.
export { UserState } from "./durable/user-state.ts";
// One object per company, with its events and subscriptions (events/company.ts).
export { CompanyEvents } from "./durable/company-events.ts";
// The report job, for the same reason: cloudflare.config.ts declares it with exports.workflow().
export { GenerateSalesReport } from "./reports/workflow.ts";

// Created once, when the Worker starts. The handler holds no request data: it only
// remembers the factory, which it calls on every request to build a fresh McpServer
// for the person who is calling. `legacy: "stateless"` (the default, written out here so
// it's visible) lets apps still on the older protocol connect.
const mcpHandler = createMcpHandler(({ authInfo }) => {
	const question = questionFrom(authInfo);
	return question ? createAskingServer(question) : createServer(env, tenantFrom(authInfo));
}, {
	route: "/mcp",
	legacy: "stateless",
});

const PAGES = new Set(["/sign-in", "/sign-up", "/sign-out", "/choose-company", "/consent", "/join"]);

// Better Auth has many more addresses, such as inviting people or managing apps. We don't use
// them, because our tools and pages do that work with their own checks, so they are not reachable from outside. Our pages call the few they need directly.
const PUBLIC_AUTH = new Set([
	"/api/auth/oauth2/authorize",
	"/api/auth/oauth2/token",
	"/api/auth/oauth2/register",
	"/api/auth/oauth2/revoke",
	"/api/auth/jwks",
	"/api/auth/error",
]);

export default {
	async fetch(request, env): Promise<Response> {
		const { pathname } = new URL(request.url);

		if (pathname === "/mcp") return handleMcp(request, env);
		if (PAGES.has(pathname)) {
			return handlePage({ request, auth: createAuth(env), db: env.AUTH_DB, baseURL: env.BETTER_AUTH_URL });
		}
		// The .well-known documents tell an app where to sign in.
		if (PUBLIC_AUTH.has(pathname) || pathname.startsWith("/.well-known/")) return createAuth(env).handler(request);

		return new Response("Not Found", { status: 404 });
	},
	// Cloudflare calls this with messages from the queues in cloudflare.config.ts. No request
	// and no token is involved, so the consumer checks the company and the person by itself.
	async queue(batch, env): Promise<void> {
		if (batch.queue.startsWith("learn-mcp-step-16-events")) await handleEventBatch(batch, env);
		else await handleImportBatch(batch, env);
	},
} satisfies ExportedHandler<Env>;

/** Every request to /mcp passes three checks before a tool runs: the token, the person, the permission. */
async function handleMcp(request: Request, env: Env): Promise<Response> {
	// A browser asks this before it sends a request. It never carries a token, and it reads nothing.
	if (request.method === "OPTIONS") return mcpHandler.fetch(request);

	// 1. The token: signature, issuer, expiry, and that it was made for this server. With no good
	// token, the answer is a 401 that tells the app where to sign in and what to ask for first.
	const protectedHandler = requireMcpAuth(
		createAuth(env),
		async (verifiedRequest, claims) => {
			// 2. The person: still in the company, and with which role today?
			const tenant = await resolveTenant(env.AUTH_DB, claims);
			if (!tenant) {
				return rpcError(403, "You are not a member of this company any more. Connect again to choose another company.");
			}

			// Not too many: one person can't keep the server busy for everybody else.
			const { success } = await env.CALLS.limit({ key: tenantObjectName(tenant) });
			if (!success) return rpcError(429, "Too many requests in the last minute. Wait a minute and try again.");

			// 3. The permission: did they approve what this tool needs?
			const body: unknown =
				verifiedRequest.method === "POST" ? await verifiedRequest.clone().json().catch(() => undefined) : undefined;
			logDiscovery(body, String(claims.azp ?? ""));
			const needed = neededScopes(body, tenant);
			const granted = new Set(String(claims.scope ?? "").split(" "));
			if (!needed.every((scope) => granted.has(scope))) {
				const scopes = scopesToAskFor(needed, granted);
				const authInfo = toAuthInfo(tenant, claims);
				// ChatGPT doesn't act on the standard answer below, so it gets the same refusal in its own form.
				const tool = toolIn(body);
				if (tool && isChatGPT(authInfo.clientId)) {
					return mcpHandler.fetch(verifiedRequest, { authInfo: askInChatGPT(authInfo, tool, scopes, env.BETTER_AUTH_URL) });
				}
				// The standard: a 403 that names every permission to ask for, in one go.
				throw createInsufficientScopeError(scopes);
			}

			return mcpHandler.fetch(verifiedRequest, { authInfo: toAuthInfo(tenant, claims) });
		},
		{ resource: mcpResource(env), requiredScopes: FIRST_SCOPES, challengeScopes: FIRST_SCOPES },
	);
	return protectedHandler(request);
}

/** Shows an operator which apps look for our features, and which of them really ask for the events. No names, no data. */
function logDiscovery(body: unknown, clientId: string): void {
	const method = (body as { method?: unknown } | undefined)?.method;
	if (typeof method !== "string" || !/^(initialize|server\/discover|tools\/list|events\/(list|poll|subscribe|unsubscribe))$/.test(method)) return;
	console.log(JSON.stringify({ event: "app_asks", method, app: isChatGPT(clientId) ? "chatgpt" : "other" }));
}

/** An older app may send several messages at once, so this looks at all of them. */
function neededScopes(body: unknown, tenant: TenantContext): string[] {
	const messages = Array.isArray(body) ? body : [body];
	const scopes = messages.flatMap((message) =>
		message?.method === "tools/call" ? scopesForTool(String(message.params?.name), tenant) : scopesForMethod(message?.method),
	);
	return [...new Set(scopes)];
}

/** The tool that a single message calls, if it calls one. */
function toolIn(body: unknown): string | undefined {
	const message = body as { method?: unknown; params?: { name?: unknown } } | undefined;
	return message?.method === "tools/call" && typeof message.params?.name === "string" ? message.params.name : undefined;
}

const rpcError = (status: number, message: string) =>
	Response.json({ jsonrpc: "2.0", error: { code: -32_000, message }, id: null }, { status });

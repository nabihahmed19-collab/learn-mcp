import { env, exports } from "cloudflare:workers";

export const BASE = "https://example.com";
export const REDIRECT = "https://app.example/callback";
const PROTOCOL_VERSION = "2026-07-28";

export const send = (request: Request) => exports.default.fetch(request, { redirect: "manual" });
export const get = (path: string, headers: HeadersInit = {}) => send(new Request(new URL(path, BASE), { headers, redirect: "manual" }));

/** One person's browser: it keeps cookies and never follows a redirect by itself. */
export class Browser {
	cookies = new Map<string, string>();
	// Each browser has its own address, so the password limit of one test can't stop another.
	ip = `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

	async open(address: string, form?: Record<string, string>, origin = BASE): Promise<Response> {
		const headers = new Headers({ Accept: "text/html", "CF-Connecting-IP": this.ip });
		if (this.cookies.size > 0) headers.set("Cookie", [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "));
		if (form) headers.set("Origin", origin);
		const response = await send(
			new Request(new URL(address, BASE), {
				method: form ? "POST" : "GET",
				headers,
				body: form && new URLSearchParams(form),
				redirect: "manual",
			}),
		);
		for (const cookie of response.headers.getSetCookie()) {
			const [pair = "", ...rest] = cookie.split(";");
			const at = pair.indexOf("=");
			if (rest.some((part) => /max-age=0/i.test(part))) this.cookies.delete(pair.slice(0, at));
			else this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
		}
		return response;
	}
}

export const goesTo = (response: Response) => new URL(response.headers.get("Location") ?? "about:blank", BASE);

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** An app such as Claude: it registers, asks, and swaps its code for a token. */
export async function registerApp(scope = "notes:read notes:write members:read offline_access"): Promise<string> {
	const response = await send(
		new Request(`${BASE}/api/auth/oauth2/register`, {
			method: "POST",
			headers: { "Content-Type": "application/json", "CF-Connecting-IP": `10.1.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
			body: JSON.stringify({ client_name: "Test app", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none", scope }),
		}),
	);
	if (!response.ok) throw new Error(`Could not register: ${await response.text()}`);
	return ((await response.json()) as { client_id: string }).client_id;
}

export async function authorizeUrl(clientId: string, scope: string, resource = `${BASE}/mcp`) {
	const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
	const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
	const query = new URLSearchParams({
		response_type: "code",
		client_id: clientId,
		redirect_uri: REDIRECT,
		scope,
		state: "state-1",
		code_challenge: challenge,
		code_challenge_method: "S256",
		resource,
	});
	return { url: `/api/auth/oauth2/authorize?${query}`, verifier };
}

export const tokenRequest = (fields: Record<string, string>) =>
	send(
		new Request(`${BASE}/api/auth/oauth2/token`, {
			method: "POST",
			headers: { "CF-Connecting-IP": `10.2.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
			body: new URLSearchParams({ resource: `${BASE}/mcp`, ...fields }),
		}),
	);

export type Tokens = { access_token: string; refresh_token?: string; scope: string };
export type Person = { browser: Browser; clientId: string; tokens: Tokens; userId: string; orgId: string; email: string };

export const claimsOf = (token: string) => JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")));

/** Goes through every page, from the app's request to its token, as a new person. */
export async function connect(name: string, scope = "notes:read notes:write offline_access"): Promise<Person> {
	const browser = new Browser();
	const clientId = await registerApp();
	const email = `${name.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}@example.com`;
	const { url, verifier } = await authorizeUrl(clientId, scope);

	const signIn = goesTo(await browser.open(url));
	const made = await browser.open(`/sign-up${signIn.search}`, { name, email, password: "a long test password" });
	if (made.status !== 303) throw new Error(`Sign-up failed: ${made.status} ${await made.text()}`);
	const tokens = await approve(browser, clientId, verifier, goesTo(made));
	const claims = claimsOf(tokens.access_token);
	return { browser, clientId, tokens, userId: claims.sub, orgId: claims.org_id, email };
}

/** Presses Allow on the consent page, then swaps the code for tokens. */
export async function approve(browser: Browser, clientId: string, verifier: string, consentPage: URL): Promise<Tokens> {
	// Somebody who approved the same app for this company before goes straight back to the app.
	const known = consentPage.href.startsWith(REDIRECT);
	const allowed = known ? Response.redirect(consentPage.href) : await browser.open(consentPage.href, { answer: "allow" });
	const code = goesTo(allowed).searchParams.get("code");
	if (!code) throw new Error(`No code: ${allowed.status} ${allowed.headers.get("Location")} ${await allowed.text()}`);
	const response = await tokenRequest({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT });
	if (!response.ok) throw new Error(`No token: ${await response.text()}`);
	return response.json();
}

/** Connects the app again, and picks a company if the person has more than one. */
export async function reconnect({ browser, clientId }: Person, scope: string, orgId?: string): Promise<Tokens> {
	const { url, verifier } = await authorizeUrl(clientId, scope);
	let next = goesTo(await browser.open(url));
	if (orgId) next = goesTo(await browser.open(next.href, { company: orgId }));
	return approve(browser, clientId, verifier, next);
}

/** Puts a company on a dedicated database, as an operator does. */
export const setDatabase = (orgId: string, tier: "shared" | "enterprise", database: string) =>
	env.AUTH_DB.prepare(`INSERT INTO "tenants" (org_id, tier, "database") VALUES (?, ?, ?)`).bind(orgId, tier, database).run();

/** Puts a person in another person's company, without an invitation. */
export async function addMember(orgId: string, userId: string, role: "admin" | "member") {
	await env.AUTH_DB.prepare(`INSERT INTO "member" (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`)
		.bind(crypto.randomUUID(), orgId, userId, role, new Date().toISOString())
		.run();
}

export const setRole = (orgId: string, userId: string, role: "admin" | "member") =>
	env.AUTH_DB.prepare(`UPDATE "member" SET role = ? WHERE organizationId = ? AND userId = ?`).bind(role, orgId, userId).run();

export const removeMember = (orgId: string, userId: string) =>
	env.AUTH_DB.prepare(`DELETE FROM "member" WHERE organizationId = ? AND userId = ?`).bind(orgId, userId).run();

export type ToolResult = {
	content: { type: string; text: string }[];
	// any: each test knows the shape of the tool it calls.
	structuredContent?: any;
	isError?: boolean;
	tools?: { name: string; description?: string; annotations?: Record<string, boolean> }[];
};

// any: resources and prompts each have their own result shape, which the test checks.
export type Reply<T = any> = { result?: T; error?: { code: number; message: string; data?: { uri?: string; reason?: string; kind?: string; limit?: string } } };

/** Sends one MCP request the way a 2026-07-28 client does, with no handshake first. */
export function mcpRequest(token: string | null, method: string, params: Record<string, unknown> = {}, abilities: Record<string, unknown> = {}): Request {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		Accept: "application/json, text/event-stream",
		"MCP-Protocol-Version": PROTOCOL_VERSION,
		"Mcp-Method": method,
	};
	if (token) headers.Authorization = `Bearer ${token}`;
	if (/^events\/(?!list)/.test(method)) headers["Mcp-Name"] = String(params.name);
	if (method === "tools/call" || method === "prompts/get") headers["Mcp-Name"] = String(params.name);
	if (method.startsWith("tasks/")) headers["Mcp-Name"] = String(params.taskId);
	if (method === "resources/read") headers["Mcp-Name"] = String(params.uri);

	return new Request(`${BASE}/mcp`, {
		method: "POST",
		headers,
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method,
			params: {
				...params,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
					"io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
					"io.modelcontextprotocol/clientCapabilities": abilities,
				},
			},
		}),
	});
}

/** What an app that supports Tasks and forms says with every request. */
export const WITH_TASKS = { extensions: { "io.modelcontextprotocol/tasks": {} }, elicitation: { form: {} } };

/** The MCP calls of one signed-in person, from an app with these abilities. */
export function as(token: string, abilities: Record<string, unknown> = {}) {
	const mcp = async <T = any>(method: string, params: Record<string, unknown> = {}): Promise<Reply<T>> =>
		(await send(mcpRequest(token, method, params, abilities))).json();
	const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
		const reply = await mcp<ToolResult>("tools/call", { name, arguments: args });
		if (!reply.result) throw new Error(`No result from ${name}: ${JSON.stringify(reply.error)}`);
		return reply.result;
	};
	/** A call that the user agrees to: in a form if the app can show one, or else with a second call and a token. */
	const sure = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
		const first = (await call(name, args)) as ToolResult & { requestState?: string; inputRequests?: any };
		if (first.inputRequests) {
			const word = /"(.+)"/.exec(first.inputRequests.confirm.params.requestedSchema.properties.confirm.title)![1];
			const back = { requestState: first.requestState, inputResponses: { confirm: { action: "accept", content: { confirm: word } } } };
			return (await mcp<ToolResult>("tools/call", { name, arguments: args, ...back })).result!;
		}
		const token = first.structuredContent?.confirmation?.confirmation_token;
		return token ? call(name, { ...args, confirmation_token: token }) : first;
	};
	return { mcp, call, sure };
}

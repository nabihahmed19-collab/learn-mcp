import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
	addMember, approve, as, authorizeUrl, BASE, Browser, claimsOf, connect, get, goesTo, mcpRequest,
	registerApp, removeMember, send, setRole, tokenRequest,
} from "./helpers.ts";

const note = { title: "Karachi Foods: price list", body: "Ali wants a price list." };

describe("a request without a good token", () => {
	it("gets a 401 that says where to sign in, and asks only for reading", async () => {
		const response = await send(mcpRequest(null, "tools/list"));
		expect(response.status).toBe(401);
		const challenge = response.headers.get("WWW-Authenticate") ?? "";
		expect(challenge).toContain(`resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`);
		expect(challenge).toContain('scope="notes:read"');
	});

	it("can find the sign-in server from there", async () => {
		const resource: any = await (await get("/.well-known/oauth-protected-resource/mcp")).json();
		expect(resource).toMatchObject({ resource: `${BASE}/mcp`, authorization_servers: [`${BASE}/api/auth`] });

		const server: any = await (await get("/.well-known/oauth-authorization-server/api/auth")).json();
		expect(server).toMatchObject({
			issuer: `${BASE}/api/auth`,
			client_id_metadata_document_supported: true,
			code_challenge_methods_supported: ["S256"],
			authorization_response_iss_parameter_supported: true,
		});
		expect(server.token_endpoint_auth_methods_supported).toContain("none");
		expect(server.grant_types_supported).not.toContain("client_credentials");
	});

	it("is refused when the token was changed, or is not ours", async () => {
		const { tokens } = await connect("Tariq");
		const [head, body, signature] = tokens.access_token.split(".") as [string, string, string];
		const claims = JSON.parse(atob(body.replace(/-/g, "+").replace(/_/g, "/")));
		const forged = btoa(JSON.stringify({ ...claims, org_id: "another-company" })).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
		for (const token of ["nonsense", `${head}.${forged}.${signature}`]) {
			expect((await send(mcpRequest(token, "tools/list"))).status).toBe(401);
		}
	});

	it("is refused when the token was made for another server", async () => {
		// Same sign-in server and same keys, but another address as the audience.
		const other = "https://other.example/mcp";
		await env.AUTH_DB.prepare(`INSERT INTO "oauthResource" (id, identifier, name) VALUES ('other', ?, 'other')`).bind(other).run();
		const person = await connect("Omar");
		await env.AUTH_DB.prepare(
			`INSERT INTO "oauthClientResource" (id, clientId, resourceId) VALUES ('link', ?, ?)`,
		).bind(person.clientId, other).run();
		const { url, verifier } = await authorizeUrl(person.clientId, "notes:read", other);
		const allowed = await person.browser.open(goesTo(await person.browser.open(url)).href, { answer: "allow" });
		const response = await tokenRequest({
			grant_type: "authorization_code", client_id: person.clientId, code: goesTo(allowed).searchParams.get("code")!,
			code_verifier: verifier, redirect_uri: "https://app.example/callback", resource: other,
		});
		const { access_token } = (await response.json()) as { access_token: string };
		expect(claimsOf(access_token).aud).toBe(other);
		expect((await send(mcpRequest(access_token, "tools/list"))).status).toBe(401);
	});
});

describe("two people", () => {
	it("each see, read, attach and delete only their own notes", async () => {
		const [ali, bina] = await Promise.all([connect("Ali"), connect("Bina")]);
		const [a, b] = [as(ali.tokens.access_token), as(bina.tokens.access_token)];
		const { id } = (await a.call("create_note", note)).structuredContent;

		const key = `org:${ali.orgId}:user:${ali.userId}:note:${id}`;
		expect((await env.NOTES.list({ prefix: `org:${ali.orgId}:` })).keys.map((one) => one.name)).toEqual([key]);

		expect((await b.call("list_notes")).structuredContent.notes).toEqual([]);
		for (const tool of ["get_note", "delete_note"]) {
			for (const guess of [id, key.slice(0, 64)]) expect((await b.call(tool, { id: guess })).isError).toBe(true);
		}
		// resources/list also carries the three widget ui:// resources from step 9, for everyone.
		const resources = (await b.mcp("resources/list")).result.resources as { uri: string }[];
		expect(resources.filter((r) => r.uri.startsWith("note://"))).toEqual([]);
		expect((await b.mcp("resources/read", { uri: `note://${id}` })).error?.message).toContain("does not exist");
		// Bina's tries changed nothing.
		expect((await a.call("get_note", { id })).structuredContent.body).toBe(note.body);
	});

	it("in the same company still have their own notes", async () => {
		const [boss, clerk] = await Promise.all([connect("Boss"), connect("Clerk")]);
		await addMember(boss.orgId, clerk.userId, "member");
		const { id } = (await as(boss.tokens.access_token).call("create_note", note)).structuredContent;

		const { url, verifier } = await authorizeUrl(clerk.clientId, "notes:read");
		const choose = goesTo(await clerk.browser.open(url));
		expect(choose.pathname).toBe("/choose-company");
		const consent = goesTo(await clerk.browser.open(choose.href, { company: boss.orgId }));
		const tokens = await approve(clerk.browser, clerk.clientId, verifier, consent);
		expect(claimsOf(tokens.access_token)).toMatchObject({ org_id: boss.orgId, sub: clerk.userId });

		const inBossCompany = as(tokens.access_token);
		expect((await inBossCompany.call("get_note", { id })).isError).toBe(true);
		expect((await inBossCompany.call("list_notes")).structuredContent.notes).toEqual([]);
	});

	it("nobody can choose a company they are not in", async () => {
		const [one, two, stranger] = await Promise.all([connect("One"), connect("Two"), connect("Stranger")]);
		await addMember(one.orgId, two.userId, "member");
		const { url } = await authorizeUrl(two.clientId, "notes:read");
		const choose = goesTo(await two.browser.open(url));
		const response = await two.browser.open(choose.href, { company: stranger.orgId });
		expect(response.status).toBe(400);
		expect(await response.text()).toContain("Choose one of your companies");
	});
});

describe("permissions", () => {
	it("reading works at once, and saving asks for more with a 403 that names both permissions", async () => {
		const { tokens } = await connect("Reader", "notes:read");
		expect(tokens.scope).toBe("notes:read");
		expect((await as(tokens.access_token).call("list_notes")).isError).toBeFalsy();

		for (const tool of ["create_note", "delete_note"]) {
			const response = await send(mcpRequest(tokens.access_token, "tools/call", { name: tool, arguments: { ...note, id: "x" } }));
			expect(response.status).toBe(403);
			const challenge = response.headers.get("WWW-Authenticate") ?? "";
			expect(challenge).toContain('error="insufficient_scope"');
			expect(challenge).toMatch(/scope="notes:read notes:write"/);
		}
	});

	it("an older app can't hide a write inside a list of messages", async () => {
		const { tokens } = await connect("Batch", "notes:read");
		const response = await send(
			new Request(`${BASE}/mcp`, {
				method: "POST",
				headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${tokens.access_token}` },
				body: JSON.stringify([
					{ jsonrpc: "2.0", id: 1, method: "tools/list" },
					{ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "create_note", arguments: note } },
				]),
			}),
		);
		expect(response.status).toBe(403);
	});

	it("after a person approves more, the same tool works", async () => {
		const person = await connect("Stepper", "notes:read");
		const { url, verifier } = await authorizeUrl(person.clientId, "notes:read notes:write");
		const consent = goesTo(await person.browser.open(url));
		expect(consent.pathname).toBe("/consent");
		const text = await (await person.browser.open(consent.href)).text();
		expect(text).toContain("Save new notes and delete your notes");
		const tokens = await approve(person.browser, person.clientId, verifier, consent);
		expect((await as(tokens.access_token).call("create_note", note)).isError).toBeFalsy();
	});
});

describe("list_company_members", () => {
	const REFUSAL =
		"Permission denied: only admins can view the company member list. Your current role is member. Ask a company admin if you need this list.";

	it("shows an admin their own company only", async () => {
		const [admin, other] = await Promise.all([connect("Admin", "notes:read members:read"), connect("Outsider")]);
		const reply = await as(admin.tokens.access_token).call("list_company_members");
		expect(reply.structuredContent.members).toEqual([{ name: "Admin", email: admin.email, role: "admin" }]);
		expect(JSON.stringify(reply)).not.toContain(other.email);
	});

	it("asks an admin for permission first, and keeps the ones they already gave", async () => {
		const { tokens } = await connect("Careful");
		const response = await send(mcpRequest(tokens.access_token, "tools/call", { name: "list_company_members", arguments: {} }));
		expect(response.status).toBe(403);
		expect(response.headers.get("WWW-Authenticate")).toMatch(/scope="notes:read notes:write members:read"/);
	});

	it("refuses Sara from the moment her role changes, with the same token", async () => {
		const sara = await connect("Sara", "notes:read members:read");
		const { call } = as(sara.tokens.access_token);
		expect((await call("list_company_members")).isError).toBeFalsy();

		await setRole(sara.orgId, sara.userId, "member");
		const reply = await call("list_company_members");
		expect(reply.isError).toBe(true);
		expect(reply.content[0]!.text).toBe(REFUSAL);
		expect(reply.structuredContent).toBeUndefined();
		expect(JSON.stringify(reply)).not.toContain(sara.email);
	});
});

it("a person who is removed is stopped at the next call, and gets no new token", async () => {
	const person = await connect("Leaver");
	await removeMember(person.orgId, person.userId);
	expect((await send(mcpRequest(person.tokens.access_token, "tools/list"))).status).toBe(403);
	const renewed = await tokenRequest({ grant_type: "refresh_token", client_id: person.clientId, refresh_token: person.tokens.refresh_token! });
	expect(renewed.status).toBe(400);
	expect(await renewed.text()).toContain("invalid_grant");
});

it("a token can be renewed, for the same person and company", async () => {
	const person = await connect("Stayer");
	const renewed = await tokenRequest({ grant_type: "refresh_token", client_id: person.clientId, refresh_token: person.tokens.refresh_token! });
	expect(renewed.status).toBe(200);
	const { access_token } = (await renewed.json()) as { access_token: string };
	expect(claimsOf(access_token)).toMatchObject({ sub: person.userId, org_id: person.orgId });
});

describe("the sign-in pages", () => {
	it("refuse a wrong password and an unknown email in the same words", async () => {
		const person = await connect("Hamza");
		const { url } = await authorizeUrl(person.clientId, "notes:read");
		const fresh = new Browser();
		const page = goesTo(await fresh.open(url)).href;
		const answers = [];
		for (const email of [person.email, "nobody@example.com"]) {
			const response = await fresh.open(page, { email, password: "not the password" });
			expect(response.status).toBe(401);
			answers.push((await response.text()).replaceAll(email.replace("@", "&#64;"), "").replaceAll(email, ""));
		}
		expect(answers[0]).toBe(answers[1]);
	});

	it("stop somebody who keeps guessing", async () => {
		const { url } = await authorizeUrl(await registerApp(), "notes:read");
		const guesser = new Browser();
		const page = goesTo(await guesser.open(url)).href;
		const statuses: number[] = [];
		for (let i = 0; i < 5; i++) statuses.push((await guesser.open(page, { email: "sana@example.com", password: `guess ${i}` })).status);
		expect(statuses.at(-1)).toBe(429);
	});

	it("refuse a form from another site, and a request that was changed", async () => {
		const person = await connect("Zara");
		const { url } = await authorizeUrl(person.clientId, "notes:read notes:write members:read");
		const consent = goesTo(await person.browser.open(url));
		expect((await person.browser.open(consent.href, { answer: "allow" }, "https://evil.example")).status).toBe(403);
		consent.searchParams.set("redirect_uri", "https://evil.example/callback");
		expect((await person.browser.open(consent.href, { answer: "allow" })).status).toBe(400);
	});

	it("show an app's name as text, never as code", async () => {
		const response = await send(
			new Request(`${BASE}/api/auth/oauth2/register`, {
				method: "POST",
				headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.9.9.9" },
				body: JSON.stringify({ client_name: "<script>alert(1)</script>", redirect_uris: ["https://app.example/callback"], token_endpoint_auth_method: "none", scope: "notes:read" }),
			}),
		);
		const { client_id } = (await response.json()) as { client_id: string };
		const person = await connect("Yusuf");
		const { url } = await authorizeUrl(client_id, "notes:read");
		const page = await person.browser.open(goesTo(await person.browser.open(url)).href);
		const text = await page.text();
		expect(text).not.toContain("<script>");
		expect(text).toContain("app.example");
		expect(page.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
	});

	it("go back to the app with an error when a person says no", async () => {
		const person = await connect("Nida", "notes:read");
		const { url } = await authorizeUrl(person.clientId, "notes:read notes:write");
		const back = goesTo(await person.browser.open(goesTo(await person.browser.open(url)).href, { answer: "deny" }));
		expect(back.origin).toBe("https://app.example");
		expect(back.searchParams.get("error")).toBe("access_denied");
	});
});

describe("an app's return address", () => {
	it("must be one that it registered", async () => {
		const { url } = await authorizeUrl(await registerApp(), "notes:read");
		const changed = url.replace(encodeURIComponent("https://app.example/callback"), encodeURIComponent("https://evil.example/callback"));
		const response = await new Browser().open(changed);
		expect(goesTo(response).host).not.toBe("evil.example");
	});
});

it("the parts of the sign-in library that we don't use can't be reached", async () => {
	for (const path of ["/api/auth/organization/list-members", "/api/auth/organization/invite-member", "/api/auth/sign-up/email", "/api/auth/oauth2/create-client", "/api/auth/token"]) {
		expect((await get(path)).status).toBe(404);
	}
});

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createAuth } from "../../src/auth/auth.ts";
import { as, BASE, claimsOf, connect, mcpRequest, send, setRole } from "../helpers.ts";

// R7 and R8 in SECURITY.md: old or foreign tokens, and tools that need more than reading.

/** Signs any claims with the server's REAL key, so only the claim itself can be what is wrong. */
const sign = async (claims: Record<string, unknown>) => (await createAuth(env).api.signJWT({ body: { payload: claims } })).token;
const tryIt = async (claims: Record<string, unknown>) => (await send(mcpRequest(await sign(claims), "tools/list"))).status;

describe("a token with a good signature", () => {
	it("works as it was made, and is refused when it is too old, from another issuer, or for another server", async () => {
		const good = claimsOf((await connect("Tariq")).tokens.access_token);
		const now = Math.floor(Date.now() / 1000);
		// The control: without it, a broken sign() would make every line below pass.
		expect(await tryIt(good)).toBe(200);

		expect(await tryIt({ ...good, iat: now - 7200, exp: now - 3600 }), "too old").toBe(401);
		expect(await tryIt({ ...good, iss: "https://other.example/api/auth" }), "another issuer").toBe(401);
		expect(await tryIt({ ...good, aud: "https://other.example/mcp" }), "another server").toBe(401);
		expect(await tryIt({ ...good, aud: BASE }), "this site, but not its /mcp address").toBe(401);
	});

	it("is refused when it names no company, or one that the person is not in", async () => {
		const good = claimsOf((await connect("Sana")).tokens.access_token);
		const stranger = await connect("Omar");
		expect(await tryIt({ ...good, org_id: undefined })).toBe(403);
		expect(await tryIt({ ...good, org_id: stranger.orgId })).toBe(403);
	});
});

describe("permissions of every tool", () => {
	it("a token for reading only can't call any tool that changes something", async () => {
		const reader = await connect("Ali", "notes:read");
		const { result } = await as(reader.tokens.access_token).mcp("tools/list");
		const writers = result.tools.filter((tool: any) => tool.annotations?.readOnlyHint !== true);
		expect(writers.length).toBeGreaterThan(15);
		// It asks the server, and not our own list, so a new tool can't be forgotten here.
		for (const { name } of writers) {
			const response = await send(mcpRequest(reader.tokens.access_token, "tools/call", { name, arguments: {} }));
			expect(response.status, name).toBe(403);
			expect(response.headers.get("WWW-Authenticate"), name).toContain("insufficient_scope");
		}
	});

	it("an admin permission is worth nothing once the person is a member, with the same token", async () => {
		const person = await connect("Sara", "notes:read notes:write sales:write members:read company:write");
		await setRole(person.orgId, person.userId, "member");
		const { call } = as(person.tokens.access_token);
		const calls: [string, Record<string, unknown>][] = [
			["invite_member", { email: "a@example.com" }],
			["change_member_role", { email: person.email, role: "admin" }],
			["remove_member", { email: person.email }],
			["update_company_settings", { currency: "PKR" }],
			["update_company_playbook", { product_terms: "30 days" }],
			["add_policy_document", { document: "returns", title: "Returns", text: "1. None." }],
			["approve_report", { run_id: crypto.randomUUID() }],
			["bulk_import_orders", { csv: "order_ref" }],
			["list_company_members", {}],
		];
		for (const [name, args] of calls) {
			const answer = await call(name, args);
			expect(answer.isError, name).toBe(true);
			expect(answer.content[0]!.text, name).toContain("Permission denied");
		}
	});
});

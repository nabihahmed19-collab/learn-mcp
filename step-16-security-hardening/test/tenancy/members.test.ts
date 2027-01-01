import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { addMember, as, Browser, claimsOf, connect, mcpRequest, type Person, reconnect, send, setRole } from "../helpers.ts";

// A company's life, from the outside: invite, join, change a role, remove. No sales database needed.
const ADMIN = "notes:read members:read company:write offline_access";
const PASSWORD = "a long test password";
const invite = async (admin: Person, email: string, role?: string) => (await as(admin.tokens.access_token).call("invite_member", { email, ...(role && { role }) })).structuredContent;

/** Signs in on the join page as this person, and types a code. */
async function joinWith(email: string, code: string, newName?: string) {
	const browser = new Browser();
	const signedIn = await browser.open(newName ? "/join?new" : "/join", { email, password: PASSWORD, ...(newName && { name: newName }) });
	expect(signedIn.status).toBe(303);
	const response = await browser.open("/join", { code });
	return { status: response.status, text: await response.text(), browser };
}

let ali: Person;
let sara: Person;
beforeAll(async () => {
	[ali, sara] = await Promise.all([connect("Ali", ADMIN), connect("Sara", ADMIN)]);
});

describe("an invitation", () => {
	it("needs the right email AND the code, and works once", async () => {
		const { code, role } = await invite(ali, sara.email.toUpperCase());
		expect(role).toBe("member");
		// The database holds only a hash of the code.
		const { results } = await env.AUTH_DB.prepare(`SELECT * FROM "invitation"`).all();
		expect(JSON.stringify(results)).not.toContain(code);

		const thief = await connect("Thief");
		const stolen = await joinWith(thief.email, code);
		const guessed = await joinWith(sara.email, "not-the-code");
		expect([stolen.status, guessed.status]).toEqual([400, 400]);

		const joined = await joinWith(sara.email, code);
		expect(joined.status).toBe(200);
		expect(joined.text).toContain("You are now a member of");
		expect((await joined.browser.open("/join", { code })).status).toBe(400);

		// She has two companies now, and picks each in turn.
		for (const orgId of [ali.orgId, sara.orgId]) {
			const tokens = await reconnect(sara, "notes:read", orgId);
			expect(claimsOf(tokens.access_token).org_id).toBe(orgId);
			const { companies } = (await as(tokens.access_token).call("list_my_companies")).structuredContent;
			expect(companies).toEqual([
				{ name: "Sara's company", role: "admin", current: orgId === sara.orgId },
				{ name: "Ali's company", role: "member", current: orgId === ali.orgId },
			]);
		}
	});

	it("lets a person with no account make one on the join page", async () => {
		const email = `new-${crypto.randomUUID().slice(0, 8)}@example.com`;
		const { code } = await invite(ali, email, "admin");
		expect((await joinWith(email, code, "Nadia")).text).toContain("You are now an admin of");
	});

	it("stops working when it is replaced, too old, or its admin has lost the right", async () => {
		const [boss, guest] = await Promise.all([connect("Boss", ADMIN), connect("Guest")]);
		const old = await invite(boss, guest.email);
		const next = await invite(boss, guest.email);
		expect((await joinWith(guest.email, old.code)).status).toBe(400);

		await env.AUTH_DB.prepare(`UPDATE "invitation" SET expiresAt = ? WHERE organizationId = ? AND status = 'pending'`).bind(new Date(Date.now() - 1000).toISOString(), boss.orgId).run();
		expect((await joinWith(guest.email, next.code)).status).toBe(400);

		const last = await invite(boss, guest.email);
		await setRole(boss.orgId, boss.userId, "member");
		expect((await joinWith(guest.email, last.code)).status).toBe(400);
	});

	it("can't be sent from a form on another site", async () => {
		expect((await new Browser().open("/join", { code: "x" }, "https://evil.example")).status).toBe(403);
	});
});

describe("removing and demoting", () => {
	it("stops a removed member at their next call, with the same token", async () => {
		const clerk = await connect("Clerk");
		await addMember(ali.orgId, clerk.userId, "member");
		const inAli = await reconnect(clerk, "notes:read", ali.orgId);
		expect((await as(inAli.access_token).call("list_notes")).isError).toBeFalsy();
		expect((await as(ali.tokens.access_token).sure("remove_member", { email: clerk.email })).structuredContent).toEqual({ email: clerk.email, removed: true });
		expect((await send(mcpRequest(inAli.access_token, "tools/list"))).status).toBe(403);
		// Their own company still works.
		expect((await as(clerk.tokens.access_token).call("list_notes")).isError).toBeFalsy();
	});

	it("keeps the last admin, until there is another one", async () => {
		const [owner, helper] = await Promise.all([connect("Owner", ADMIN), connect("Helper")]);
		await addMember(owner.orgId, helper.userId, "member");
		const { sure } = as(owner.tokens.access_token);
		for (const reply of [await sure("remove_member", { email: owner.email }), await sure("change_member_role", { email: owner.email, role: "member" })]) {
			expect(reply.isError).toBe(true);
			expect(reply.content[0]!.text).toContain("is the only admin");
		}
		expect((await sure("change_member_role", { email: helper.email, role: "admin" })).isError).toBeFalsy();
		expect((await sure("remove_member", { email: owner.email })).isError).toBeFalsy();
	});

	it("never leaves a company with no admin, even when two admins remove each other at once", async () => {
		const [one, two] = await Promise.all([connect("One", ADMIN), connect("Two", ADMIN)]);
		await addMember(one.orgId, two.userId, "admin");
		const twoInOne = await reconnect(two, ADMIN, one.orgId);
		await Promise.allSettled([
			as(one.tokens.access_token).sure("remove_member", { email: two.email }),
			as(twoInOne.access_token).sure("remove_member", { email: one.email }),
		]);
		const left = await env.AUTH_DB.prepare(`SELECT count(*) AS n FROM "member" WHERE organizationId = ? AND role = 'admin'`).bind(one.orgId).first<{ n: number }>();
		expect(left?.n).toBe(1);
	});
});

describe("an admin tool", () => {
	const CALLS: [string, Record<string, unknown>][] = [
		["invite_member", { email: "x@example.com" }],
		["change_member_role", { email: "x@example.com", role: "admin" }],
		["remove_member", { email: "x@example.com" }],
		["update_company_settings", { currency: "PKR" }],
	];

	it.each(CALLS)("%s refuses a demoted admin at the next call", async (tool, args) => {
		const person = await connect("Demoted", ADMIN);
		await setRole(person.orgId, person.userId, "member");
		const reply = await as(person.tokens.access_token).call(tool, args);
		expect(reply.isError).toBe(true);
		expect(reply.content[0]!.text).toContain("Permission denied (403)");
	});

	it("says the same about a stranger and about a person in another company", async () => {
		const other = await connect("Elsewhere");
		const { sure } = as(ali.tokens.access_token);
		const words = async (email: string) => (await sure("remove_member", { email })).content[0]!.text.replace(email, "X");
		expect(await words(other.email)).toBe(await words("nobody@example.com"));
		expect((await as(other.tokens.access_token).call("list_notes")).isError).toBeFalsy();
	});
});

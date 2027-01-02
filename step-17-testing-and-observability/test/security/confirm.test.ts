import { createRequestStateCodec, type ServerContext } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { boundTo } from "../../src/security/confirm.ts";
import { addMember, as, connect, type Person, reconnect, setRole } from "../helpers.ts";

// R1 and R2 in SECURITY.md: nothing that can't be undone happens without a fresh answer from the
// right person, for exactly this action.

const ADMIN = "notes:read notes:write members:read company:write offline_access";
const FORMS = { elicitation: { form: {} } };
const NOT_VALID = "This confirmation is not valid";

let ali: Person;
let mega: Person;
beforeAll(async () => {
	[ali, mega] = await Promise.all([connect("Ali", ADMIN), connect("Mega", ADMIN)]);
});
const isIn = async (orgId: string, userId: string) => Boolean(await env.AUTH_DB.prepare(`SELECT 1 FROM "member" WHERE organizationId = ? AND userId = ?`).bind(orgId, userId).first());
/** A new person who is a member of these companies. */
async function memberOf(...companies: string[]) {
	const person = await connect("Bilal");
	for (const orgId of companies) await addMember(orgId, person.userId, "member");
	return person;
}

describe("an app that can't show a form: two calls", () => {
	const notes = () => as(ali.tokens.access_token);
	const save = async (title: string) => (await notes().call("create_note", { title, body: "Test" })).structuredContent.id as string;
	const ask = async (id: string) => (await notes().call("delete_note", { id })).structuredContent.confirmation as { question: string; confirmation_token: string };

	it("the first call changes nothing and asks, and the second one does it, once", async () => {
		const id = await save("Price list");
		const { question, confirmation_token } = await ask(id);
		expect(question).toContain('Delete your note "Price list"');
		expect((await notes().call("get_note", { id })).isError).toBeFalsy();

		expect((await notes().call("delete_note", { id, confirmation_token })).structuredContent).toEqual({ id, title: "Price list", deleted: true });
		expect((await notes().call("get_note", { id })).isError).toBe(true);
	});

	it("a confirmation for one note can't delete another one, and a changed one is refused", async () => {
		const [five, nine] = [await save("Five"), await save("Nine")];
		const { confirmation_token } = await ask(five);
		const body = confirmation_token.slice(0, -4);
		const last = confirmation_token.slice(-4);
		for (const args of [
			{ id: nine, confirmation_token },
			{ id: five, confirmation_token: body + (last === "AAAA" ? "BBBB" : "AAAA") },
			{ id: five, confirmation_token: "yes" },
			{ id: five, confirmation_token: "" },
		]) {
			expect((await notes().call("delete_note", args)).content[0]!.text).toContain(NOT_VALID);
		}
		for (const id of [five, nine]) expect((await notes().call("get_note", { id })).isError).toBeFalsy();
	});

	it("an expired one is refused, and the same one with time left works", async () => {
		const id = await save("Old");
		const { question } = await ask(id);
		// Sealed with the server's real key, so only the time can be what is wrong.
		const seal = (ttlSeconds: number) =>
			createRequestStateCodec({ key: env.CONFIRMATION_KEY, ttlSeconds, bind: () => boundTo("token", ali, { tool: "delete_note", args: { id }, question, word: "delete" }) })
				.mint({ id: crypto.randomUUID() }, {} as ServerContext);
		expect((await notes().call("delete_note", { id, confirmation_token: await seal(-5) })).content[0]!.text).toContain(NOT_VALID);
		expect((await notes().call("delete_note", { id, confirmation_token: await seal(60) })).isError).toBeFalsy();
	});

	it("is refused from a user of another company, and from another admin of the same company", async () => {
		const other = await connect("Omar", ADMIN);
		await addMember(ali.orgId, other.userId, "admin");
		const omarInAli = await reconnect(other, ADMIN, ali.orgId);
		// The same person is in both companies, so the input is the same everywhere.
		const person = await memberOf(ali.orgId, mega.orgId);
		const { confirmation_token } = (await as(ali.tokens.access_token).call("remove_member", { email: person.email })).structuredContent.confirmation;
		for (const token of [mega.tokens.access_token, omarInAli.access_token]) {
			expect((await as(token).call("remove_member", { email: person.email, confirmation_token })).content[0]!.text).toContain(NOT_VALID);
		}
		expect([await isIn(ali.orgId, person.userId), await isIn(mega.orgId, person.userId)]).toEqual([true, true]);
		// The control: for Ali it was good all the time.
		expect((await as(ali.tokens.access_token).call("remove_member", { email: person.email, confirmation_token })).structuredContent).toMatchObject({ removed: true });
	});

	it("one yes is one action: it can't remove the same person again after they came back", async () => {
		const person = await memberOf(ali.orgId);
		const { call } = as(ali.tokens.access_token);
		const { confirmation_token } = (await call("remove_member", { email: person.email })).structuredContent.confirmation;
		expect((await call("remove_member", { email: person.email, confirmation_token })).isError).toBeFalsy();
		await addMember(ali.orgId, person.userId, "member");
		expect((await call("remove_member", { email: person.email, confirmation_token })).content[0]!.text).toContain(NOT_VALID);
		expect(await isIn(ali.orgId, person.userId)).toBe(true);
	});

	it("doesn't count when the facts have changed, or when the admin was demoted in between", async () => {
		const person = await memberOf(ali.orgId);
		const { call } = as(ali.tokens.access_token);
		const { confirmation_token } = (await call("remove_member", { email: person.email })).structuredContent.confirmation;
		await setRole(ali.orgId, person.userId, "admin"); // the question said "member"
		expect((await call("remove_member", { email: person.email, confirmation_token })).content[0]!.text).toContain(NOT_VALID);

		const boss = await connect("Boss", ADMIN);
		const clerk = await memberOf(boss.orgId);
		const asked = (await as(boss.tokens.access_token).call("remove_member", { email: clerk.email })).structuredContent.confirmation;
		await setRole(boss.orgId, boss.userId, "member");
		expect((await as(boss.tokens.access_token).call("remove_member", { email: clerk.email, confirmation_token: asked.confirmation_token })).content[0]!.text).toContain("Permission denied (403)");
		expect(await isIn(boss.orgId, clerk.userId)).toBe(true);
	});
});

describe("an app that can show a form", () => {
	/** One round: the tool call, with what the app sends back from the form. */
	const round = (email: string, back: Record<string, unknown> = {}, args: Record<string, unknown> = {}) =>
		as(ali.tokens.access_token, FORMS).mcp("tools/call", { name: "remove_member", arguments: { email, ...args }, ...back });
	const typed = (word: string, action = "accept") => ({ inputResponses: { confirm: { action, ...(action === "accept" && { content: { confirm: word } }) } } });

	it("gets the question as a form, and removes the person only when the email is typed", async () => {
		const person = await memberOf(ali.orgId);
		const { result } = await round(person.email);
		expect(result).toMatchObject({ resultType: "input_required", inputRequests: { confirm: { method: "elicitation/create", params: { message: expect.stringContaining(`Remove ${person.email}`) } } } });
		// A form must never ask for a secret.
		expect(JSON.stringify(result.inputRequests)).not.toMatch(/password|secret|card|api key/i);
		expect(await isIn(ali.orgId, person.userId)).toBe(true);

		const done = await round(person.email, { requestState: result.requestState, ...typed(person.email) });
		expect(done.result.structuredContent).toEqual({ email: person.email, removed: true });
		expect(await isIn(ali.orgId, person.userId)).toBe(false);
	});

	it("does nothing when the state is missing, the answer is missing, the word is wrong or the user says no", async () => {
		const person = await memberOf(ali.orgId);
		const state = async () => ({ requestState: (await round(person.email)).result.requestState });
		const tries: [string, Record<string, unknown>, Record<string, unknown>, string][] = [
			["no state", typed(person.email), {}, NOT_VALID],
			["no answer", await state(), {}, NOT_VALID],
			["a wrong word", { ...(await state()), ...typed("yes") }, {}, "did not type"],
			["declined", { ...(await state()), ...typed("", "decline") }, {}, "did not confirm"],
			["closed", { ...(await state()), ...typed("", "cancel") }, {}, "did not confirm"],
			// The model has the state of an open form. It must not work as the other kind of token.
			["the form's state as a token", {}, { confirmation_token: (await state()).requestState }, NOT_VALID],
		];
		for (const [how, back, args, says] of tries) {
			const { result } = await round(person.email, back, args);
			expect(result.isError, how).toBe(true);
			expect(result.content[0].text, how).toContain(says);
		}
		expect(await isIn(ali.orgId, person.userId)).toBe(true);
	});
});

describe("every destructive tool", () => {
	it("has the input for a confirmation", async () => {
		const { result } = await as(ali.tokens.access_token).mcp("tools/list");
		// clear_draft only empties a private draft of a few lines. The reason is in SECURITY.md.
		const destructive = result.tools.filter((tool: any) => tool.annotations?.destructiveHint && !["clear_draft", "update_company_settings", "update_company_playbook"].includes(tool.name));
		expect(destructive.length).toBeGreaterThan(4);
		for (const tool of destructive) expect(tool.inputSchema.properties, tool.name).toHaveProperty("confirmation_token");
	});
});

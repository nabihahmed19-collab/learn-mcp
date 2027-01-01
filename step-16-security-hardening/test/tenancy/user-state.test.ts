import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { UserState } from "../../src/durable/user-state.ts";
import { checkWriteLimit, openUserState } from "../../src/tenant/user-state.ts";

// No Neon connection needed: these tests only touch the Durable Object itself. The DB-backed
// "draft becomes a real order" path is covered by sales-tools.test.ts (skipIf !hasDatabase).

const sara = { orgId: "org-ali", userId: "sara" };
const fresh = () => openUserState({ orgId: crypto.randomUUID(), userId: crypto.randomUUID() });

describe("a draft order", () => {
	it("is built over several calls, and the same product twice adds up", async () => {
		const draft = fresh();
		await draft.addToDraft({ customer: "Ali Traders" });
		await draft.addToDraft({ product: "Rice 5kg", quantity: 10 });
		const after = await draft.addToDraft({ product: "Rice 5kg", quantity: 5 });
		expect(after).toEqual({ customer: "Ali Traders", items: [{ product: "Rice 5kg", quantity: 15 }], updatedAt: expect.any(Number) });
		expect(await draft.viewDraft()).toMatchObject({ customer: "Ali Traders" });
	});

	it("starts empty, and clear_draft empties it again without touching the customer next time", async () => {
		const draft = fresh();
		expect(await draft.viewDraft()).toEqual({ customer: null, items: [], updatedAt: 0 });
		await draft.addToDraft({ customer: "Mega2", product: "Tea", quantity: 3 });
		const cleared = await draft.clearDraft();
		expect(cleared).toEqual({ customer: null, items: [], updatedAt: expect.any(Number) });
		expect(await draft.viewDraft()).toMatchObject({ customer: null, items: [] });
	});

	it("belongs to one person in one company: two people never share one", async () => {
		const a = openUserState(sara);
		const b = openUserState({ orgId: "org-mega", userId: "sara" }); // same userId, other company
		const c = openUserState({ orgId: "org-ali", userId: "worker" }); // same company, other person
		await a.addToDraft({ customer: "Ali Traders", product: "Rice", quantity: 1 });
		expect(await b.viewDraft()).toEqual({ customer: null, items: [], updatedAt: 0 });
		expect(await c.viewDraft()).toEqual({ customer: null, items: [], updatedAt: 0 });
	});

	it("an alarm clears a draft left untouched for 24 hours, but not a fresher one", async () => {
		const draft = fresh();
		await draft.addToDraft({ customer: "Stale Co", product: "Rice", quantity: 1 });
		// Back-date the draft directly in storage, as if a day had passed since the last write.
		await runInDurableObject(draft, (_instance: UserState, state: DurableObjectState) => {
			const dayOld = Date.now() - 25 * 60 * 60 * 1000;
			state.storage.sql.exec("UPDATE kv SET value = ? WHERE key = 'draft'", JSON.stringify({ customer: "Stale Co", items: [{ product: "Rice", quantity: 1 }], updatedAt: dayOld }));
		});
		expect(await runDurableObjectAlarm(draft)).toBe(true);
		expect(await draft.viewDraft()).toEqual({ customer: null, items: [], updatedAt: expect.any(Number) });

		const fresher = fresh();
		await fresher.addToDraft({ customer: "Fresh Co", product: "Tea", quantity: 1 });
		expect(await runDurableObjectAlarm(fresher)).toBe(true); // the alarm set by addToDraft above
		expect(await fresher.viewDraft()).toMatchObject({ customer: "Fresh Co" }); // too soon to clear
	});
});

describe("the write-rate limit", () => {
	it("allows 20 write-tool calls a minute, and refuses the 21st with a wait time", async () => {
		const userState = fresh();
		for (let i = 1; i <= 20; i++) expect(await checkWriteLimit(userState), `call ${i}`).toBeUndefined();
		const refused = await checkWriteLimit(userState);
		expect(refused?.isError).toBe(true);
		expect(refused?.content[0]?.text).toMatch(/wait \d+ second/i);
	});

	it("is checked one request at a time, so truly simultaneous calls can't both slip past it", async () => {
		const userState = fresh();
		const results = await Promise.all(Array.from({ length: 30 }, () => userState.recordWrite()));
		expect(results.filter((r) => r.ok)).toHaveLength(20);
		expect(results.filter((r) => !r.ok)).toHaveLength(10);
	});
});

import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyEvents } from "../src/durable/company-events.ts";
import { openCompanyEvents } from "../src/events/company.ts";
import type { EventName, StoredEvent } from "../src/events/definitions.ts";
import { isPublicAddress, isSecret, refuseUrl } from "../src/events/webhook.ts";
import { addMember, as, connect, mcpRequest, type Person, reconnect, removeMember, send, setRole } from "./helpers.ts";
import { openReceiver, runDue, SECRET, waiting } from "./receiver.ts";

// Everything after the outbox. No Neon is needed: each test hands events to the company's object
// itself, as the queue does. test/tenancy/events.test.ts covers the way from an order to here.

const URL_A = "https://hooks.ali.example.com/mcp/1";
const MINUTE = 60_000;

let receiver: ReturnType<typeof openReceiver>;
beforeEach(() => void (receiver = openReceiver()));
afterEach(() => void vi.restoreAllMocks());

const order = (position: number, causedBy = "somebody", total = "100.00"): StoredEvent => ({
	position, eventId: crypto.randomUUID(), name: "order.created", causedBy, timestamp: new Date().toISOString(),
	data: { order_no: `SO-${1000 + position}`, total, customer_name: "Shared Shop" },
});
const imported = (position: number): StoredEvent => ({ ...order(position), name: "orders.imported", data: { import_id: "x", orders: 200 } });
const reached = (position: number): StoredEvent => ({ ...order(position), name: "sales.threshold_reached", data: { month: "2027-01", total: "1050.00", threshold: "1000.00" } });

const listOf = (person: Person) => openCompanyEvents(person);
const subscribe = (person: Person, more: Record<string, unknown> = {}, url = URL_A, name: EventName = "order.created") =>
	as(person.tokens.access_token).mcp("events/subscribe", { name, arguments: {}, delivery: { mode: "webhook", url, secret: SECRET }, cursor: null, ...more });
const poll = (person: Person, cursor: string | null, more: Record<string, unknown> = {}) =>
	as(person.tokens.access_token).mcp("events/poll", { name: "order.created", arguments: {}, cursor, ...more });

/** Ali is the admin, and Sara a member of the same company. */
async function company() {
	const [ali, guest] = await Promise.all([connect("Ali"), connect("Sara")]);
	await addMember(ali.orgId, guest.userId, "member");
	const sara: Person = { ...guest, orgId: ali.orgId, tokens: await reconnect(guest, "notes:read offline_access", ali.orgId) };
	return { ali, sara };
}

describe("finding the events", () => {
	it("the server says that it has events, in the standard's place and in ChatGPT's", async () => {
		const ali = await connect("Ali");
		const { result } = await as(ali.tokens.access_token).mcp("server/discover");
		expect(result.capabilities.extensions["io.modelcontextprotocol/events"]).toEqual({});
		expect(result.capabilities.events).toEqual({});
	});

	it("an app on the older protocol sees them too, in the answer to initialize", async () => {
		const ali = await connect("Ali");
		const response = await send(new Request("https://example.com/mcp", {
			method: "POST",
			headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${ali.tokens.access_token}` },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "old", version: "1" } } }),
		}));
		expect(await response.text()).toMatch(/"events":\{\}/);
	});

	it("a member isn't offered the event that only admins may hear", async () => {
		const { ali, sara } = await company();
		const names = async (person: Person) => (await as(person.tokens.access_token).mcp("events/list")).result.events.map((one: { name: string }) => one.name);
		expect(await names(ali)).toEqual(["order.created", "sales.threshold_reached", "orders.imported"]);
		expect(await names(sara)).toEqual(["order.created", "sales.threshold_reached"]);
		expect((await subscribe(sara, {}, URL_A, "orders.imported")).error?.code).toBe(-32_024);
		expect((await poll(sara, null, { name: "orders.imported" })).error?.code).toBe(-32_024);
	});

	it("each event names its fields, and lets no other field in", async () => {
		const ali = await connect("Ali");
		const { result } = await as(ali.tokens.access_token).mcp("events/list");
		expect(result.events[0]).toMatchObject({
			name: "order.created", delivery: ["webhook", "poll"],
			inputSchema: { type: "object", additionalProperties: false, properties: { only_mine: { type: "boolean" } } },
			payloadSchema: { type: "object", additionalProperties: false, required: ["order_no", "total", "customer_name"] },
		});
	});

	it("refuses an unknown event, an unknown choice, and a header that says something else", async () => {
		const ali = await connect("Ali");
		expect((await poll(ali, null, { name: "order.deleted" })).error).toMatchObject({ code: -32_023, data: { kind: "event" } });
		expect((await poll(ali, null, { arguments: { org_id: "mega" } })).error?.code).toBe(-32_602);
		const request = mcpRequest(ali.tokens.access_token, "events/poll", { name: "order.created", cursor: null });
		request.headers.set("Mcp-Name", "orders.imported");
		expect(((await (await send(request)).json()) as { error: { code: number } }).error.code).toBe(-32_020);
	});
});

describe("asking for events (poll, and the fallback tool)", () => {
	it("starts from now, then gives each event once", async () => {
		const ali = await connect("Ali");
		await listOf(ali).accept([order(1)]);
		const start = (await poll(ali, null)).result;
		expect(start).toMatchObject({ events: [], hasMore: false, truncated: false });
		await listOf(ali).accept([order(2), reached(3), order(4)]);
		const next = (await poll(ali, start.cursor, { maxEvents: 1 })).result;
		expect(next).toMatchObject({ events: [{ name: "order.created", data: { order_no: "SO-1002" } }], hasMore: true });
		const last = (await poll(ali, next.cursor)).result;
		expect(last.events.map((one: any) => one.data.order_no)).toEqual(["SO-1004"]);
		expect((await poll(ali, last.cursor)).result.events).toEqual([]);
		expect(JSON.stringify(next)).not.toContain("causedBy");
	});

	it("only_mine gives a person their own orders", async () => {
		const { ali, sara } = await company();
		await listOf(ali).accept([order(1, ali.userId), order(2, sara.userId)]);
		const { events } = (await poll(sara, "0", { arguments: { only_mine: true } })).result;
		expect(events.map((one: any) => one.data.order_no)).toEqual(["SO-1002"]);
	});

	it("says honestly when a gap is older than 7 days", async () => {
		const ali = await connect("Ali");
		await listOf(ali).accept([{ ...order(1), timestamp: new Date(Date.now() - 8 * 24 * 60 * MINUTE).toISOString() }, order(2)]);
		expect((await poll(ali, "0")).result).toMatchObject({ truncated: true, events: [{ data: { order_no: "SO-1002" } }] });
		expect((await poll(ali, "1")).result.truncated).toBe(false);
		expect((await poll(ali, "999")).result).toMatchObject({ truncated: true, events: [], cursor: "2" });
	});

	it("list_recent_events shows the same events, by role, and what to do next", async () => {
		const { ali, sara } = await company();
		await listOf(ali).accept([order(1), reached(2), imported(3)]);
		const all = (await as(ali.tokens.access_token).call("list_recent_events")).structuredContent;
		expect(all.events.map((one: any) => one.name)).toEqual(["orders.imported", "sales.threshold_reached", "order.created"]);
		expect(all.next_steps.find((one: any) => one.event === "sales.threshold_reached").next_step).toContain("start_sales_report");
		const hers = (await as(sara.tokens.access_token).call("list_recent_events")).structuredContent;
		expect(hers.events.map((one: any) => one.name)).toEqual(["sales.threshold_reached", "order.created"]);
		const none = (await as(ali.tokens.access_token).call("list_recent_events", { after: all.cursor })).structuredContent;
		expect(none).toMatchObject({ events: [], missed: false });
	});
});

describe("sending events (webhook)", () => {
	it("asks the address first, then sends a signed event", async () => {
		const ali = await connect("Ali");
		const { result } = await subscribe(ali);
		expect(result).toMatchObject({ id: expect.stringMatching(/^sub_[0-9a-f]{32}$/), truncated: false });
		expect(receiver.state.verifications).toBe(1);
		const event = order(1);
		await listOf(ali).accept([event]);
		await vi.waitFor(() => expect(receiver.events()).toHaveLength(1));
		expect(receiver.events()[0]).toMatchObject({ url: URL_A, signed: true, subscription: result.id, body: { eventId: event.eventId, name: "order.created", data: event.data, cursor: "1" } });
		expect(receiver.events()[0]!.id).not.toContain(event.eventId);
		await vi.waitFor(async () => expect(await waiting(ali.orgId)).toEqual([]));
	});

	it("a duplicate from the queue is ignored", async () => {
		const ali = await connect("Ali");
		await subscribe(ali);
		const event = order(1);
		expect(await listOf(ali).accept([event])).toBe(1);
		expect(await listOf(ali).accept([event])).toBe(0);
		await vi.waitFor(() => expect(receiver.events()).toHaveLength(1));
		expect(await listOf(ali).accept([event, event])).toBe(0);
		await runDue(ali.orgId);
		expect(receiver.events()).toHaveLength(1);
		expect((await poll(ali, "0")).result.events).toHaveLength(1);
	});

	it("a duplicate of an event that was already cleared out after 7 days is ignored too", async () => {
		const ali = await connect("Ali");
		await subscribe(ali);
		const old = { ...order(1), timestamp: new Date(Date.now() - 8 * 24 * 60 * MINUTE).toISOString() };
		await listOf(ali).accept([old]);
		await vi.waitFor(async () => { expect(receiver.events()).toHaveLength(1); expect(await waiting(ali.orgId)).toEqual([]); });
		await runDue(ali.orgId);
		expect(await listOf(ali).accept([old])).toBe(0);
		await runDue(ali.orgId);
		expect(receiver.events()).toHaveLength(1);
	});

	it("subscribing again renews the same subscription, and asks the address only once", async () => {
		const ali = await connect("Ali");
		const first = (await subscribe(ali, { ttlMs: 10 * MINUTE })).result;
		const again = (await subscribe(ali, { arguments: { only_mine: false }, ttlMs: null })).result;
		expect(again.id).toBe(first.id);
		expect(Date.parse(again.refreshBefore)).toBeGreaterThan(Date.parse(first.refreshBefore));
		expect(Date.parse(again.refreshBefore)).toBeLessThanOrEqual(Date.now() + 24 * 60 * MINUTE);
		expect(receiver.state.verifications).toBe(1);
		await listOf(ali).accept([order(1)]);
		await vi.waitFor(() => expect(receiver.events()).toHaveLength(1));
	});

	it("a new secret works at once, and the old one for a short time", async () => {
		const ali = await connect("Ali");
		await subscribe(ali);
		const fresh = `whsec_${btoa("n".repeat(32))}`;
		await subscribe(ali, { delivery: { mode: "webhook", url: URL_A, secret: fresh } });
		await listOf(ali).accept([order(1)]);
		await vi.waitFor(() => expect(receiver.events()[0]?.signed).toBe(true)); // the receiver still checks with the old one
		receiver.state.secret = fresh;
		await listOf(ali).accept([order(2)]);
		await vi.waitFor(() => expect(receiver.events()[1]?.signed).toBe(true));
	});

	it("tries again with growing gaps for a day, with the same message ID, and then gives up", async () => {
		const ali = await connect("Ali");
		const { id } = (await subscribe(ali)).result;
		receiver.state.answer = () => new Response("secret details", { status: 503 });
		await listOf(ali).accept([order(1)]);
		await vi.waitFor(async () => expect((await waiting(ali.orgId))[0]?.attempts).toBe(1));
		const gaps: number[] = [];
		for (;;) {
			const [one] = await waiting(ali.orgId);
			if (!one) break;
			gaps.push(Math.round((one.next_at - one.first_at) / MINUTE));
			await runDue(ali.orgId, one.next_at - Date.now());
		}
		expect(gaps).toEqual([1, 6, 36, 96, 276, 636, 1440]);
		expect(receiver.events()).toHaveLength(8);
		expect(new Set(receiver.events().map((one) => one.id)).size).toBe(1);
		// The app can see that something was wrong, in our fixed words, and can still catch up.
		const status = (await subscribe(ali)).result;
		expect(status).toMatchObject({ id, deliveryStatus: { active: false, lastError: "http_5xx" } });
		expect(JSON.stringify(status)).not.toContain("secret details");
		expect((await poll(ali, "0")).result.events).toHaveLength(1);
	});

	it("410 means no more tries for that event, and the next one is still sent", async () => {
		const ali = await connect("Ali");
		await subscribe(ali);
		receiver.state.answer = () => new Response(null, { status: 410 });
		await listOf(ali).accept([order(1)]);
		await vi.waitFor(async () => { expect(receiver.events()).toHaveLength(1); expect(await waiting(ali.orgId)).toEqual([]); });
		receiver.state.answer = () => new Response(null, { status: 200 });
		await listOf(ali).accept([order(2)]);
		await vi.waitFor(() => expect(receiver.events()).toHaveLength(2));
	});

	it("the cursor in a message never passes an event that still waits", async () => {
		const ali = await connect("Ali");
		await subscribe(ali);
		receiver.state.answer = () => new Response(null, { status: 500 });
		await listOf(ali).accept([order(1)]);
		await vi.waitFor(async () => expect((await waiting(ali.orgId))[0]?.attempts).toBe(1));
		receiver.state.answer = () => new Response(null, { status: 200 });
		await listOf(ali).accept([order(2)]);
		await vi.waitFor(() => expect(receiver.events()).toHaveLength(2));
		expect(receiver.events()[1]!.body).toMatchObject({ data: { order_no: "SO-1002" }, cursor: "0" });
	});

	it("catches up from a cursor, and stops when asked", async () => {
		const ali = await connect("Ali");
		await listOf(ali).accept([order(1), order(2)]);
		await subscribe(ali, { cursor: "1" });
		await vi.waitFor(() => expect(receiver.events().map((one) => one.body.data.order_no)).toEqual(["SO-1002"]));
		const stop = () => as(ali.tokens.access_token).mcp("events/unsubscribe", { name: "order.created", arguments: {}, delivery: { url: URL_A } });
		expect((await stop()).error).toBeUndefined();
		expect((await stop()).error).toMatchObject({ code: -32_023, data: { kind: "subscription" } });
		await listOf(ali).accept([order(3)]);
		await runDue(ali.orgId);
		expect(receiver.events()).toHaveLength(1);
	});

	it("an expired subscription gets nothing", async () => {
		const ali = await connect("Ali");
		await subscribe(ali);
		await runInDurableObject(listOf(ali), (_: CompanyEvents, state) => void state.storage.sql.exec("UPDATE subscriptions SET expires_at = 1"));
		await listOf(ali).accept([order(1)]);
		await runDue(ali.orgId);
		expect(receiver.events()).toEqual([]);
	});

	it("one person may hold 20 subscriptions", async () => {
		const ali = await connect("Ali");
		const ask = (n: number) => listOf(ali).subscribe({ name: "order.created", filter: {}, userId: ali.userId, url: `https://hooks.ali.example.com/${n}`, secret: SECRET, cursor: null, chatgpt: false });
		for (let n = 0; n < 20; n++) expect((await ask(n)).ok).toBe(true);
		expect(await ask(20)).toEqual({ ok: false, limit: 20 });
		expect((await ask(3)).ok).toBe(true); // renewing is always possible
	});
});

describe("who may hear it, asked again before every send", () => {
	it("a removed person gets nothing more, and their app is told only that it ended", async () => {
		const { ali, sara } = await company();
		await subscribe(sara);
		await listOf(ali).accept([order(1)]);
		await vi.waitFor(() => expect(receiver.events()).toHaveLength(1));
		await removeMember(ali.orgId, sara.userId); // straight in the database, so only the check before sending can notice
		await listOf(ali).accept([order(2)]);
		await vi.waitFor(() => expect(receiver.inbox).toHaveLength(2));
		expect(receiver.inbox[1]!.body).toEqual({ type: "terminated", error: { code: -32_024, message: "Forbidden", data: { reason: "Access revoked" } } });
		// Coming back later doesn't bring the old subscription back.
		await addMember(ali.orgId, sara.userId, "member");
		await listOf(ali).accept([order(3)]);
		await runDue(ali.orgId);
		expect(receiver.events()).toHaveLength(1);
	});

	it("removed while a message waits for its next try: that message is not sent", async () => {
		const { ali, sara } = await company();
		await subscribe(sara);
		receiver.state.answer = () => new Response(null, { status: 500 });
		await listOf(ali).accept([order(1)]);
		await vi.waitFor(async () => expect((await waiting(ali.orgId))[0]?.attempts).toBe(1));
		await removeMember(ali.orgId, sara.userId);
		await runDue(ali.orgId, 2 * MINUTE);
		expect(receiver.events()).toHaveLength(1);
		expect(await waiting(ali.orgId)).toEqual([]);
	});

	it("a demoted admin stops hearing about imports, and keeps the orders", async () => {
		const ali = await connect("Ali");
		await subscribe(ali);
		await subscribe(ali, {}, URL_A, "orders.imported");
		await setRole(ali.orgId, ali.userId, "member");
		await listOf(ali).accept([imported(1), order(2)]);
		await vi.waitFor(() => expect(receiver.inbox).toHaveLength(2));
		expect(receiver.events().map((one) => one.body.name)).toEqual(["order.created"]);
	});

	it("remove_member ends their subscriptions at once", async () => {
		const ali = await connect("Ali", "notes:read company:write offline_access");
		const guest = await connect("Sara");
		await addMember(ali.orgId, guest.userId, "member");
		await listOf(ali).subscribe({ name: "order.created", filter: {}, userId: guest.userId, url: URL_A, secret: SECRET, cursor: null, chatgpt: false });
		const count = () => runInDurableObject(listOf(ali), (_: CompanyEvents, state) => state.storage.sql.exec("SELECT * FROM subscriptions").toArray().length);
		expect(await count()).toBe(1);
		expect((await as(ali.tokens.access_token).call("remove_member", { email: guest.email })).structuredContent).toEqual({ email: guest.email, removed: true });
		expect(await count()).toBe(0);
	});
});

describe("two companies", () => {
	it("never share an event, a cursor or a subscription, even with the same address", async () => {
		const [ali, mega] = await Promise.all([connect("Ali"), connect("Mega")]);
		const [a, b] = [(await subscribe(ali)).result, (await subscribe(mega)).result];
		expect(a.id).not.toBe(b.id);
		await listOf(ali).accept([order(1)]);
		await vi.waitFor(() => expect(receiver.events()).toHaveLength(1));
		await runDue(mega.orgId);
		expect(receiver.events().map((one) => one.subscription)).toEqual([a.id]);
		expect((await poll(mega, "0")).result.events).toEqual([]);
		expect((await as(mega.tokens.access_token).call("list_recent_events")).structuredContent.events).toEqual([]);
		// Mega stops "the same" subscription. Only its own ends.
		await as(mega.tokens.access_token).mcp("events/unsubscribe", { name: "order.created", arguments: {}, delivery: { url: URL_A } });
		await listOf(ali).accept([order(2)]);
		await vi.waitFor(() => expect(receiver.events()).toHaveLength(2));
	});

	it("one person in both hears only from the company that they subscribed in", async () => {
		const [ali, mega] = await Promise.all([connect("Ali"), connect("Mega")]);
		await addMember(mega.orgId, ali.userId, "admin");
		await subscribe(ali);
		await listOf(mega).accept([order(1)]);
		await runDue(mega.orgId);
		expect(receiver.inbox).toEqual([]);
	});
});

describe("the address of an app is not trusted", () => {
	it.each([
		["http://hooks.example.com/x", /https/],
		["https://localhost/x", /public/],
		["https://127.0.0.1/x", /host name/],
		["https://0x7f.1/x", /host name/],
		["https://[::1]/x", /host name/],
		["https://printer.local/x", /public/],
		["https://db.internal/x", /public/],
		["https://user:pass@hooks.example.com/x", /user name/],
		["https://hooks.example.com:8443/x", /port/],
		["not an address", /https/],
	])("%s is refused before any request", async (url, reason) => {
		expect(refuseUrl(url)).toMatch(reason);
	});

	it("through the real method: a bad address or secret is an invalid request, and nothing is called", async () => {
		const ali = await connect("Ali");
		expect((await subscribe(ali, {}, "https://10.0.0.8/x")).error?.code).toBe(-32_602);
		for (const secret of ["whsec_short", "k".repeat(40), `whsec_${btoa("k".repeat(65))}`]) {
			expect(isSecret(secret)).toBe(false);
			expect((await subscribe(ali, { delivery: { mode: "webhook", url: URL_A, secret } })).error?.code).toBe(-32_602);
		}
		expect(receiver.state.verifications).toBe(0);
	});

	it.each(["10.1.2.3", "127.0.0.1", "169.254.169.254", "172.20.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "2002:a00:1::", "2001:db8::1"])("%s is not public", (ip) => {
		expect(isPublicAddress(ip)).toBe(false);
	});
	it.each(["104.18.0.1", "8.8.8.8", "172.32.0.1", "2606:4700::1111"])("%s is public", (ip) => expect(isPublicAddress(ip)).toBe(true));

	it("a public name that leads to a private address is refused, when subscribing and later too", async () => {
		const ali = await connect("Ali");
		receiver.state.address = "192.168.0.10";
		expect((await subscribe(ali)).error).toMatchObject({ code: -32_027, data: { reason: "connection_refused" } });
		receiver.state.address = "104.18.0.1";
		await subscribe(ali);
		receiver.state.address = "169.254.169.254"; // the name moved after we checked it
		await listOf(ali).accept([order(1)]);
		await vi.waitFor(async () => expect((await waiting(ali.orgId))[0]?.attempts).toBe(1));
		expect(receiver.events()).toEqual([]);
	});

	it("an address that doesn't repeat our word, or redirects, gets no events", async () => {
		const ali = await connect("Ali");
		receiver.state.challenge = () => Response.json({ challenge: "something else" });
		expect((await subscribe(ali)).error?.data?.reason).toBe("challenge_failed");
		receiver.state.challenge = () => new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/" } });
		expect((await subscribe(ali)).error?.data?.reason).toBe("http_4xx");
		await listOf(ali).accept([order(1)]);
		await runDue(ali.orgId);
		expect(receiver.events()).toEqual([]);
	});
});

describe("when something is lost on the way", () => {
	it("the company's object reminds the queue a minute after an order was expected", async () => {
		const ali = await connect("Ali");
		await listOf(ali).expectEvents();
		const sent = await runInDurableObject(listOf(ali), async (object: CompanyEvents, state) => {
			const spy = vi.spyOn((object as unknown as { env: Env }).env.EVENTS, "send").mockResolvedValue(undefined as never);
			state.storage.sql.exec("UPDATE kv SET value = value - 61000");
			await object.alarm();
			await object.alarm();
			return spy.mock.calls.map(([message]) => message);
		});
		expect(sent).toEqual([{ envelope: { orgId: ali.orgId, userId: "service-events", requestId: expect.any(String) } }]);
		expect(env.EVENTS).toBeDefined();
	});
});

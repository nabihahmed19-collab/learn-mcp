import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openCompanyEvents } from "../../src/events/company.ts";
import { withEvents } from "../../src/events/publisher.ts";
import { toMessages } from "../../src/imports/message.ts";
import { startImport } from "../../src/imports/queries.ts";
import worker from "../../src/index.ts";
import { createOrder } from "../../src/sales/queries.ts";
import { savePlaybook } from "../../src/skills/playbook.ts";
import { findCompany } from "../../src/tenant/context.ts";
import { forTenant, openSales } from "../../src/tenant/database.ts";
import { as, connect, type Person, setDatabase } from "../helpers.ts";
import { openReceiver, runDue, SECRET } from "../receiver.ts";
import { ENTERPRISE_OWNER_URL, hasDatabase, OWNER_URL, removeCompanies, seedCompany, withClient } from "./sales-db.ts";

// From a real order in Neon to the message that an app receives.
const MARK = "Events test city";
const QUEUE = "learn-mcp-step-15-events";
const SCOPES = "notes:read sales:write company:write offline_access";
const BOTH = [OWNER_URL, ENTERPRISE_OWNER_URL];
const MONTH = new Date().toISOString().slice(0, 7);

describe.skipIf(!hasDatabase)("events from real orders", () => {
	let receiver: ReturnType<typeof openReceiver>;
	beforeEach(() => void (receiver = openReceiver()));
	afterEach(() => void vi.restoreAllMocks());

	beforeAll(() => Promise.all(BOTH.map((url) => withClient(url, (owner) => removeCompanies(owner, MARK)))));
	afterAll(() => Promise.all(BOTH.map((url) => withClient(url, (owner) => removeCompanies(owner, MARK)))));

	/** A new company with Rice at 10 and a monthly target. Its first outbox row comes from the seed. */
	async function company(name: string, target: number | null, url = OWNER_URL): Promise<Person> {
		const person = await connect(name, SCOPES);
		if (url === ENTERPRISE_OWNER_URL) await setDatabase(person.orgId, "enterprise", "HYPERDRIVE_ENTERPRISE");
		await withClient(url, (owner) => seedCompany(owner, person.orgId, MARK, 10));
		await setTarget(person, target);
		return person;
	}
	const salesOf = async (person: Person) => openSales(env, { ...(await findCompany(env.AUTH_DB, person.orgId))!, userId: person.userId });
	const setTarget = async (person: Person, monthly_sales_target: number | null) => {
		const sales = await salesOf(person);
		await forTenant(sales, (client) => savePlaybook(client, sales.orgId, sales.userId, { monthly_sales_target }));
	};
	const buy = (person: Person, quantity: number) => as(person.tokens.access_token).call("create_order", { customer: "Shared Shop", items: [{ product: "Rice", quantity }] });
	const subscribe = (person: Person, name: string, url: string) =>
		as(person.tokens.access_token).mcp("events/subscribe", { name, arguments: {}, delivery: { mode: "webhook", url, secret: SECRET }, cursor: null });

	/** What is in the outbox, without the row of the seed. */
	const outbox = (person: Person, url = OWNER_URL) =>
		withClient(url, async (owner) => (await owner.query<{ name: string; data: any; published: boolean }>(
			"SELECT name, data, published_at IS NOT NULL AS published FROM staging.company_events WHERE org_id = $1 AND position > 1 ORDER BY position", [person.orgId])).rows);
	const names = async (person: Person) => (await outbox(person)).map((one) => one.name);

	async function deliver(body: unknown, use: Env = env, queue = QUEUE) {
		const batch = createMessageBatch(queue, [{ id: "1", timestamp: new Date(), attempts: 1, body }]);
		await worker.queue(batch as MessageBatch, use);
		return getQueueResult(batch, createExecutionContext());
	}
	const note = (person: Person) => ({ envelope: { orgId: person.orgId, userId: person.userId, requestId: "test" } });
	const listed = async (person: Person) => (await as(person.tokens.access_token).call("list_recent_events")).structuredContent.events as { name: string; data: any }[];

	it("an order becomes one event with three facts, for an app in the same company only", async () => {
		const [ali, mega] = await Promise.all([company("Ali", null), company("Mega", null, ENTERPRISE_OWNER_URL)]);
		await subscribe(ali, "order.created", "https://hooks.ali.example.com/");
		await subscribe(mega, "order.created", "https://hooks.mega.example.com/");
		const orders = [await buy(ali, 3), await buy(mega, 4)];
		await Promise.all([deliver(note(ali)), deliver(note(mega))]);
		await Promise.all([deliver(note(ali)), deliver(note(ali))]); // the queue may repeat itself
		const at = (host: string) => receiver.events().filter((one) => one.url.includes(host)).map((one) => one.body.data);
		// The first event of each company is the one from its seed, which was waiting too.
		await vi.waitFor(() => expect(receiver.events()).toHaveLength(4), { timeout: 10_000 });
		await Promise.all([runDue(ali.orgId), runDue(mega.orgId)]);
		expect(at("ali").filter((data) => data.total !== "10.00")).toEqual([{ order_no: orders[0]!.structuredContent.order_no, total: "30.00", customer_name: "Shared Shop" }]);
		expect(at("mega").filter((data) => data.total !== "10.00")).toEqual([{ order_no: orders[1]!.structuredContent.order_no, total: "40.00", customer_name: "Shared Shop" }]);
		expect(receiver.events()).toHaveLength(4);
		expect((await outbox(ali)).every((one) => one.published)).toBe(true);
		expect((await listed(ali)).some((one) => one.data.total === "40.00")).toBe(false);
	});

	it("submit_draft sends one too", async () => {
		const ali = await company("Ali", null);
		const { call } = as(ali.tokens.access_token);
		await call("add_to_draft", { customer: "Shared Shop", product: "Rice", quantity: 2 });
		await call("submit_draft");
		expect(await names(ali)).toEqual(["order.created"]);
	});

	it("an order that is rolled back leaves no event, and a refused one neither", async () => {
		const ali = await company("Ali", 10);
		const sales = await salesOf(ali);
		await expect(forTenant(sales, async (client) => {
			await createOrder(client, sales.orgId, sales.userId, { customer: "Shared Shop", items: [{ product: "Rice", quantity: 5 }] });
			throw new Error("The last step failed.");
		})).rejects.toThrow();
		expect((await as(ali.tokens.access_token).call("create_order", { customer: "Nobody", items: [{ product: "Rice", quantity: 1 }] })).isError).toBe(true);
		expect(await outbox(ali)).toEqual([]);
		// The target did not "ring" in that lost transaction, so it still rings now.
		await buy(ali, 1);
		expect(await names(ali)).toEqual(["order.created", "sales.threshold_reached"]);
	});

	it("the target rings once, and again only after an admin raises it and sales reach the new one", async () => {
		const ali = await company("Ali", 1000);
		await buy(ali, 99); // 990
		expect(await names(ali)).toEqual(["order.created"]);
		await buy(ali, 6); // 1050
		expect((await outbox(ali)).at(-1)).toMatchObject({ name: "sales.threshold_reached", data: { month: MONTH, total: "1050.00", threshold: "1000.00" } });
		await buy(ali, 15); // 1200: quiet
		await setTarget(ali, 800); // lower: quiet
		await buy(ali, 1); // 1210
		await setTarget(ali, 1300);
		await buy(ali, 1); // 1220: not there yet
		expect((await names(ali)).filter((name) => name === "sales.threshold_reached")).toHaveLength(1);
		await buy(ali, 10); // 1320
		expect((await outbox(ali)).at(-1)).toMatchObject({ name: "sales.threshold_reached", data: { total: "1320.00", threshold: "1300.00" } });
		// A new month starts again with the same target.
		await withClient(OWNER_URL, (owner) => owner.query("UPDATE staging.company_event_state SET rung_month = '2020-01' WHERE org_id = $1", [ali.orgId]));
		await buy(ali, 1);
		expect((await names(ali)).filter((name) => name === "sales.threshold_reached")).toHaveLength(3);
	});

	it("two orders at the same moment that both pass the target ring once", async () => {
		const ali = await company("Ali", 100);
		await Promise.all([buy(ali, 20), buy(ali, 20), buy(ali, 20)]);
		expect((await names(ali)).sort()).toEqual(["order.created", "order.created", "order.created", "sales.threshold_reached"]);
	});

	it("an import of past orders sends one summary and no order event", async () => {
		const ali = await company("Ali", null);
		const sales = await salesOf(ali);
		const importId = crypto.randomUUID();
		const rows = Array.from({ length: 60 }, (_, i) => ({ row: i + 2, cells: [`OLD-${i}`, "2025-03-01", "Shared Shop", i === 0 ? "Rcie" : "Rice", "1", "9.50"] }));
		await forTenant(sales, (client) => startImport(client, sales, importId, rows.length));
		for (const message of toMessages(note(ali).envelope, importId, rows)) await deliver(message, env, "learn-mcp-step-15-order-imports");
		expect(await outbox(ali)).toMatchObject([{ name: "orders.imported", data: { import_id: importId, orders: 59 } }]);
	});

	it("an order is saved even when the queue is down, and its event goes out with the next message", async () => {
		const ali = await company("Ali", null);
		const sales = await salesOf(ali);
		const broken = { send: () => Promise.reject(new Error("down")) } as unknown as Env["EVENTS"];
		const order = await withEvents(broken, sales, () => forTenant(sales, (client) => createOrder(client, sales.orgId, sales.userId, { customer: "Shared Shop", items: [{ product: "Rice", quantity: 7 }] })));
		expect(await outbox(ali)).toMatchObject([{ published: false }]);
		await deliver(note(ali)); // what the company's object sends a minute later
		expect((await listed(ali)).map((one) => one.data.order_no)).toContain(order.order_no);
	});

	it("handed over but not marked: the retry doesn't make a second event", async () => {
		const ali = await company("Ali", null);
		await buy(ali, 1);
		await deliver(note(ali));
		await withClient(OWNER_URL, (owner) => owner.query("UPDATE staging.company_events SET published_at = NULL WHERE org_id = $1", [ali.orgId]));
		const before = await listed(ali);
		await deliver(note(ali));
		expect(await listed(ali)).toEqual(before);
		expect((await outbox(ali))[0]!.published).toBe(true);
	});

	it("a database that can't be reached is tried again, and the dead letter plans a later look", async () => {
		const ali = await company("Ali", null);
		await buy(ali, 1);
		const noDatabase = { ...env, HYPERDRIVE: { connectionString: "postgres://nobody:nothing@localhost:1/none" } } as unknown as Env;
		expect((await deliver(note(ali), noDatabase)).retryMessages).toMatchObject([{ msgId: "1" }]);
		expect((await deliver(note(ali), noDatabase, `${QUEUE}-dlq`)).explicitAcks).toEqual(["1"]);
		expect(await outbox(ali)).toHaveLength(1);
	});

	it("a message for a company that doesn't exist, or that nobody can read, does nothing", async () => {
		const orgId = `test-${crypto.randomUUID()}`;
		expect((await deliver({ envelope: { orgId, userId: "x", requestId: "x" } })).explicitAcks).toEqual(["1"]);
		expect((await deliver({ orgId })).explicitAcks).toEqual(["1"]);
		expect((await openCompanyEvents({ orgId }).newest({ names: ["order.created"], userId: "x", limit: 5 })).events).toEqual([]);
	});
});

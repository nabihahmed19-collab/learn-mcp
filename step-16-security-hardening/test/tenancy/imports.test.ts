import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HEADER, type RawRow } from "../../src/imports/csv.ts";
import { type ImportMessage, toMessages } from "../../src/imports/message.ts";
import { importReport, startImport } from "../../src/imports/queries.ts";
import worker from "../../src/index.ts";
import { reopenEnvelope } from "../../src/tenant/context.ts";
import { forTenant, openSales } from "../../src/tenant/database.ts";
import { addMember, as, connect, type Person, removeMember, setDatabase, setRole } from "../helpers.ts";
import { ENTERPRISE_OWNER_URL, hasDatabase, OWNER_URL, removeCompanies, seedCompany, withClient } from "./sales-db.ts";

// The consumer, message by message, so that a test can act between two messages of one import.
const MARK = "Import test city";
const QUEUE = "learn-mcp-step-16-order-imports";
const SCOPES = "notes:read sales:write offline_access";
const BOTH = [OWNER_URL, ENTERPRISE_OWNER_URL];

const row = (n: number, ref: string, change: Partial<Record<"customer" | "product" | "quantity" | "price", string>> = {}): RawRow => ({
	row: n,
	cells: [ref, "2025-03-01", change.customer ?? "Shared Shop", change.product ?? "Rice", change.quantity ?? "2", change.price ?? "9.50"],
});

describe.skipIf(!hasDatabase)("bulk imports", () => {
	let ali: Person;
	let mega: Person;
	let sara: Person;

	beforeAll(async () => {
		[ali, mega, sara] = await Promise.all([connect("Ali", SCOPES), connect("Mega", SCOPES), connect("Sara", SCOPES)]);
		await setDatabase(mega.orgId, "enterprise", "HYPERDRIVE_ENTERPRISE");
		await Promise.all(BOTH.map((url) => withClient(url, (owner) => removeCompanies(owner, MARK))));
		await Promise.all([
			withClient(OWNER_URL, (owner) => seedCompany(owner, ali.orgId, MARK, 10)),
			withClient(ENTERPRISE_OWNER_URL, (owner) => seedCompany(owner, mega.orgId, MARK, 777)),
		]);
	});
	afterAll(() => Promise.all(BOTH.map((url) => withClient(url, (owner) => removeCompanies(owner, MARK)))));

	const salesOf = async (orgId: string, userId: string) => openSales(env, (await reopenEnvelope(env.AUTH_DB, { orgId, userId, requestId: "test" }))!);

	/** Records an import and gives its messages, without the queue. */
	async function start(rows: RawRow[], orgId = ali.orgId, userId = ali.userId) {
		const sales = await salesOf(orgId, userId);
		const importId = crypto.randomUUID();
		await forTenant(sales, (client) => startImport(client, sales, importId, rows.length));
		const report = async () => (await forTenant(sales, (client) => importReport(client, sales, importId)))!;
		return { importId, messages: toMessages({ orgId, userId, requestId: "test" }, importId, rows), report };
	}

	/** Hands messages to the Worker's queue(), as Cloudflare does. */
	async function deliver(bodies: unknown[], { queue = QUEUE, use = env as Env, attempts = 1 } = {}) {
		const batch = createMessageBatch(queue, bodies.map((body, i) => ({ id: String(i), timestamp: new Date(), attempts, body })));
		const ctx = createExecutionContext();
		await worker.queue(batch as MessageBatch, use);
		return getQueueResult(batch, ctx);
	}

	const ordersWith = (refs: string[], orgId = ali.orgId, url = OWNER_URL) =>
		withClient(url, async (owner) => (await owner.query<{ ref: string; price: string; quantity: number }>(
			`SELECT o.external_ref AS ref, i.unit_price::float::text AS price, i.quantity FROM staging.orders o JOIN staging.order_items i USING (org_id, order_no)
			 WHERE o.org_id = $1 AND o.external_ref = ANY($2) ORDER BY 1`, [orgId, refs])).rows);

	it("one bad row fails alone, with its reason, and the others keep the price in the file", async () => {
		const { messages, report } = await start([row(2, "M-1"), row(3, "M-2", { product: "Rcie" }), row(4, "M-3", { customer: "Nobody" }), row(5, "M-4", { quantity: "x" }), row(6, "M-5")]);
		expect((await deliver(messages)).explicitAcks).toEqual(["0"]); // a bad row is not worth a retry
		expect(await report()).toMatchObject({
			status: "finished", rows_done: 2, rows_failed: 3, rows_without_outcome: 0,
			first_failures: [{ row: 3, order_ref: "M-2", reason: expect.stringContaining('Product "Rcie"') }, { row: 4, reason: expect.stringContaining('Customer "Nobody"') }, { row: 5, reason: expect.stringContaining('quantity "x"') }],
		});
		// Today's price of Rice is 10.
		expect(await ordersWith(["M-1", "M-2", "M-3", "M-4", "M-5"])).toEqual([{ ref: "M-1", price: "9.5", quantity: 2 }, { ref: "M-5", price: "9.5", quantity: 2 }]);
	});

	it("the same message twice, also at the same moment, saves each order once", async () => {
		const { messages, report } = await start([row(2, "T-1"), row(3, "T-2")]);
		await Promise.all([deliver(messages), deliver(messages)]);
		await deliver(messages);
		expect(await report()).toMatchObject({ status: "finished", rows_done: 2, rows_skipped: 0, rows_failed: 0 });
		expect(await ordersWith(["T-1", "T-2"])).toHaveLength(2);
	});

	it("the same file twice skips every order, and a reused number on a different order fails", async () => {
		const rows = [row(2, "D-1"), row(3, "D-2")];
		const monday = await start(rows);
		const tuesday = await start([...rows, row(4, "D-2", { quantity: "99" }), row(5, "D-3")]);
		// Both at once: the counter lock makes one of them wait for the other.
		await Promise.all([deliver(monday.messages), deliver(tuesday.messages)]);
		const reports = [await monday.report(), await tuesday.report()];
		expect(reports[0]!.rows_done + reports[1]!.rows_done).toBe(3);
		expect(reports[0]!.rows_skipped + reports[1]!.rows_skipped).toBe(2);
		expect(reports[1]).toMatchObject({ rows_failed: 1, failures_by_kind: [{ kind: "ref_reused", rows: 1 }] });
		expect(await ordersWith(["D-1", "D-2", "D-3"])).toEqual(["D-1", "D-2", "D-3"].map((ref) => ({ ref, price: "9.5", quantity: 2 })));
	});

	it.each([
		["removed", /no longer in this company/, () => removeMember(ali.orgId, sara.userId)],
		["demoted", /no longer an admin/, () => setRole(ali.orgId, sara.userId, "member")],
	] as const)("a person who is %s mid-import: the rest is refused, not written", async (how, says, act) => {
		await addMember(ali.orgId, sara.userId, "admin");
		const rows = Array.from({ length: 60 }, (_, i) => row(i + 2, `${how}-${i}`));
		const { importId, messages } = await start(rows, ali.orgId, sara.userId);
		const sales = await salesOf(ali.orgId, sara.userId);
		await deliver([messages[0]]);
		await act();
		expect((await deliver([messages[1]])).explicitAcks).toEqual(["0"]);
		const report = (await forTenant(sales, (client) => importReport(client, sales, importId)))!;
		expect(report).toMatchObject({ status: "refused", rows_done: 50, rows_without_outcome: 10, reason: expect.stringMatching(says) });
		expect(await ordersWith(rows.map((r) => r.cells[0]!))).toHaveLength(50);
		// Coming back later doesn't restart it.
		await removeMember(ali.orgId, sara.userId);
		await addMember(ali.orgId, sara.userId, "admin");
		await deliver([messages[1]]);
		expect(await ordersWith(rows.map((r) => r.cells[0]!))).toHaveLength(50);
		await removeMember(ali.orgId, sara.userId);
	});

	it("an import can't write into another company, whatever the message says", async () => {
		const mine = await start([row(2, "X-1")]);
		const { importId, rows } = mine.messages[0]!;
		const forged: ImportMessage[] = [
			{ envelope: { orgId: mega.orgId, userId: mega.userId, requestId: "t" }, importId, rows }, // Ali's import, Mega's name
			{ envelope: { orgId: mega.orgId, userId: ali.userId, requestId: "t" }, importId, rows }, // Ali is not in Mega
			{ envelope: { orgId: ali.orgId, userId: mega.userId, requestId: "t" }, importId, rows }, // Mega is not in Ali
			{ envelope: { orgId: "no-such-company", userId: ali.userId, requestId: "t" }, importId, rows },
		];
		expect((await deliver([...forged, { nonsense: true }])).explicitAcks).toHaveLength(5);
		expect(await ordersWith(["X-1"], mega.orgId, ENTERPRISE_OWNER_URL)).toEqual([]);
		expect(await ordersWith(["X-1"])).toEqual([]);
		expect(await mine.report()).toMatchObject({ status: "running", rows_without_outcome: 1 });
		// Mega's own import of the same number goes to Mega's own database.
		const theirs = await start([row(2, "X-1")], mega.orgId, mega.userId);
		await deliver(theirs.messages);
		expect(await ordersWith(["X-1"], mega.orgId, ENTERPRISE_OWNER_URL)).toHaveLength(1);
		expect(await ordersWith(["X-1"])).toEqual([]);
	});

	it("a database that is down means a retry, and after the last one the rows are marked failed", async () => {
		const { messages, report } = await start([row(2, "R-1")]);
		const down = { ...env, HYPERDRIVE: { connectionString: "postgres://nobody:nothing@127.0.0.1:1/none" } } as unknown as Env;
		const result = await deliver(messages, { use: down, attempts: 2 });
		expect(result.explicitAcks).toEqual([]);
		expect(result.retryMessages).toEqual([{ msgId: "0" }]);
		// The test helper doesn't report the delay, so this reads what the consumer asks for.
		const retry = vi.fn();
		await worker.queue({ queue: QUEUE, messages: [{ body: messages[0], attempts: 3, ack: vi.fn(), retry }] } as unknown as MessageBatch, down);
		expect(retry).toHaveBeenCalledExactlyOnceWith({ delaySeconds: 40 });
		expect(await report()).toMatchObject({ status: "running" });

		await deliver(messages, { queue: `${QUEUE}-dlq` });
		expect(await report()).toMatchObject({ status: "finished", rows_failed: 1, failures_by_kind: [{ kind: "not_saved", rows: 1 }] });
		// Too late: the row has its outcome, so a late copy of the message can't change it.
		await deliver(messages);
		expect(await ordersWith(["R-1"])).toEqual([]);
	});

	it("works from the tool to the real queue and back, for an admin only", async () => {
		const { call, sure } = as(ali.tokens.access_token);
		const started = await sure("bulk_import_orders", { csv: `${HEADER}\nE-1,2025-04-01,Shared Shop,Tea,3,7.25\nE-2,2025-04-02,Shared Shop,Coffee,1,5` });
		expect(started.structuredContent).toMatchObject({ status: "running", total_rows: 2 });
		const import_id = started.structuredContent.import_id;
		await expect.poll(async () => (await call("get_import_status", { import_id })).structuredContent.finished, { timeout: 30_000, interval: 1000 }).toBe(true);
		expect((await call("get_import_status")).structuredContent).toMatchObject({ import_id, rows_done: 1, rows_failed: 1 });
		expect((await sure("bulk_import_orders", { csv: "wrong" })).content[0]!.text).toContain("first line");

		// Another company can't see it, and a colleague can't either: the status is for one's own imports.
		expect((await as(mega.tokens.access_token).call("get_import_status", { import_id })).isError).toBe(true);
		await setRole(ali.orgId, ali.userId, "member");
		expect((await sure("bulk_import_orders", { csv: `${HEADER}\nE-3,2025-04-01,Shared Shop,Tea,3,7.25` })).content[0]!.text).toContain("only a company admin");
		await setRole(ali.orgId, ali.userId, "admin");
	});
});

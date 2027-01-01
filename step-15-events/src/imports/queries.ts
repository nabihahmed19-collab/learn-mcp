import type { Client } from "../tenant/database.ts";
import { addEvent } from "../events/outbox.ts";
import { checkRow, clip, type ImportRow } from "./check-row.ts";
import type { RawRow } from "./csv.ts";

// Every function here runs inside forTenant, and also filters on org_id itself.

export type ImportState = "running" | "finished" | "refused" | "failed";
type Owner = { orgId: string; userId: string };
type Code = "bad_row" | "unknown_customer" | "unknown_product" | "ref_reused" | "not_saved";
type Outcome = { row: number; ref: string | null; outcome: "done" | "skipped" | "failed"; code?: Code; reason?: string; order?: ImportRow; orderNo?: string };

export async function startImport(client: Client, { orgId, userId }: Owner, importId: string, totalRows: number) {
	await client.query("INSERT INTO staging.imports (org_id, import_id, created_by, total_rows) VALUES ($1, $2, $3, $4)", [orgId, importId, userId, totalRows]);
}

/** Ends an import that must not go on. Rows that were saved before stay saved. */
export async function stopImport(client: Client, { orgId, userId }: Owner, importId: string, status: "refused" | "failed", reason: string) {
	await client.query(
		`UPDATE staging.imports SET status = $4, reason = $5, finished_at = now()
		 WHERE org_id = $1 AND import_id = $2 AND created_by = $3 AND status = 'running'`,
		[orgId, importId, userId, status, reason],
	);
}

/** Is this really an import of this company, started by this person? Null means no. */
export async function importState(client: Client, { orgId, userId }: Owner, importId: string): Promise<ImportState | null> {
	const { rows } = await client.query<{ status: ImportState }>(
		"SELECT status FROM staging.imports WHERE org_id = $1 AND import_id = $2 AND created_by = $3", [orgId, importId, userId]);
	return rows[0]?.status ?? null;
}

/**
 * Locks the import, and gives the rows of this message that have no outcome yet. The same message
 * delivered twice at the same moment waits here, and then finds nothing left to do.
 */
async function openRows(client: Client, { orgId, userId }: Owner, importId: string, rows: RawRow[]): Promise<RawRow[]> {
	const found = await client.query(
		"SELECT 1 FROM staging.imports WHERE org_id = $1 AND import_id = $2 AND created_by = $3 AND status = 'running' FOR UPDATE", [orgId, importId, userId]);
	if (found.rows.length === 0) return [];
	const done = await client.query<{ row_no: number }>(
		"SELECT row_no FROM staging.import_rows WHERE org_id = $1 AND import_id = $2 AND row_no = ANY($3::int[])", [orgId, importId, rows.map((r) => r.row)]);
	const known = new Set(done.rows.map((r) => r.row_no));
	return rows.filter((r) => !known.has(r.row));
}

/** Saves the good rows as orders, and an outcome for every row, in the one open transaction. */
export async function saveRows(client: Client, owner: Owner, importId: string, rows: RawRow[]) {
	const { orgId, userId } = owner;
	const open = await openRows(client, owner, importId, rows);
	if (open.length === 0) return { done: 0, skipped: 0, failed: 0 };

	// Takes the company's order counter, which create_order also uses. So two imports of the same
	// file can't both decide that an order is new: the second waits, then sees the first one's orders.
	const counter = await client.query<{ last_no: number }>(
		`INSERT INTO staging.order_counters AS c (org_id, last_no) VALUES ($1, 1000)
		 ON CONFLICT (org_id) DO UPDATE SET last_no = c.last_no RETURNING last_no::int`, [orgId]);
	let lastNo = counter.rows[0]!.last_no;

	const checked = open.map(({ row, cells }) => ({ row, cells, result: checkRow(cells) }));
	const good = checked.flatMap(({ result }) => (result.ok ? [result.row] : []));
	const customers = await client.query<{ name: string; city: string }>(
		"SELECT customer_name AS name, city FROM staging.customers WHERE org_id = $1 AND customer_name = ANY($2::text[])", [orgId, good.map((r) => r.customer)]);
	const products = await client.query<{ name: string }>(
		"SELECT product_name AS name FROM staging.products WHERE org_id = $1 AND product_name = ANY($2::text[])", [orgId, good.map((r) => r.product)]);
	const earlier = await client.query<ImportRow>(
		`SELECT o.external_ref AS order_ref, to_char(o.order_date, 'YYYY-MM-DD') AS order_date, o.customer_name AS customer,
			i.product_name AS product, i.quantity, i.unit_price::text AS unit_price
		 FROM staging.orders o JOIN staging.order_items i ON i.org_id = o.org_id AND i.order_no = o.order_no
		 WHERE o.org_id = $1 AND o.external_ref = ANY($2::text[])`, [orgId, good.map((r) => r.order_ref)]);
	const cityOf = new Map(customers.rows.map((c) => [c.name, c.city]));
	const known = new Set(products.rows.map((p) => p.name));
	const byRef = new Map(earlier.rows.map((o) => [o.order_ref, o]));

	const outcomes = checked.map(({ row, cells, result }): Outcome => {
		const ref = clip(cells[0] ?? "") || null;
		const fail = (code: Code, reason: string): Outcome => ({ row, ref, outcome: "failed", code, reason });
		if (!result.ok) return fail("bad_row", result.reason);
		const order = result.row;
		const before = byRef.get(order.order_ref);
		// The same order again is no mistake. The same number on a different order is one.
		if (before) return sameOrder(before, order) ? { row, ref, outcome: "skipped" } : fail("ref_reused", `order_ref "${order.order_ref}" was already imported with different details. Each order needs its own order_ref.`);
		if (!cityOf.has(order.customer)) return fail("unknown_customer", `Customer "${clip(order.customer)}" is not in this company's customer list. Check the spelling.`);
		if (!known.has(order.product)) return fail("unknown_product", `Product "${clip(order.product)}" is not in this company's catalog. Check the spelling.`);
		byRef.set(order.order_ref, order); // so a repeat further down this file is seen too
		return { row, ref, outcome: "done", order, orderNo: `SO-${++lastNo}` };
	});

	const orders = outcomes.flatMap(({ order, orderNo }) => (order && orderNo ? [{ ...order, orderNo, city: cityOf.get(order.customer)! }] : []));
	if (orders.length > 0) {
		await client.query("UPDATE staging.order_counters SET last_no = $2 WHERE org_id = $1", [orgId, lastNo]);
		await client.query(
			`INSERT INTO staging.orders (org_id, order_no, order_date, customer_name, ship_to_city, created_by, external_ref)
			 SELECT $1, n.order_no, n.day, n.customer, n.city, $2, n.ref
			 FROM unnest($3::text[], $4::date[], $5::text[], $6::text[], $7::text[]) AS n(order_no, day, customer, city, ref)`,
			[orgId, userId, orders.map((o) => o.orderNo), orders.map((o) => o.order_date), orders.map((o) => o.customer), orders.map((o) => o.city), orders.map((o) => o.order_ref)],
		);
		// The price from the file, not today's: an import records what was paid at the time.
		await client.query(
			`INSERT INTO staging.order_items (org_id, order_no, line_no, product_name, unit_price, quantity)
			 SELECT $1, n.order_no, 1, n.product, n.price, n.quantity
			 FROM unnest($2::text[], $3::text[], $4::numeric[], $5::int[]) AS n(order_no, product, price, quantity)`,
			[orgId, orders.map((o) => o.orderNo), orders.map((o) => o.product), orders.map((o) => o.unit_price), orders.map((o) => o.quantity)],
		);
	}
	await record(client, owner, importId, outcomes);
	const count = (outcome: Outcome["outcome"]) => outcomes.filter((o) => o.outcome === outcome).length;
	return { done: count("done"), skipped: count("skipped"), failed: count("failed") };
}

const sameOrder = (a: ImportRow, b: ImportRow) =>
	a.order_date === b.order_date && a.customer === b.customer && a.product === b.product && a.quantity === b.quantity && Number(a.unit_price) === Number(b.unit_price);

/** For a message that ran out of retries: its rows get an outcome, so the import can finish. */
export async function giveUpOnRows(client: Client, owner: Owner, importId: string, rows: RawRow[]) {
	const open = await openRows(client, owner, importId, rows);
	const reason = "The server tried several times and could not save this row. Nothing is wrong with the row itself: import it again.";
	if (open.length > 0) await record(client, owner, importId, open.map(({ row, cells }) => ({ row, ref: clip(cells[0] ?? "") || null, outcome: "failed", code: "not_saved", reason })));
	return open.length;
}

/** Writes the outcomes, and closes the import when every row has one. */
async function record(client: Client, { orgId, userId }: Owner, importId: string, outcomes: Outcome[]) {
	await client.query(
		`INSERT INTO staging.import_rows (org_id, import_id, row_no, outcome, external_ref, code, reason, order_no)
		 SELECT $1, $2, n.* FROM unnest($3::int[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[]) AS n`,
		[orgId, importId, outcomes.map((o) => o.row), outcomes.map((o) => o.outcome), outcomes.map((o) => o.ref), outcomes.map((o) => o.code ?? null), outcomes.map((o) => o.reason ?? null), outcomes.map((o) => o.orderNo ?? null)],
	);
	const finished = await client.query<{ orders: number }>(
		`UPDATE staging.imports i SET status = 'finished', finished_at = now()
		 WHERE org_id = $1 AND import_id = $2 AND status = 'running'
			AND total_rows = (SELECT count(*) FROM staging.import_rows r WHERE r.org_id = i.org_id AND r.import_id = i.import_id)
		 RETURNING (SELECT count(*)::int FROM staging.import_rows r WHERE r.org_id = i.org_id AND r.import_id = i.import_id AND r.outcome = 'done') AS orders`, [orgId, importId]);
	// One event for the whole file, and none for its orders: they are old news.
	const orders = finished.rows[0]?.orders ?? 0;
	if (orders > 0) await addEvent(client, orgId, userId, "orders.imported", { import_id: importId, orders });
}

const SHOWN = 10;

/** One import of this person, or their newest one when no ID is given. */
export async function importReport(client: Client, { orgId, userId }: Owner, importId?: string) {
	const found = await client.query<{ import_id: string; status: ImportState; reason: string | null; total: number; started_at: string }>(
		`SELECT import_id, status, reason, total_rows AS total, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS started_at
		 FROM staging.imports WHERE org_id = $1 AND created_by = $2 AND ($3::uuid IS NULL OR import_id = $3::uuid)
		 ORDER BY created_at DESC LIMIT 1`, [orgId, userId, importId ?? null]);
	const one = found.rows[0];
	if (!one) return null;
	const key = [orgId, one.import_id];
	const counts = await client.query<{ outcome: Outcome["outcome"]; code: Code | null; n: number }>(
		"SELECT outcome, code, count(*)::int AS n FROM staging.import_rows WHERE org_id = $1 AND import_id = $2 GROUP BY 1, 2 ORDER BY 3 DESC, 2", key);
	const list = async (outcome: "failed" | "skipped") =>
		(await client.query<{ row: number; order_ref: string | null; reason: string | null }>(
			`SELECT row_no AS row, external_ref AS order_ref, reason FROM staging.import_rows
			 WHERE org_id = $1 AND import_id = $2 AND outcome = $3 ORDER BY row_no LIMIT ${SHOWN}`, [...key, outcome])).rows;
	const failures = await list("failed");
	const skipped = await list("skipped");
	const sum = (outcome: Outcome["outcome"]) => counts.rows.filter((c) => c.outcome === outcome).reduce((n, c) => n + c.n, 0);
	const [done, skippedCount, failed] = [sum("done"), sum("skipped"), sum("failed")];
	return {
		import_id: one.import_id,
		status: one.status,
		finished: one.status !== "running",
		reason: one.reason ?? undefined,
		started_at: one.started_at,
		total_rows: one.total,
		rows_done: done,
		rows_skipped: skippedCount,
		rows_failed: failed,
		rows_without_outcome: one.total - done - skippedCount - failed,
		failures_by_kind: counts.rows.flatMap((c) => (c.code ? [{ kind: c.code, rows: c.n }] : [])),
		first_failures: failures.map((f) => ({ row: f.row, order_ref: f.order_ref, reason: f.reason ?? "" })),
		first_skipped: skipped.map((s) => ({ row: s.row, order_ref: s.order_ref })),
	};
}

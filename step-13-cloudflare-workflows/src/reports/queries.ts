import type { Client } from "../tenant/database.ts";
import type { Draft, Page, Part, Totals } from "./totals.ts";

// Every function here runs inside forTenant, and also filters on org_id itself.

export type ReportStatus = "running" | "awaiting_approval" | "published" | "refused" | "expired" | "failed";
type Owner = { orgId: string; userId: string };

export const ORDERS_PER_PAGE = 1000;
export const APPROVAL_DAYS = 7;

const IN_YEAR = "o.org_id = $1 AND o.order_date >= make_date($2::int, 1, 1) AND o.order_date < make_date($2::int + 1, 1, 1)";
// One number for each order line. Their sum doesn't depend on the order of reading, so the pages
// of a report can be added up and compared with the whole year later.
const FINGERPRINT = `coalesce(sum(hashtextextended(concat_ws('|', order_no, to_char(order_date, 'YYYY-MM-DD'), customer_name, line_no, product_name, unit_price, quantity), 0)::numeric), 0)::text`;

export async function hasSales(client: Client, orgId: string, year: number): Promise<boolean> {
	const { rows } = await client.query<{ found: boolean }>(
		`SELECT EXISTS (SELECT 1 FROM staging.orders o JOIN staging.order_items i ON i.org_id = o.org_id AND i.order_no = o.order_no WHERE ${IN_YEAR}) AS found`, [orgId, year]);
	return rows[0]!.found;
}

export async function startReport(client: Client, { orgId, userId }: Owner, runId: string, year: number) {
	await client.query("INSERT INTO staging.sales_reports (org_id, run_id, report_year, created_by) VALUES ($1, $2, $3, $4)", [orgId, runId, year, userId]);
}

/** Writes down where the run is. False means that it isn't a running report of this person. */
export async function markStep(client: Client, { orgId, userId }: Owner, runId: string, currentStep: string): Promise<boolean> {
	const { rowCount } = await client.query(
		"UPDATE staging.sales_reports SET current_step = $4 WHERE org_id = $1 AND run_id = $2 AND created_by = $3 AND status = 'running'", [orgId, runId, userId, currentStep]);
	return rowCount === 1;
}

/** Totals of the next page of the year's orders, after the given order number. */
export async function readPage(client: Client, orgId: string, year: number, after: string | null, limit = ORDERS_PER_PAGE): Promise<Page> {
	const group = (name: string) =>
		`(SELECT coalesce(jsonb_agg(g), '[]') FROM (SELECT ${name} AS name, count(DISTINCT order_no)::int AS orders, sum(quantity)::int AS units,
			(sum(unit_price * quantity) * 10000)::bigint::text AS revenue FROM lines GROUP BY 1) g)`;
	const { rows } = await client.query<{ n: number; last: string | null; fingerprint: string; months: Part[]; products: Part[]; customers: Part[] }>(
		`WITH page AS (
			SELECT o.order_no, o.order_date, o.customer_name FROM staging.orders o
			WHERE ${IN_YEAR} AND ($3::text IS NULL OR o.order_no > $3) ORDER BY o.order_no LIMIT $4
		), lines AS (
			SELECT p.*, i.line_no, i.product_name, i.unit_price, i.quantity
			FROM page p JOIN staging.order_items i ON i.org_id = $1 AND i.order_no = p.order_no
		)
		SELECT (SELECT count(*)::int FROM page) AS n, (SELECT max(order_no) FROM page) AS last, (SELECT ${FINGERPRINT} FROM lines) AS fingerprint,
			${group("to_char(order_date, 'YYYY-MM')")} AS months, ${group("product_name")} AS products, ${group("customer_name")} AS customers`,
		[orgId, year, after, limit],
	);
	const { n, last, fingerprint, months, products, customers } = rows[0]!;
	// A page that isn't full is the last one.
	return { lastOrderNo: n === limit ? last : null, fingerprint, months, products, customers };
}

/** The year as it is now, to compare with a snapshot. */
export async function yearNow(client: Client, orgId: string, year: number) {
	const { rows } = await client.query<{ fingerprint: string; revenue: string }>(
		`SELECT ${FINGERPRINT} AS fingerprint, round(coalesce(sum(unit_price * quantity), 0), 2)::text AS revenue
		 FROM (SELECT o.order_no, o.order_date, o.customer_name, i.line_no, i.product_name, i.unit_price, i.quantity
			FROM staging.orders o JOIN staging.order_items i ON i.org_id = o.org_id AND i.order_no = o.order_no WHERE ${IN_YEAR}) lines`, [orgId, year]);
	return rows[0]!;
}

const statusOf = async (client: Client, { orgId, userId }: Owner, runId: string) =>
	(await client.query<{ status: ReportStatus }>("SELECT status FROM staging.sales_reports WHERE org_id = $1 AND run_id = $2 AND created_by = $3", [orgId, runId, userId])).rows[0]?.status ?? null;

/** Saves the snapshot and starts the 7 days. Only a running report changes, so a repeat does nothing. */
export async function saveDraft(client: Client, owner: Owner, runId: string, draft: Draft) {
	await client.query(
		`UPDATE staging.sales_reports SET status = 'awaiting_approval', current_step = 'Waiting for an admin to approve it',
			orders = $4, units = $5, revenue = $6, totals = $7, fingerprint = $8, approve_by = now() + make_interval(days => ${APPROVAL_DAYS})
		 WHERE org_id = $1 AND run_id = $2 AND created_by = $3 AND status = 'running'`,
		[owner.orgId, runId, owner.userId, draft.orders, draft.units, draft.revenue, JSON.stringify(draft.totals), draft.fingerprint]);
	return statusOf(client, owner, runId);
}

export type Approval = { approverId: string; selfApproved: boolean; acceptOutdated: boolean };

export async function publishReport(client: Client, owner: Owner, runId: string, { approverId, selfApproved, acceptOutdated }: Approval) {
	await client.query(
		`UPDATE staging.sales_reports SET status = 'published', current_step = 'Published', approved_by = $4, self_approved = $5, approved_outdated = $6, finished_at = now()
		 WHERE org_id = $1 AND run_id = $2 AND created_by = $3 AND status = 'awaiting_approval'`,
		[owner.orgId, runId, owner.userId, approverId, selfApproved, acceptOutdated]);
	return statusOf(client, owner, runId);
}

/** Ends a report that will not be published. A report that has already ended stays as it is. */
export async function closeReport(client: Client, owner: Owner, runId: string, status: "refused" | "expired" | "failed", reason: string) {
	await client.query(
		`UPDATE staging.sales_reports SET status = $4, current_step = 'Stopped', reason = $5, finished_at = now()
		 WHERE org_id = $1 AND run_id = $2 AND created_by = $3 AND status IN ('running', 'awaiting_approval')`,
		[owner.orgId, runId, owner.userId, status, reason]);
	return statusOf(client, owner, runId);
}

export type Report = {
	run_id: string; year: number; created_by: string; status: ReportStatus; current_step: string; reason: string | null;
	orders: number | null; units: number | null; revenue: string | null; totals: Totals | null; fingerprint: string | null;
	started_at: string; approve_by: string | null; too_late: boolean; self_approved: boolean | null; approved_outdated: boolean | null;
};
const TIME = (column: string) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

/**
 * One report, or the newest one, that this person may see: their own, every one for an admin, and
 * a published one for everybody in the company. Null for all others, so nobody learns they exist.
 */
export async function findReport(client: Client, { orgId, userId, isAdmin }: Owner & { isAdmin: boolean }, runId?: string): Promise<Report | null> {
	const { rows } = await client.query<Report>(
		`SELECT run_id, report_year AS year, created_by, status, current_step, reason, orders, units::float8 AS units, revenue::text AS revenue, totals, fingerprint::text AS fingerprint,
			${TIME("created_at")} AS started_at, ${TIME("approve_by")} AS approve_by, coalesce(approve_by < now(), false) AS too_late, self_approved, approved_outdated
		 FROM staging.sales_reports
		 WHERE org_id = $1 AND (created_by = $2 OR $3::boolean OR status = 'published') AND ($4::uuid IS NULL OR run_id = $4::uuid)
		 ORDER BY created_at DESC LIMIT 1`, [orgId, userId, isAdmin, runId ?? null]);
	return rows[0] ?? null;
}

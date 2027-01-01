import { z } from "zod";
import type { Report } from "./queries.ts";
import { isActive, type Reports, yearsText } from "./runs.ts";

// What people and models see of a report. A task's result and get_report_status use the same.

const SHOWN = 10;
const LABEL = {
	running: "In progress", awaiting_confirmation: "Waiting for your answer", awaiting_approval: "Draft / Pending Approval",
	published: "Published", refused: "Refused", expired: "Expired", failed: "Failed", cancelled: "Cancelled",
} as const;
const part = z.object({ name: z.string(), orders: z.number(), units: z.number(), revenue: z.string() });

export const statusSchema = z.object({
	run_id: z.string(),
	year: z.number(),
	to_year: z.number(),
	status: z.enum(["running", "awaiting_confirmation", "awaiting_approval", "published", "refused", "expired", "failed", "cancelled"]),
	label: z.string(),
	finished: z.boolean(),
	current_step: z.string(),
	progress: z.object({ done: z.number(), total: z.number() }).optional(),
	reason: z.string().optional(),
	started_at: z.string(),
	started_by_you: z.boolean(),
	approve_by: z.string().optional(),
	confirm_by: z.string().optional(),
	self_approved: z.boolean().optional(),
	outdated: z.boolean().optional(),
	revenue_now: z.string().optional(),
	report: z.object({ orders: z.number(), units: z.number(), revenue: z.string(), months: z.array(part), top_products: z.array(part), top_customers: z.array(part) }).optional(),
});
type Shown = z.infer<typeof statusSchema>;

/** The tool result for one report. */
export function showReport(report: Report, { now, outdated }: Pick<Awaited<ReturnType<Reports["look"]>>, "now" | "outdated">, userId: string) {
	const shown = toStatus(report, userId, now?.revenue, outdated);
	return { content: [{ type: "text" as const, text: describe(shown) }], structuredContent: shown };
}

function toStatus(r: Report, userId: string, revenueNow: string | undefined, outdated: boolean | undefined): Shown {
	const changed = r.status === "published" ? (r.approved_outdated ?? false) : outdated;
	const top = (parts: z.infer<typeof part>[]) => parts.slice(0, SHOWN);
	const mine = r.created_by === userId;
	return {
		run_id: r.run_id, year: r.year, to_year: r.toYear, status: r.status, finished: !isActive(r.status),
		label: r.status === "awaiting_confirmation" && !mine ? "Waiting for the person who started it" : LABEL[r.status],
		current_step: r.status === "failed" ? "Stopped" : r.current_step, started_at: r.started_at, started_by_you: mine,
		...(r.progress_total && { progress: { done: r.progress_done, total: r.progress_total } }),
		...(r.reason && { reason: r.reason }),
		...(r.status === "awaiting_approval" && r.approve_by && { approve_by: r.approve_by }),
		...(r.status === "awaiting_confirmation" && r.confirm_by && { confirm_by: r.confirm_by }),
		...(r.status === "published" && { self_approved: r.self_approved ?? false }),
		...(changed !== undefined && { outdated: changed }),
		...(changed && revenueNow && { revenue_now: revenueNow }),
		...(r.totals && { report: { orders: r.orders!, units: r.units!, revenue: r.revenue!, months: r.totals.months, top_products: top(r.totals.top_products), top_customers: top(r.totals.top_customers) } }),
	};
}

function describe(s: Shown): string {
	const line = (one: z.infer<typeof part>) => `${one.name}: ${one.revenue} (${one.orders} order(s), ${one.units} units)`;
	return [
		`Sales report ${yearsText({ year: s.year, toYear: s.to_year })}: ${s.label}. Run ID: ${s.run_id}. Step: ${s.current_step}.`,
		...(s.reason ? [s.reason] : []),
		...(s.confirm_by ? [`It is large, so it is built only after a yes from the person who started it, before ${s.confirm_by}.`] : []),
		...(s.approve_by ? [`An admin must approve it before ${s.approve_by}. Until then, only the person who started it and the admins can see it.`] : []),
		...(s.self_approved ? ["Self-approved: the company's only admin made and approved this report."] : []),
		...(s.outdated ? [s.revenue_now ? `Warning: sales have changed since this report was generated. Sales now: ${s.revenue_now}.` : "Sales had already changed when this report was approved. The admin approved the older numbers."] : []),
		...(s.report ? [`Total: ${s.report.revenue} from ${s.report.orders} order(s), ${s.report.units} units.`, "By month:", ...s.report.months.map(line), "Top products:", ...s.report.top_products.map(line), "Top customers:", ...s.report.top_customers.map(line)] : []),
	].join("\n");
}

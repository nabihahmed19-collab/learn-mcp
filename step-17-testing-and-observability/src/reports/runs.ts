import { personName } from "../auth/companies.ts";
import { span } from "../telemetry.ts";
import type { TenantContext } from "../tenant/context.ts";
import { forTenant, type SalesData } from "../tenant/database.ts";
import { tenantRunId, toEnvelope } from "../tenant/names.ts";
import { CONFIRM_EVENT, type ConfirmationEvent, type ReportParams } from "./params.ts";
import { cancelReport, closeReport, findReport, hasSales, startReport, type Years, yearsNow } from "./queries.ts";

/**
 * This caller's reports: start, look, cancel, answer. The plain tools and the MCP tasks both use
 * it, so a check can't exist in one of them and be missing in the other.
 *
 * A report ID is also the task ID. tenantRunId() puts the caller's own company in front of it to
 * find the Workflow run, so an ID from another company leads nowhere.
 */
export function openReports(ctx: SalesData, tenant: TenantContext, workflow: Workflow<ReportParams>, db: D1Database) {
	const viewer = { orgId: ctx.orgId, userId: ctx.userId, isAdmin: tenant.role === "admin" };
	const runOf = (runId: string) => workflow.get(tenantRunId(tenant, runId));

	/** Somebody can stop a run on Cloudflare itself. The database doesn't hear about that, so ask. */
	async function hasStopped(runId: string): Promise<boolean> {
		try {
			const { status } = await (await runOf(runId)).status();
			return status === "errored" || status === "terminated";
		} catch {
			return false; // can't tell, so show what the database says
		}
	}

	return {
		viewer,

		/** Returns the new report's ID, or the reason why there is none. */
		async begin(years: Years): Promise<{ runId: string } | { problem: string }> {
			const runId = crypto.randomUUID();
			// The row comes first, so the Workflow, and tasks/get, always find it.
			const started = await forTenant(ctx, async (client) => {
				if (!(await hasSales(client, ctx.orgId, years))) return false;
				await startReport(client, ctx, runId, years);
				return true;
			});
			if (!started) return { problem: `This company has no sales in ${yearsText(years)}, so there is nothing to report. Use get_sales_summary to see which months have sales.` };
			try {
				await span("workflow start report", { org: tenant.orgId, run: runId }, () => workflow.create({ id: tenantRunId(tenant, runId), params: { envelope: toEnvelope(tenant, crypto.randomUUID()), runId, ...years } }));
			} catch {
				await forTenant(ctx, (client) => closeReport(client, ctx, runId, "failed", "The job could not be started."));
				return { problem: "The report could not be started. Try again in a moment." };
			}
			return { runId };
		},

		/** A report that this person may see (or the newest one) and, while it waits for approval, the sales as they are now. */
		async look(runId?: string) {
			const found = await forTenant(ctx, async (client) => {
				const report = await findReport(client, viewer, runId);
				const now = report?.status === "awaiting_approval" ? await yearsNow(client, ctx.orgId, report) : undefined;
				return { report, now, outdated: now ? now.fingerprint !== report!.fingerprint : undefined };
			});
			const { report } = found;
			if (report && isActive(report.status) && (await hasStopped(report.run_id))) {
				report.status = "failed";
				report.reason = "The job stopped before it was finished. Nothing was published. Start a new report.";
			}
			return found;
		},

		/** True when it was stopped now. The caller has already checked that the person may see it. */
		async cancel(runId: string, years: Years): Promise<boolean> {
			const reason = `${yearsText(years)} report cancelled by ${await personName(db, ctx.userId)}.`;
			// The record first. If the run can't be stopped, its next step finds a cancelled report
			// and does nothing, so no number is ever published.
			const cancelled = await forTenant(ctx, (client) => cancelReport(client, viewer, runId, reason));
			if (cancelled) {
				try {
					await (await runOf(runId)).terminate();
				} catch {
					console.log(JSON.stringify({ event: "report_terminate_failed", org: ctx.orgId, run: runId }));
				}
			}
			return cancelled;
		},

		/** Hands the answer to the waiting run, which checks the person once more before it goes on. */
		async answer(runId: string, build: boolean): Promise<void> {
			const payload: ConfirmationEvent = { from: toEnvelope(tenant, crypto.randomUUID()), build };
			await span("workflow send answer", { org: tenant.orgId, run: runId }, async () => (await runOf(runId)).sendEvent({ type: CONFIRM_EVENT, payload }));
		},
	};
}

export type Reports = ReturnType<typeof openReports>;

export const yearsText = ({ year, toYear }: Years) => (year === toYear ? String(year) : `${year} to ${toYear}`);
export const isActive = (status: string) => status === "running" || status === "awaiting_confirmation" || status === "awaiting_approval";

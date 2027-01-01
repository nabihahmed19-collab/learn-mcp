import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep, type WorkflowStepConfig } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { findCompany, reopenEnvelope } from "../tenant/context.ts";
import { type Client, forTenant, openSales, type SalesData } from "../tenant/database.ts";
import { tenantRunId } from "../tenant/names.ts";
import { mayApprove } from "./approval.ts";
import { APPROVAL_EVENT, approvalSchema, paramsSchema, type ReportParams } from "./params.ts";
import { APPROVAL_DAYS, closeReport, markStep, publishReport, readPage, type ReportStatus, saveDraft } from "./queries.ts";
import { addUp, type Page } from "./totals.ts";

/** The free plan allows 50 outside connections for one run, and each page uses one. */
const MAX_PAGES = 40;

// Names of the steps. Cloudflare saves each result under its step's name, and the tests use them.
export const STEPS = {
	page: (n: number) => `read orders, page ${n}`,
	draft: "save the draft",
	wait: "wait for approval",
	publish: "check again and publish",
	expire: "mark as expired",
	fail: "record the failure",
};

/** A database that is asleep or busy gets about 5 minutes: 10, 20, 40, 80 and 160 seconds. */
const RETRY: WorkflowStepConfig = { retries: { limit: 5, delay: "10 seconds", backoff: "exponential" }, timeout: "2 minutes" };

/**
 * generate_sales_report: reads a year of orders, saves a draft, waits for an admin, publishes.
 *
 * Each step.do runs, and its result is saved. After a crash or a deploy, Cloudflare calls run()
 * again from the top, but a finished step gives back its saved result and doesn't run again. So
 * nothing may be kept outside the steps, except what their results give.
 */
export class GenerateSalesReport extends WorkflowEntrypoint<Env, ReportParams> {
	override async run(event: Readonly<WorkflowEvent<ReportParams>>, step: WorkflowStep): Promise<{ status: ReportStatus | "ignored" }> {
		const parsed = paramsSchema.safeParse(event.payload);
		// The run's own ID holds the company too, so parameters that name another company don't fit.
		if (!parsed.success || event.instanceId !== tenantRunId(parsed.data.envelope, parsed.data.runId)) {
			throw new NonRetryableError("These parameters don't belong to this run.");
		}
		const { envelope, runId, year } = parsed.data;
		const log = (name: string, more: object = {}) => console.log(JSON.stringify({ event: name, org: envelope.orgId, request: envelope.requestId, run: runId, ...more }));
		// Each step opens the company's database again: a connection can't be saved between steps.
		const inCompany = async <T>(work: (client: Client, sales: SalesData) => Promise<T>): Promise<T> => {
			const company = await findCompany(this.env.AUTH_DB, envelope.orgId);
			if (!company) throw new NonRetryableError("This company doesn't exist any more.");
			const sales = openSales(this.env, { ...company, userId: envelope.userId });
			return forTenant(sales, (client) => work(client, sales));
		};

		try {
			// 1. Read. It changes only the "current step" text, so reading a page twice is harmless.
			const pages: Page[] = [];
			let after: string | null = null;
			do {
				const n = pages.length + 1;
				if (n > MAX_PAGES) throw new NonRetryableError("This year has more orders than one report can hold.");
				const from: string | null = after;
				const page: Page | null = await step.do(STEPS.page(n), RETRY, (): Promise<Page | null> =>
					inCompany(async (client, sales): Promise<Page | null> => ((await markStep(client, sales, runId, `Reading orders, page ${n}`)) ? readPage(client, sales.orgId, year, from) : null)));
				if (!page) return { status: "ignored" }; // no such running report: touch nothing
				pages.push(page);
				after = page.lastOrderNo;
			} while (after !== null);

			// 2. Add up and save. Only a running report becomes a draft, so a repeat changes nothing.
			const drafted = await step.do(STEPS.draft, RETRY, async () => {
				if (!(await reopenEnvelope(this.env.AUTH_DB, envelope))) return inCompany((client, sales) => closeReport(client, sales, runId, "refused", STARTER_LEFT));
				return inCompany((client, sales) => saveDraft(client, sales, runId, addUp(pages)));
			});
			log("report_drafted", { status: drafted });
			if (drafted !== "awaiting_approval") return { status: drafted ?? "ignored" };

			// 3. Wait. The run sleeps and uses no CPU until approve_report sends the event.
			let answer: unknown;
			try {
				answer = (await step.waitForEvent(STEPS.wait, { type: APPROVAL_EVENT, timeout: `${APPROVAL_DAYS} days` })).payload;
			} catch {
				const expired = await step.do(STEPS.expire, RETRY, () =>
					inCompany((client, sales) => closeReport(client, sales, runId, "expired", `Nobody approved this report within ${APPROVAL_DAYS} days. Start a new one if it is still needed.`)));
				log("report_expired");
				return { status: expired ?? "ignored" };
			}
			const { approver, acceptOutdated } = approvalSchema.parse(answer);

			// 4. Check again, then publish. Both are in one step on purpose: as two steps, a saved "yes"
			// could be used long after the person lost the right.
			const ended = await step.do(STEPS.publish, RETRY, async () => {
				const starter = await reopenEnvelope(this.env.AUTH_DB, envelope);
				// The company comes from the run, never from the event.
				const allowed = await mayApprove(this.env.AUTH_DB, { ...approver, orgId: envelope.orgId }, envelope.userId);
				return inCompany((client, sales) => {
					if (!starter) return closeReport(client, sales, runId, "refused", STARTER_LEFT);
					if (!allowed.ok) return closeReport(client, sales, runId, "refused", allowed.reason);
					return publishReport(client, sales, runId, { approverId: approver.userId, selfApproved: allowed.selfApproved, acceptOutdated });
				});
			});
			log("report_ended", { status: ended });
			return { status: ended ?? "ignored" };
		} catch (error) {
			// The retries are used up. The report must say so, or it would look busy for ever.
			log("report_failed", { error: error instanceof Error ? error.name : "unknown" });
			await step.do(STEPS.fail, { retries: { limit: 10, delay: "30 seconds", backoff: "exponential" } }, () =>
				inCompany((client, sales) => closeReport(client, sales, runId, "failed", "The server tried several times and could not finish this report. Nothing was published. Start a new one later.")));
			throw error; // so the run also shows as errored on Cloudflare
		}
	}
}

const STARTER_LEFT = "The person who started this report is no longer in this company, so it was not published.";

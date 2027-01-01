import { introspectWorkflowInstance } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APPROVAL_EVENT, type ReportParams } from "../../src/reports/params.ts";
import { findReport, readPage, startReport, yearsNow } from "../../src/reports/queries.ts";
import { addUp, type Page } from "../../src/reports/totals.ts";
import { STEPS } from "../../src/reports/workflow.ts";
import { salesTotals } from "../../src/sales/queries.ts";
import { reopenEnvelope } from "../../src/tenant/context.ts";
import { forTenant, openSales } from "../../src/tenant/database.ts";
import { tenantRunId } from "../../src/tenant/names.ts";
import { addMember, as, connect, type Person, reconnect, removeMember, setDatabase, setRole } from "../helpers.ts";
import { ENTERPRISE_OWNER_URL, hasDatabase, OWNER_URL, removeCompanies, seedCompany, withClient } from "./sales-db.ts";

// The report job, from the tool to the published report. The Workflow engine is the real one, run
// locally. The tests only make a step fail, skip the waiting between tries, or end the 7 days.
const MARK = "Report test city";
const SCOPES = "notes:read sales:write company:write offline_access";
const BOTH = [OWNER_URL, ENTERPRISE_OWNER_URL];

describe.skipIf(!hasDatabase)("sales reports", () => {
	let ali: Person; // starts the reports
	let omar: Person; // the second admin of Ali's company
	let sara: Person; // a member there
	let mega: Person; // another company, on its own database
	let omarToken: string;
	let saraToken: string;

	beforeAll(async () => {
		[ali, omar, sara, mega] = await Promise.all([connect("Ali", SCOPES), connect("Omar", SCOPES), connect("Sara", SCOPES), connect("Mega", SCOPES)]);
		await setDatabase(mega.orgId, "enterprise", "HYPERDRIVE_ENTERPRISE");
		await addMember(ali.orgId, omar.userId, "admin");
		await addMember(ali.orgId, sara.userId, "member");
		[omarToken, saraToken] = await Promise.all([omar, sara].map(async (person) => (await reconnect(person, SCOPES, ali.orgId)).access_token)) as [string, string];
		await Promise.all(BOTH.map((url) => withClient(url, (owner) => removeCompanies(owner, MARK))));
		await Promise.all([
			withClient(OWNER_URL, (owner) => seedCompany(owner, ali.orgId, MARK, 10)),
			withClient(ENTERPRISE_OWNER_URL, (owner) => seedCompany(owner, mega.orgId, MARK, 777)),
		]);
	});
	afterAll(() => Promise.all(BOTH.map((url) => withClient(url, (owner) => removeCompanies(owner, MARK)))));

	const salesOf = async (person: Person, orgId = person.orgId) => openSales(env, (await reopenEnvelope(env.AUTH_DB, { orgId, userId: person.userId, requestId: "test" }))!);

	/** Records a report and gives its run, before it starts, so that a test can prepare failures. */
	async function prepare(person = ali, orgId = ali.orgId) {
		const sales = await salesOf(person, orgId);
		const runId = crypto.randomUUID();
		const id = tenantRunId({ orgId }, runId);
		const params: ReportParams = { envelope: { orgId, userId: person.userId, requestId: "test" }, runId, year: 2026, toYear: 2026 };
		await forTenant(sales, (client) => startReport(client, sales, runId, { year: 2026, toYear: 2026 }));
		const report = async () => (await forTenant(sales, (client) => findReport(client, { ...sales, isAdmin: true }, runId)))!;
		return { runId, id, report, run: await introspectWorkflowInstance(env.SALES_REPORTS, id), start: () => env.SALES_REPORTS.create({ id, params }) };
	}
	const statusIs = (read: () => Promise<{ status: string }>, status: string) => expect.poll(async () => (await read()).status, { timeout: 45_000, interval: 500 }).toBe(status);

	it("goes from a tool call to a published report, with a second admin and a change in between", async () => {
		const [aliTools, omarTools, saraTools] = [as(ali.tokens.access_token), as(omarToken), as(saraToken)];
		const begun = Date.now();
		const started = await aliTools.call("start_sales_report", { year: 2026 });
		expect(started.structuredContent).toMatchObject({ status: "running", year: 2026 });
		const { run_id } = started.structuredContent;
		const look = async (tools = aliTools) => (await tools.call("get_report_status", { run_id })).structuredContent;
		await statusIs(look, "awaiting_approval");
		expect(await look()).toMatchObject({ label: "Draft / Pending Approval", finished: false, outdated: false, report: { orders: 2, units: 2, revenue: "21.00" } });
		// 7 days from now, give or take a few minutes.
		expect(Math.abs(Date.parse((await look()).approve_by) - begun - 7 * 86_400_000)).toBeLessThan(300_000);

		// Who sees a draft: its maker and the admins. Not a colleague, and not another company.
		expect((await look(omarTools)).report.revenue).toBe("21.00");
		for (const tools of [saraTools, as(mega.tokens.access_token)]) expect((await tools.call("get_report_status", { run_id })).isError).toBe(true);

		// Who approves: not a member, not its maker, not another company's admin.
		expect((await saraTools.call("approve_report", { run_id })).content[0]!.text).toContain("only a company admin");
		expect((await aliTools.call("approve_report", { run_id })).content[0]!.text).toContain("Another admin must approve it");
		expect((await as(mega.tokens.access_token).call("approve_report", { run_id })).isError).toBe(true);

		// A new order: the snapshot stays, and the admin has to choose.
		await withClient(OWNER_URL, async (owner) => {
			await owner.query("INSERT INTO staging.orders (org_id, order_no, order_date, customer_name, ship_to_city) VALUES ($1, 'SO-1500', '2026-12-31', 'Shared Shop', $2)", [ali.orgId, MARK]);
			await owner.query("INSERT INTO staging.order_items (org_id, order_no, line_no, product_name, unit_price, quantity) VALUES ($1, 'SO-1500', 1, 'Rice', 100, 1)", [ali.orgId]);
		});
		try {
			const asked = await omarTools.call("approve_report", { run_id });
			expect(asked.structuredContent).toEqual({ run_id, result: "sales_changed", snapshot_revenue: "21.00", revenue_now: "121.00" });
			expect(await look()).toMatchObject({ status: "awaiting_approval", outdated: true, revenue_now: "121.00", report: { revenue: "21.00" } });

			const approved = await omarTools.call("approve_report", { run_id, accept_outdated: true });
			expect(approved.structuredContent.result).toBe("approval_sent");
			// Without this, ChatGPT looked too early and told the user that an admin still had to approve.
			expect(approved.content[0]!.text).toContain("takes a few seconds");
			await statusIs(look, "published");
			// Now the colleague sees it too, and another company still doesn't.
			expect(await look(saraTools)).toMatchObject({ label: "Published", finished: true, outdated: true, self_approved: false, report: { revenue: "21.00" } });
			expect((await as(mega.tokens.access_token).call("get_report_status", { run_id })).isError).toBe(true);
			expect((await omarTools.call("approve_report", { run_id })).content[0]!.text).toContain("'published'");
		} finally {
			await withClient(OWNER_URL, async (owner) => {
				await owner.query("DELETE FROM staging.order_items WHERE org_id = $1 AND order_no = 'SO-1500'", [ali.orgId]);
				await owner.query("DELETE FROM staging.orders WHERE org_id = $1 AND order_no = 'SO-1500'", [ali.orgId]);
			});
		}
		expect((await aliTools.call("start_sales_report", { year: 2001 })).content[0]!.text).toContain("no sales in 2001");
	});

	it("the only admin may approve their own report, and it is marked", async () => {
		const tools = as(mega.tokens.access_token);
		const { run_id } = (await tools.call("start_sales_report", { year: 2026 })).structuredContent;
		const look = async () => (await tools.call("get_report_status", { run_id })).structuredContent;
		await statusIs(look, "awaiting_approval");
		expect((await tools.call("approve_report", { run_id })).content[0]!.text).toContain("self-approved");
		await statusIs(look, "published");
		expect(await look()).toMatchObject({ self_approved: true, outdated: false, report: { revenue: "1555.00" } });
	});

	it("a step that fails is tried again, and the report is still right", async () => {
		const { run, start, report } = await prepare();
		await using _ = run;
		await run.modify(async (m) => {
			await m.disableRetryDelays();
			await m.mockStepError({ name: STEPS.page(1) }, new Error("database asleep"), 2);
			await m.mockStepError({ name: STEPS.draft }, new Error("database asleep"), 1);
		});
		await start();
		await statusIs(report, "awaiting_approval");
		expect(await report()).toMatchObject({ revenue: "21.00", orders: 2 });
	});

	it("a step that never works ends the report as failed, not busy for ever", async () => {
		const { run, start, report } = await prepare();
		await using _ = run;
		await run.modify(async (m) => {
			await m.disableRetryDelays();
			await m.mockStepError({ name: STEPS.page(1) }, new Error("database gone"));
		});
		await start();
		await run.waitForStatus("errored");
		expect(await report()).toMatchObject({ status: "failed", totals: null, reason: expect.stringContaining("Nothing was published") });
	});

	it("nobody approves for 7 days: the report expires", async () => {
		const { run, start, report, runId } = await prepare();
		await using _ = run;
		await run.modify((m) => m.forceEventTimeout({ name: STEPS.wait }));
		await start();
		await run.waitForStatus("complete");
		expect(await report()).toMatchObject({ status: "expired", reason: expect.stringContaining("within 7 days") });
		expect((await as(omarToken).call("approve_report", { run_id: runId })).content[0]!.text).toContain("'expired'");
	});

	// The publish step fails once, so it waits 10 seconds. The person loses their right meanwhile.
	it.each([
		["the approver is demoted", /no longer an admin/, () => setRole(ali.orgId, omar.userId, "member"), () => setRole(ali.orgId, omar.userId, "admin")],
		["the approver is removed", /approved this report is no longer in this company/, () => removeMember(ali.orgId, omar.userId), () => addMember(ali.orgId, omar.userId, "admin")],
		["the starter is removed", /started this report is no longer in this company/, () => removeMember(ali.orgId, sara.userId), () => addMember(ali.orgId, sara.userId, "member")],
	] as const)("between approval and publishing, %s: the report is not published", async (_name, says, lose, giveBack) => {
		const { run, start, report, runId } = await prepare(sara);
		await using _ = run;
		await run.modify((m) => m.mockStepError({ name: STEPS.publish }, new Error("database asleep"), 1));
		await start();
		await statusIs(report, "awaiting_approval");
		expect((await as(omarToken).call("approve_report", { run_id: runId })).structuredContent.result).toBe("approval_sent");
		await lose();
		try {
			await run.waitForStatus("complete");
			expect(await report()).toMatchObject({ status: "refused", reason: expect.stringMatching(says) });
		} finally {
			await giveBack();
		}
	});

	it("a run can't reach another company, whatever its parameters say", async () => {
		const mine = await prepare();
		await using _ = mine.run;
		// Mega's name on Ali's run: the run's own ID doesn't fit.
		const forged: ReportParams = { envelope: { orgId: mega.orgId, userId: mega.userId, requestId: "t" }, runId: mine.runId, year: 2026, toYear: 2026 };
		await env.SALES_REPORTS.create({ id: mine.id, params: forged });
		await mine.run.waitForStatus("errored");
		// Ali's report ID under Mega's own name: no such report there, so nothing is touched.
		const theirs = tenantRunId(mega, mine.runId);
		await using other = await introspectWorkflowInstance(env.SALES_REPORTS, theirs);
		await env.SALES_REPORTS.create({ id: theirs, params: forged });
		await other.waitForStatus("complete");
		expect(await other.getOutput()).toEqual({ status: "ignored" });
		expect((await mine.report()).status).toBe("running");
	});

	it("an approval event that names a stranger publishes nothing", async () => {
		const { run, start, report, id } = await prepare();
		await using _ = run;
		await start();
		await statusIs(report, "awaiting_approval");
		// Mega is an admin, but not here. The company comes from the run, not from the event.
		await (await env.SALES_REPORTS.get(id)).sendEvent({ type: APPROVAL_EVENT, payload: { approver: { orgId: mega.orgId, userId: mega.userId, requestId: "t" }, acceptOutdated: false } });
		await run.waitForStatus("complete");
		expect((await report()).status).toBe("refused");
	});

	it("gives the same totals in small pages as in one query", async () => {
		const sales = await salesOf(ali);
		await forTenant(sales, async (client) => {
			const pages: Page[] = [];
			let after: string | null = null;
			do {
				const page = await readPage(client, ali.orgId, { year: 2026, toYear: 2026 }, after, 1);
				pages.push(page);
				after = page.lastOrderNo;
			} while (after);
			expect(pages.length).toBeGreaterThan(2);
			const draft = addUp(pages);
			const whole = await salesTotals(client, ali.orgId, "month", { from: "2026-01-01", to: "2026-12-31" }, 24);
			expect({ orders: draft.orders, revenue: draft.revenue }).toEqual(whole.total);
			expect(draft.totals.months).toEqual(whole.rows.toReversed());
			expect(draft.fingerprint).toBe((await yearsNow(client, ali.orgId, { year: 2026, toYear: 2026 })).fingerprint);
		});
	});
});

import { introspectWorkflowInstance } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONFIRM_EVENT, type ReportParams } from "../../src/reports/params.ts";
import { startReport } from "../../src/reports/queries.ts";
import { STEPS } from "../../src/reports/workflow.ts";
import { reopenEnvelope } from "../../src/tenant/context.ts";
import { forTenant, openSales } from "../../src/tenant/database.ts";
import { tenantRunId } from "../../src/tenant/names.ts";
import { addMember, as, connect, mcpRequest, type Person, reconnect, removeMember, send, setDatabase, WITH_TASKS } from "../helpers.ts";
import { ENTERPRISE_OWNER_URL, hasDatabase, OWNER_URL, removeCompanies, seedCompany, withClient } from "./sales-db.ts";

// A sales report as an MCP task, from the handle to the result. The Workflow engine is the real one.
const MARK = "Task test city";
const SCOPES = "notes:read sales:write company:write offline_access";
const BOTH = [OWNER_URL, ENTERPRISE_OWNER_URL];
const YES = { confirm_large_report: { action: "accept", content: { confirm: true } } };
const NOT_FOUND = { code: -32602, message: "Task not found" };

describe.skipIf(!hasDatabase)("sales reports as tasks", () => {
	let omar: Person; // starts the reports. A normal member, as in the lesson
	let ali: Person; // the admin of the company
	let sara: Person; // a colleague
	let mega: Person; // an admin of another company, on its own database
	let omarApp: ReturnType<typeof as>;
	let aliApp: ReturnType<typeof as>;
	let saraApp: ReturnType<typeof as>;
	let megaApp: ReturnType<typeof as>;
	let omarToken: string;

	beforeAll(async () => {
		[ali, omar, sara, mega] = await Promise.all([connect("Ali", SCOPES), connect("Omar", SCOPES), connect("Sara", SCOPES), connect("Mega", SCOPES)]);
		await setDatabase(mega.orgId, "enterprise", "HYPERDRIVE_ENTERPRISE");
		await addMember(ali.orgId, omar.userId, "member");
		await addMember(ali.orgId, sara.userId, "member");
		const [omarAgain, saraAgain] = await Promise.all([omar, sara].map((person) => reconnect(person, SCOPES, ali.orgId)));
		omarToken = omarAgain!.access_token;
		[omarApp, aliApp, saraApp, megaApp] = [omarToken, ali.tokens.access_token, saraAgain!.access_token, mega.tokens.access_token].map((token) => as(token, WITH_TASKS)) as [typeof omarApp, typeof aliApp, typeof saraApp, typeof megaApp];
		await Promise.all(BOTH.map((url) => withClient(url, (owner) => removeCompanies(owner, MARK))));
		await Promise.all([
			withClient(OWNER_URL, (owner) => seedCompany(owner, ali.orgId, MARK, 10)),
			withClient(ENTERPRISE_OWNER_URL, (owner) => seedCompany(owner, mega.orgId, MARK, 777)),
		]);
	});
	afterAll(() => Promise.all(BOTH.map((url) => withClient(url, (owner) => removeCompanies(owner, MARK)))));

	const get = async (taskId: string, app = omarApp) => (await app.mcp("tasks/get", { taskId })).result;
	const reaches = (taskId: string, status: string) => expect.poll(async () => (await get(taskId)).status, { timeout: 45_000, interval: 500 }).toBe(status);
	const draftReady = (taskId: string) => expect.poll(async () => (await get(taskId)).statusMessage, { timeout: 45_000, interval: 500 }).toContain("Waiting for an admin");
	const start = async (args: Record<string, unknown> = { year: 2026 }) => (await omarApp.mcp("tools/call", { name: "generate_sales_report", arguments: args })).result;
	const runOf = (taskId: string) => introspectWorkflowInstance(env.SALES_REPORTS, tenantRunId(ali, taskId));

	/** Records a two-year report of Omar's, so that a test can prepare its run before it starts. */
	async function prepareLarge() {
		const sales = openSales(env, (await reopenEnvelope(env.AUTH_DB, { orgId: ali.orgId, userId: omar.userId, requestId: "test" }))!);
		const taskId = crypto.randomUUID();
		const params: ReportParams = { envelope: { orgId: ali.orgId, userId: omar.userId, requestId: "test" }, runId: taskId, year: 2025, toYear: 2026 };
		await forTenant(sales, (client) => startReport(client, sales, taskId, { year: 2025, toYear: 2026 }));
		return { taskId, run: await runOf(taskId), begin: () => env.SALES_REPORTS.create({ id: tenantRunId(ali, taskId), params }) };
	}

	it("gives a handle at once, waits for the admin, and completes only when it is published", async () => {
		const handle = await start();
		expect(handle).toMatchObject({ resultType: "task", status: "working", ttlMs: null, pollIntervalMs: 5_000 });
		expect(handle).not.toHaveProperty("structuredContent");
		const { taskId } = handle;

		await draftReady(taskId);
		const waiting = await get(taskId);
		expect(waiting).toMatchObject({ resultType: "complete", taskId, status: "working", pollIntervalMs: 60_000, createdAt: handle.createdAt });
		// No numbers leave through the task before an admin has approved them.
		expect(waiting).not.toHaveProperty("result");

		expect((await aliApp.sure("approve_report", { run_id: taskId })).structuredContent.result).toBe("approval_sent");
		await reaches(taskId, "completed");
		const { result } = await get(taskId);
		expect(result.structuredContent).toMatchObject({ run_id: taskId, label: "Published", report: { orders: 2, revenue: "21.00" } });
		// The fallback tool gives exactly the same.
		expect((await omarApp.call("get_report_status", { run_id: taskId })).structuredContent).toEqual(result.structuredContent);
		// A cancel that comes too late changes nothing.
		expect((await omarApp.mcp("tasks/cancel", { taskId })).error).toBeUndefined();
		expect((await get(taskId)).status).toBe("completed");
	});

	it("an app without Tasks gets a normal result, and follows it with get_report_status", async () => {
		const plain = as(omarToken);
		const { structuredContent } = await plain.call("generate_sales_report", { year: 2026 });
		expect(structuredContent).toMatchObject({ status: "running", year: 2026 });
		const look = async () => (await plain.call("get_report_status", { run_id: structuredContent.run_id })).structuredContent;
		await expect.poll(async () => (await look()).status, { timeout: 45_000, interval: 500 }).toBe("awaiting_approval");
		expect((await look()).progress).toEqual({ done: 2, total: 2 });
	});

	it("a task ID of another company, or a colleague's, looks like one that was never made", async () => {
		const { taskId } = await start();
		await draftReady(taskId);
		for (const app of [megaApp, saraApp]) {
			for (const id of [taskId, crypto.randomUUID(), tenantRunId(ali, taskId)]) {
				expect((await app.mcp("tasks/get", { taskId: id })).error).toEqual(NOT_FOUND);
				expect((await app.mcp("tasks/cancel", { taskId: id })).error).toEqual(NOT_FOUND);
				expect((await app.mcp("tasks/update", { taskId: id, inputResponses: YES })).error).toEqual(NOT_FOUND);
			}
			expect((await app.sure("cancel_report", { run_id: taskId })).isError).toBe(true);
		}
		// Nothing happened to it, and the admin may see it.
		expect((await get(taskId, aliApp)).status).toBe("working");
	});

	it.each([["the person who started it", "Omar", () => omarApp], ["an admin", "Ali", () => aliApp]] as const)("%s cancels: the Workflow run is terminated, and only the record stays", async (_who, name, app) => {
		const { taskId } = await start();
		await draftReady(taskId);
		expect((await app().mcp("tasks/cancel", { taskId })).result).toMatchObject({ resultType: "complete" });
		expect(await get(taskId)).toMatchObject({ status: "cancelled", statusMessage: `2026 report cancelled by ${name}.` });
		expect((await (await env.SALES_REPORTS.get(tenantRunId(ali, taskId))).status()).status).toBe("terminated");

		const left = (await aliApp.call("get_report_status", { run_id: taskId })).structuredContent;
		expect(left).toMatchObject({ status: "cancelled", finished: true, reason: `2026 report cancelled by ${name}.` });
		expect(left).not.toHaveProperty("report");
		expect((await aliApp.sure("approve_report", { run_id: taskId })).isError).toBe(true);
		expect((await saraApp.call("get_report_status", { run_id: taskId })).isError).toBe(true);
	});

	it("cancel_report does the same for an app without Tasks", async () => {
		const plain = as(omarToken);
		const { run_id } = (await plain.call("start_sales_report", { year: 2026 })).structuredContent;
		expect((await plain.sure("cancel_report", { run_id })).structuredContent).toEqual({ run_id, status: "cancelled" });
		expect((await plain.sure("cancel_report", { run_id })).content[0]!.text).toContain("already ended");
		expect((await (await env.SALES_REPORTS.get(tenantRunId(ali, run_id))).status()).status).toBe("terminated");
	});

	it("a report over more than a year asks the person who started it, and is built after a yes", async () => {
		const { taskId } = await start({ year: 2025, to_year: 2026 });
		await reaches(taskId, "input_required");
		const asked = await get(taskId);
		expect(asked.inputRequests.confirm_large_report).toMatchObject({ method: "elicitation/create", params: { mode: "form", message: expect.stringContaining("2025 to 2026 covers 2 order(s)") } });

		// The admin sees that it waits, but doesn't get the question and can't answer it.
		const seenByAli = await get(taskId, aliApp);
		expect(seenByAli.status).toBe("working");
		expect(seenByAli).not.toHaveProperty("inputRequests");
		expect((await aliApp.mcp("tasks/update", { taskId, inputResponses: YES })).error!.message).toContain("Only the person who started");
		// Another key, or a form that was closed without a choice, is no answer.
		for (const inputResponses of [{ other: YES.confirm_large_report }, { confirm_large_report: { action: "cancel" } }]) {
			expect((await omarApp.mcp("tasks/update", { taskId, inputResponses })).error).toBeUndefined();
		}
		expect((await get(taskId)).status).toBe("input_required");

		expect((await omarApp.mcp("tasks/update", { taskId, inputResponses: YES })).result).toMatchObject({ resultType: "complete" });
		await draftReady(taskId);
		expect((await omarApp.call("get_report_status", { run_id: taskId })).structuredContent).toMatchObject({ year: 2025, to_year: 2026, report: { revenue: "21.00" } });
	});

	it("a no ends the task without building anything", async () => {
		const { taskId } = await start({ year: 2025, to_year: 2026 });
		await reaches(taskId, "input_required");
		await omarApp.mcp("tasks/update", { taskId, inputResponses: { confirm_large_report: { action: "decline" } } });
		await reaches(taskId, "cancelled");
		expect((await get(taskId)).statusMessage).toContain("chose not to build it");
	});

	it("no answer for 24 hours cancels the task, and says why", async () => {
		const { taskId, run, begin } = await prepareLarge();
		await using _ = run;
		await run.modify((m) => m.forceEventTimeout({ name: STEPS.confirm }));
		await begin();
		await run.waitForStatus("complete");
		expect(await get(taskId)).toMatchObject({ status: "cancelled", statusMessage: expect.stringContaining("Timed out waiting for confirmation") });
	});

	// The step that checks the answer fails once, so it waits 10 seconds. Omar is removed meanwhile.
	it("the person is removed while the task waits: it is cancelled, whatever they answered", async () => {
		const { taskId, run, begin } = await prepareLarge();
		await using _ = run;
		await run.modify((m) => m.mockStepError({ name: STEPS.confirmed }, new Error("database asleep"), 1));
		await begin();
		await reaches(taskId, "input_required");
		await omarApp.mcp("tasks/update", { taskId, inputResponses: YES });
		await removeMember(ali.orgId, omar.userId);
		try {
			await run.waitForStatus("complete");
			expect(await get(taskId, aliApp)).toMatchObject({ status: "cancelled", statusMessage: expect.stringContaining("left the company") });
			// And with the old token, Omar can't reach the task at all.
			expect((await send(mcpRequest(omarToken, "tasks/get", { taskId }, WITH_TASKS))).status).toBe(403);
		} finally {
			await addMember(ali.orgId, omar.userId, "member");
		}
	});

	it("an answer that names somebody else builds nothing", async () => {
		const { taskId, run, begin } = await prepareLarge();
		await using _ = run;
		await begin();
		await reaches(taskId, "input_required");
		const payload = { from: { orgId: mega.orgId, userId: mega.userId, requestId: "t" }, build: true };
		await (await env.SALES_REPORTS.get(tenantRunId(ali, taskId))).sendEvent({ type: CONFIRM_EVENT, payload });
		await run.waitForStatus("complete");
		expect((await get(taskId)).status).toBe("cancelled");
	});

	it("a run that breaks gives a failed task with an error", async () => {
		const { taskId, run, begin } = await prepareLarge();
		await using _ = run;
		await run.modify(async (m) => {
			await m.disableRetryDelays();
			await m.mockStepError({ name: STEPS.count }, new Error("database gone"));
		});
		await begin();
		await run.waitForStatus("errored");
		expect(await get(taskId)).toMatchObject({ status: "failed", error: { code: -32603, message: expect.stringContaining("Nothing was published") } });
	});
});

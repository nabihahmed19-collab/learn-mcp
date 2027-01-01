import { CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, MissingRequiredClientCapabilityError, type McpServer, ProtocolError, ProtocolErrorCode, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { toolError } from "../errors.ts";
import type { Report } from "../reports/queries.ts";
import { isActive, type Reports, yearsText } from "../reports/runs.ts";
import { showReport } from "../reports/show.ts";
import type { Audit } from "../security/audit.ts";
import { markUntrusted } from "../security/text.ts";
import { checkWriteLimit, type UserState } from "../tenant/user-state.ts";

// The MCP Tasks extension: https://github.com/modelcontextprotocol/ext-tasks (version 2026-07-28).
// The SDK has no helper for the server's side yet, so its three methods are written out here.
// A task is one sales report: the task ID is the report's ID, and the work is its Workflow run.

const TASKS = "io.modelcontextprotocol/tasks";
/** Names the one question that a report can ask. A key is used once in a task's life. */
const QUESTION = "confirm_large_report";
/** How often an app should ask, in milliseconds. An approval can take days, so it asks less often then. */
const POLL = { working: 5_000, waiting: 60_000 };

type ClientAbilities = { extensions?: Record<string, unknown>; elicitation?: { form?: object; url?: object } };
/** What an app says about itself with every request. An app on the older protocol sends nothing here. */
const about = (ctx: ServerContext) => (ctx.mcpReq.envelope ?? {}) as Record<string, unknown>;
const abilities = (ctx: ServerContext) => (about(ctx)[CLIENT_CAPABILITIES_META_KEY] ?? {}) as ClientAbilities;
/** Only for the logs: an app can write any name here. */
export const appName = (ctx: ServerContext) => String((about(ctx)[CLIENT_INFO_META_KEY] as { name?: unknown } | undefined)?.name ?? "not given").slice(0, 60);
export const canTask = (ctx: ServerContext) => abilities(ctx).extensions?.[TASKS] !== undefined;
/** An empty "elicitation" means forms, for older apps. One with only "url" can't show a form. */
export const canShowForm = (ctx: ServerContext) => {
	const { elicitation } = abilities(ctx);
	return elicitation !== undefined && (elicitation.form !== undefined || elicitation.url === undefined);
};

/** The fields that every answer about a task has. */
function taskOf(report: Report, userId: string) {
	const mine = report.created_by === userId;
	const base = { taskId: report.run_id, createdAt: report.started_at, lastUpdatedAt: report.updated_at, ttlMs: null }; // null: a report's record is kept
	switch (report.status) {
		case "running":
			return { ...base, status: "working", statusMessage: `${report.current_step}.`, pollIntervalMs: POLL.working };
		case "awaiting_confirmation":
			// Only the person who started it gets the question. For an admin who looks, it is just waiting.
			return mine
				? { ...base, status: "input_required", statusMessage: "This report is large. Confirm it before it is built.", pollIntervalMs: POLL.working }
				: { ...base, status: "working", statusMessage: "Waiting for the person who started it to confirm a large report.", pollIntervalMs: POLL.waiting };
		case "awaiting_approval":
			// Not input_required: that would ask the person who started it, and an admin has to approve.
			return { ...base, status: "working", statusMessage: "The draft is ready. Waiting for an admin to approve it.", pollIntervalMs: POLL.waiting };
		case "published":
			return { ...base, status: "completed", statusMessage: "Approved and published." };
		case "failed":
			return { ...base, status: "failed", statusMessage: report.reason ?? "The report failed." };
		// Nobody approved it, or somebody lost the right to. It ended on purpose, without an error.
		case "refused":
		case "expired":
		case "cancelled":
			return { ...base, status: "cancelled", statusMessage: report.reason ?? "Cancelled." };
	}
}

/** The answer to tools/call that hands out the task instead of a result. */
export async function taskHandle(reports: Reports, runId: string) {
	const { report } = await reports.look(runId);
	if (!report) throw new Error("A report that was just started must exist.");
	return { resultType: "task", ...taskOf(report, reports.viewer.userId) };
}

const question = (report: Report) => ({
	[QUESTION]: {
		method: "elicitation/create",
		params: {
			mode: "form",
			message: `The sales report for ${yearsText(report)} covers ${report.orders_expected} order(s), which is more than one year. Build it?`,
			requestedSchema: {
				type: "object",
				properties: { confirm: { type: "boolean", title: "Yes, build this report", default: false } },
				required: ["confirm"],
			},
		},
	},
});

const byTask = z.object({ taskId: z.string().min(1).max(200) });
const formAnswer = z.object({ action: z.enum(["accept", "decline", "cancel"]), content: z.record(z.string(), z.unknown()).nullish() });

export function registerTasks(server: McpServer, reports: Reports, userState: UserState, audit: Audit): void {
	const { userId, isAdmin } = reports.viewer;
	server.server.registerCapabilities({ extensions: { [TASKS]: {} } });

	/** Every method starts here. An ID of another company, or one this person may not see, gets the same answer as one that was never made. */
	async function open(taskId: string, ctx: ServerContext) {
		if (!canTask(ctx)) throw new MissingRequiredClientCapabilityError({ requiredCapabilities: { extensions: { [TASKS]: {} } } });
		const found = z.uuid().safeParse(taskId).success ? await reports.look(taskId) : undefined;
		if (!found?.report) throw new ProtocolError(ProtocolErrorCode.InvalidParams, "Task not found");
		return { ...found, report: found.report };
	}
	/** Both methods that change something count as a write, like the write tools. */
	async function limit() {
		const refused = await checkWriteLimit(userState);
		if (refused) throw new ProtocolError(ProtocolErrorCode.InvalidRequest, refused.content[0]!.text);
	}

	server.server.setRequestHandler("tasks/get", { params: byTask }, async ({ taskId }, ctx) => {
		const { report, ...sales } = await open(taskId, ctx);
		const task = taskOf(report, userId);
		return {
			...task,
			...(task.status === "input_required" && { inputRequests: question(report) }),
			...(task.status === "completed" && { result: markUntrusted(showReport(report, sales, userId)) }),
			...(task.status === "failed" && { error: { code: ProtocolErrorCode.InternalError, message: task.statusMessage } }),
		};
	});

	server.server.setRequestHandler("tasks/update", { params: byTask }, async ({ taskId }, ctx) => {
		const { report } = await open(taskId, ctx);
		if (report.created_by !== userId) throw new ProtocolError(ProtocolErrorCode.InvalidParams, "Only the person who started this task can answer its question.");
		// The SDK takes inputResponses out of the parameters and puts it here. Other keys are ignored.
		const { data: answer } = formAnswer.safeParse(ctx.mcpReq.inputResponses?.[QUESTION]);
		// Nothing is open, or the person closed the form without choosing: the question stays as it is.
		if (report.status !== "awaiting_confirmation" || !answer || answer.action === "cancel") return {};
		await limit();
		audit({ tool: "tasks/update", outcome: "done", ms: 0, writes: true, input: { id: taskId } });
		await reports.answer(taskId, answer.action === "accept" && answer.content?.confirm === true);
		return {};
	});

	server.server.setRequestHandler("tasks/cancel", { params: byTask }, async ({ taskId }, ctx) => {
		const { report } = await open(taskId, ctx);
		// Too late is not an error: tasks/get shows how it ended.
		if (!isActive(report.status)) return {};
		if (report.created_by !== userId && !isAdmin) throw new ProtocolError(ProtocolErrorCode.InvalidParams, "Task not found");
		await limit();
		await reports.cancel(taskId, report);
		audit({ tool: "tasks/cancel", outcome: "done", ms: 0, writes: true, input: { id: taskId } });
		return {};
	});
}

/** For an app that can't show the question. */
export const cantAsk = () => toolError("A report over more than one year must be confirmed first, and this app can't show that question anywhere, so nothing was started. Offer the user one report for each year instead.");

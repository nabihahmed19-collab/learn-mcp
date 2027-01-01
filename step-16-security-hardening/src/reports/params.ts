import { z } from "zod";

const id = z.string().min(1);
const envelope = z.object({ orgId: id, userId: id, requestId: id });

/** What a run starts with. The company and the person are only in the envelope. */
export const paramsSchema = z
	.object({ envelope, runId: z.uuid(), year: z.int(), toYear: z.int() })
	.refine(({ year, toYear }) => toYear >= year);
export type ReportParams = z.infer<typeof paramsSchema>;

/** The answer to "this report is large, build it?". Only tasks/update sends it. */
export const CONFIRM_EVENT = "report-confirmation";
export const confirmationSchema = z.object({ from: envelope, build: z.boolean() });
export type ConfirmationEvent = z.infer<typeof confirmationSchema>;

/** The event that the last step waits for. Only approve_report sends it. */
export const APPROVAL_EVENT = "report-approval";
export const approvalSchema = z.object({ approver: envelope, acceptOutdated: z.boolean() });
export type ApprovalEvent = z.infer<typeof approvalSchema>;

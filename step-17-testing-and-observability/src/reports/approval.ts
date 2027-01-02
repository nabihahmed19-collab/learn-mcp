import { countAdmins } from "../auth/companies.ts";
import { reopenEnvelope } from "../tenant/context.ts";
import type { TenantEnvelope } from "../tenant/names.ts";

export type Answer = { ok: true; selfApproved: boolean } | { ok: false; reason: string };

/**
 * May this person approve this report, right now? It is asked twice: when they approve, and again
 * in the Workflow just before publishing, because they can lose the right in between.
 *
 * Two people: whoever made a report may not sign it off. The exception is a company with one
 * admin, where nobody else could. Their report is marked as self-approved.
 */
export async function mayApprove(db: D1Database, approver: TenantEnvelope, createdBy: string): Promise<Answer> {
	const person = await reopenEnvelope(db, approver);
	if (!person) return { ok: false, reason: "The person who approved this report is no longer in this company, so it was not published." };
	if (person.role !== "admin") return { ok: false, reason: "The person who approved this report is no longer an admin of this company, so it was not published." };
	if (approver.userId !== createdBy) return { ok: true, selfApproved: false };
	if ((await countAdmins(db, approver.orgId)) > 1) return { ok: false, reason: "The person who made a report can't approve it while the company has another admin. Another admin must approve it." };
	return { ok: true, selfApproved: true };
}

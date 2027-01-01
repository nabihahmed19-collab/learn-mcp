import type { TenantContext } from "../tenant/context.ts";

// A scope is one named permission that a token carries. A person approves each one.
export const NOTES_READ = "notes:read";
export const NOTES_WRITE = "notes:write";
// Every member may record orders: phone orders are everyday work. See NOTES.md.
export const SALES_WRITE = "sales:write";
export const MEMBERS_READ = "members:read";
/** Changes to the company itself: its settings, its people and their roles. */
export const COMPANY_WRITE = "company:write";
/** Only an admin can use these, so a normal member is never asked to approve them. */
export const ADMIN_SCOPES = [MEMBERS_READ, COMPANY_WRITE];

/**
 * What an app is told to ask for at the first sign-in. Our decision: only reading.
 * Writing, and the member list, are asked for when a tool first needs them.
 */
export const FIRST_SCOPES = [NOTES_READ];

/** offline_access lets an app renew its token without a new sign-in. */
export const ALL_SCOPES = [NOTES_READ, NOTES_WRITE, SALES_WRITE, MEMBERS_READ, COMPANY_WRITE, "offline_access"];

/** Plain words for the consent page. */
export const SCOPE_LABELS: Record<string, string> = {
	[NOTES_READ]: "Read your notes and your company's sales data and policies",
	[NOTES_WRITE]: "Save new notes and delete your notes",
	[SALES_WRITE]: "Record new orders, and start and cancel sales reports for your company",
	[MEMBERS_READ]: "See the list of people in your company",
	[COMPANY_WRITE]: "Change your company's settings, playbook and policy documents, approve sales reports, invite and remove people, and change their roles",
	offline_access: "Stay connected, so you don't have to sign in again each time",
};

// Every request needs notes:read. These tools need more. Each list is complete,
// because an app that asks again must ask for everything the call needs.
const TOOL_SCOPES: Record<string, string[]> = {
	create_note: [NOTES_READ, NOTES_WRITE],
	delete_note: [NOTES_READ, NOTES_WRITE],
	create_order: [NOTES_READ, SALES_WRITE],
	// A draft order becomes a real order, so it needs the same permission as create_order.
	add_to_draft: [NOTES_READ, SALES_WRITE],
	clear_draft: [NOTES_READ, SALES_WRITE],
	submit_draft: [NOTES_READ, SALES_WRITE],
	// Only an admin may import, which the tool checks itself. The permission is the one for orders.
	bulk_import_orders: [NOTES_READ, SALES_WRITE],
	// Every member may start a report. Only an admin approves one, so that is a company permission.
	generate_sales_report: [NOTES_READ, SALES_WRITE],
	start_sales_report: [NOTES_READ, SALES_WRITE],
	cancel_report: [NOTES_READ, SALES_WRITE],
	approve_report: [NOTES_READ, COMPANY_WRITE],
	list_company_members: [NOTES_READ, MEMBERS_READ],
	update_company_settings: [NOTES_READ, COMPANY_WRITE],
	update_company_playbook: [NOTES_READ, COMPANY_WRITE],
	add_policy_document: [NOTES_READ, COMPANY_WRITE],
	invite_member: [NOTES_READ, COMPANY_WRITE],
	change_member_role: [NOTES_READ, COMPANY_WRITE],
	remove_member: [NOTES_READ, COMPANY_WRITE],
};

/** The Tasks methods that change a report need what starting one needs. tasks/get only reads. */
export const scopesForMethod = (method: unknown): string[] => (method === "tasks/update" || method === "tasks/cancel" ? [NOTES_READ, SALES_WRITE] : FIRST_SCOPES);

/** The scopes one tool call needs, or just the basic one. */
export function scopesForTool(tool: string, tenant: TenantContext): string[] {
	const scopes = listedScopes(tool);
	// A member can't use an admin tool, whatever they approve. Asking them to approve more
	// would be pointless, so the call goes on and the tool explains the refusal.
	if (tenant.role !== "admin" && scopes.some((scope) => ADMIN_SCOPES.includes(scope))) return FIRST_SCOPES;
	return scopes;
}

const listedScopes = (tool: string) => (Object.hasOwn(TOOL_SCOPES, tool) ? TOOL_SCOPES[tool]! : FIRST_SCOPES);

/**
 * What to ask for when a call needs more: the new permissions AND the ones the person already
 * approved. A new token replaces the old one, so asking only for the new permission would
 * quietly take away an earlier one.
 */
export function scopesToAskFor(needed: string[], granted: Set<string>): string[] {
	return [NOTES_READ, NOTES_WRITE, SALES_WRITE, MEMBERS_READ, COMPANY_WRITE].filter((scope) => needed.includes(scope) || granted.has(scope));
}

/**
 * Tells an app, in the tool list, which permissions a tool needs. ChatGPT needs this before it
 * can ask for more. It is only a label: index.ts checks the real permissions on every call.
 */
export const scopeLabel = (tool: string) => ({ securitySchemes: [{ type: "oauth2", scopes: listedScopes(tool) }] });

import type { Caller } from "./caller.ts";

// A scope is one named permission that a token carries. A person approves each one.
export const NOTES_READ = "notes:read";
export const NOTES_WRITE = "notes:write";
// Every member may record orders: phone orders are everyday work. See NOTES.md.
export const SALES_WRITE = "sales:write";
export const MEMBERS_READ = "members:read";

/**
 * What an app is told to ask for at the first sign-in. Our decision: only reading.
 * Writing, and the member list, are asked for when a tool first needs them.
 */
export const FIRST_SCOPES = [NOTES_READ];

/** offline_access lets an app renew its token without a new sign-in. */
export const ALL_SCOPES = [NOTES_READ, NOTES_WRITE, SALES_WRITE, MEMBERS_READ, "offline_access"];

/** Plain words for the consent page. */
export const SCOPE_LABELS: Record<string, string> = {
	[NOTES_READ]: "Read your notes and your company's sales data",
	[NOTES_WRITE]: "Save new notes and delete your notes",
	[SALES_WRITE]: "Record new orders for your company",
	[MEMBERS_READ]: "See the list of people in your company",
	offline_access: "Stay connected, so you don't have to sign in again each time",
};

// Every request needs notes:read. These tools need more. Each list is complete,
// because an app that asks again must ask for everything the call needs.
const TOOL_SCOPES: Record<string, string[]> = {
	create_note: [NOTES_READ, NOTES_WRITE],
	delete_note: [NOTES_READ, NOTES_WRITE],
	create_order: [NOTES_READ, SALES_WRITE],
	list_company_members: [NOTES_READ, MEMBERS_READ],
};

/** The scopes one tool call needs, or just the basic one. */
export function scopesForTool(tool: string, caller: Caller): string[] {
	// A member can't use this tool, whatever they approve. Asking them to approve more
	// would be pointless, so the call goes on and the tool explains the refusal.
	if (tool === "list_company_members" && caller.role !== "admin") return FIRST_SCOPES;
	return listedScopes(tool);
}

const listedScopes = (tool: string) => (Object.hasOwn(TOOL_SCOPES, tool) ? TOOL_SCOPES[tool]! : FIRST_SCOPES);

/**
 * What to ask for when a call needs more: the new permissions AND the ones the person already
 * approved. A new token replaces the old one, so asking only for the new permission would
 * quietly take away an earlier one.
 */
export function scopesToAskFor(needed: string[], granted: Set<string>): string[] {
	return [NOTES_READ, NOTES_WRITE, SALES_WRITE, MEMBERS_READ].filter((scope) => needed.includes(scope) || granted.has(scope));
}

/**
 * Tells an app, in the tool list, which permissions a tool needs. ChatGPT needs this before it
 * can ask for more. It is only a label: index.ts checks the real permissions on every call.
 */
export const scopeLabel = (tool: string) => ({ securitySchemes: [{ type: "oauth2", scopes: listedScopes(tool) }] });

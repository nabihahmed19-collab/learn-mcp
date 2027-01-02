import { waitUntil } from "cloudflare:workers";
import type { TenantContext } from "../tenant/context.ts";
import { forTenant, type SalesData } from "../tenant/database.ts";

// Who did what, when, and how it ended. Two places:
// - a log line for every tool call, which Cloudflare keeps for some days
// - a row in staging.audit_log for every call that could change something, which stays

/** "asked" means that the server wanted a confirmation first, and did nothing. */
export type Outcome = "done" | "asked" | "refused" | "limited" | "failed";
type Call = { tool: string; outcome: Outcome; ms: number; writes: boolean; error?: string; input?: unknown; result?: { structuredContent?: unknown } };
export type Audit = (call: Call) => void;

/** The only values that are copied from a call: IDs that the server itself made. No names, no texts. */
const IDS = ["id", "run_id", "import_id", "order_no"] as const;
const ID = /^[A-Za-z0-9-]{1,64}$/;

function idIn(value: unknown): string | null {
	const fields = (value ?? {}) as Record<string, unknown>;
	for (const key of IDS) {
		const id = fields[key];
		if (typeof id === "string" && ID.test(id)) return id;
	}
	return null;
}

export function openAudit(sales: SalesData, tenant: TenantContext, db: D1Database): Audit {
	return ({ tool, outcome, ms, writes, error, input, result }) => {
		const target = idIn(result?.structuredContent) ?? idIn(input);
		console.log(JSON.stringify({ event: "tool_call", org: tenant.orgId, user: tenant.userId, role: tenant.role, tool, outcome, error: error ?? null, target, ms }));
		if (!writes) return;
		// In the background, so the person doesn't wait for it. If it fails, the line above still exists.
		waitUntil(
			(async () => {
				const person = outcome === "done" ? await personIn(db, result?.structuredContent) : null;
				await forTenant(sales, (client) => saveAudit(client, tenant, { tool, outcome, target: target ?? person }));
			})().catch(() => console.error(JSON.stringify({ event: "audit_not_saved", org: tenant.orgId, user: tenant.userId, tool, outcome, target }))),
		);
	};
}

export const saveAudit = (client: Parameters<Parameters<typeof forTenant>[1]>[0], { orgId, userId }: Pick<TenantContext, "orgId" | "userId">, call: { tool: string; outcome: Outcome; target: string | null }) =>
	client.query("INSERT INTO staging.audit_log (org_id, user_id, tool, outcome, target) VALUES ($1, $2, $3, $4, $5)", [orgId, userId, call.tool, call.outcome, call.target]);

/** For the tools about a person: their user ID instead of their email address. */
async function personIn(db: D1Database, result: unknown): Promise<string | null> {
	const { email } = (result ?? {}) as { email?: unknown };
	if (typeof email !== "string") return null;
	return (await db.prepare(`SELECT id FROM "user" WHERE email = ?`).bind(email).first<{ id: string }>())?.id ?? null;
}

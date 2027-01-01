import type { AuthInfo } from "@modelcontextprotocol/server";
import { COMPANY_CLAIM } from "../auth/auth.ts";
import { toRole, type Role } from "../auth/companies.ts";
import type { TenantEnvelope } from "./names.ts";

export type Tier = "shared" | "enterprise";

/**
 * Who is calling, and for which company. It is made once per request, here and nowhere else,
 * and handed to every tool and resource. No tool can choose it.
 */
export type TenantContext = {
	orgId: string;
	orgName: string;
	userId: string;
	role: Role;
	tier: Tier;
	/** The binding that leads to this company's database. Only the router (database.ts) reads it. */
	database: string;
};

/**
 * Turns the checked token into a tenant context. The token says which person and which company.
 * Everything else is read from the database on every request, so a removed member or a demoted
 * admin is stopped at the next call, even while the old token is still good.
 */
export async function resolveTenant(db: D1Database, claims: Record<string, unknown>): Promise<TenantContext | null> {
	const userId = claims.sub;
	const orgId = claims[COMPANY_CLAIM];
	if (typeof userId !== "string" || typeof orgId !== "string") return null;
	return findTenant(db, userId, orgId);
}

/**
 * For work that runs later: a queue message, a Workflow run, a task or an event. The envelope
 * only says who asked. The person may have left since then, so this looks again. Null means stop.
 */
export const reopenEnvelope = (db: D1Database, { userId, orgId }: TenantEnvelope) => findTenant(db, userId, orgId);

/**
 * A company without a person, for background work that must still record its outcome after the
 * person who started it has left. It gives no right to do anything: see imports/consumer.ts.
 */
export async function findCompany(db: D1Database, orgId: string): Promise<Pick<TenantContext, "orgId" | "tier" | "database"> | null> {
	const row = await db
		.prepare(`SELECT t.tier AS tier, t."database" AS "database" FROM "organization" o LEFT JOIN "tenants" t ON t.org_id = o.id WHERE o.id = ?`)
		.bind(orgId)
		.first<{ tier: Tier | null; database: string | null }>();
	return row && { orgId, tier: row.tier ?? "shared", database: row.database ?? "HYPERDRIVE" };
}

async function findTenant(db: D1Database, userId: string, orgId: string): Promise<TenantContext | null> {
	const row = await db
		.prepare(
			`SELECT o.name AS orgName, m.role AS role, t.tier AS tier, t."database" AS "database"
			 FROM "member" m
			 JOIN "organization" o ON o.id = m.organizationId
			 LEFT JOIN "tenants" t ON t.org_id = o.id
			 WHERE m.userId = ? AND m.organizationId = ?`,
		)
		.bind(userId, orgId)
		.first<{ orgName: string; role: string; tier: Tier | null; database: string | null }>();
	if (!row) return null;
	return { orgId, orgName: row.orgName, userId, role: toRole(row.role), tier: row.tier ?? "shared", database: row.database ?? "HYPERDRIVE" };
}

// The MCP library carries sign-in details to the tools in an AuthInfo object.
export const toAuthInfo = (tenant: TenantContext, claims: Record<string, unknown>): AuthInfo => ({
	// The token itself is left out, because no tool needs it.
	token: "",
	clientId: String(claims.azp ?? ""),
	scopes: String(claims.scope ?? "").split(" "),
	expiresAt: Number(claims.exp),
	extra: { tenant },
});

export function tenantFrom(authInfo: AuthInfo | undefined): TenantContext {
	const tenant = authInfo?.extra?.tenant as TenantContext | undefined;
	// index.ts always sets it. If that ever breaks, stop here and never guess a company.
	if (!tenant) throw new Error("No signed-in caller.");
	return tenant;
}

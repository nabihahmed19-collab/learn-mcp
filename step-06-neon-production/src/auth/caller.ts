import type { AuthInfo } from "@modelcontextprotocol/server";
import { COMPANY_CLAIM } from "./auth.ts";
import { findMembership, type Role } from "./companies.ts";

/** Who is calling. Tools get this from the server, never from their own input. */
export type Caller = { userId: string; orgId: string; orgName: string; role: Role };

/**
 * Turns the checked token into a caller. The token says which person and which company.
 * The role comes from the database on every request, so a change works from the next call,
 * even while an old token is still good. Returns null if the person has left the company.
 */
export async function findCaller(db: D1Database, claims: Record<string, unknown>): Promise<Caller | null> {
	const userId = claims.sub;
	const orgId = claims[COMPANY_CLAIM];
	if (typeof userId !== "string" || typeof orgId !== "string") return null;
	const membership = await findMembership(db, userId, orgId);
	return membership && { userId, ...membership };
}

// The MCP library carries sign-in details to the tools in an AuthInfo object.
export const toAuthInfo = (caller: Caller, claims: Record<string, unknown>): AuthInfo => ({
	// The token itself is left out, because no tool needs it.
	token: "",
	clientId: String(claims.azp ?? ""),
	scopes: String(claims.scope ?? "").split(" "),
	expiresAt: Number(claims.exp),
	extra: { caller },
});

export function callerFrom(authInfo: AuthInfo | undefined): Caller {
	const caller = authInfo?.extra?.caller as Caller | undefined;
	// index.ts always sets it. If that ever breaks, stop here and never guess a person.
	if (!caller) throw new Error("No signed-in caller.");
	return caller;
}

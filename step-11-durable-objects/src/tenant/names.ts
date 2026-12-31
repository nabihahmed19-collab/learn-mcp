import type { TenantContext } from "./context.ts";

// Every name that the server stores or sends starts with the company, and is made here.
// A name written by hand somewhere else is how two companies end up sharing an entry.

type Owner = Pick<TenantContext, "orgId" | "userId">;

/** A part with ":" in it could pretend to be two parts, and so reach another company's key. */
function safe(part: string): string {
	if (part === "" || part.includes(":")) throw new Error("A key part can't be empty or contain ':'.");
	return part;
}

/** A Workers KV key, such as org:<company>:settings. */
export const tenantKey = (ctx: Pick<Owner, "orgId">, ...parts: [string, ...string[]]) => ["org", ctx.orgId, ...parts].map(safe).join(":");

/** A Durable Object's name: one object for one person in one company (from step 11). */
export const tenantObjectName = (ctx: Owner) => tenantKey(ctx, "user", ctx.userId);

/**
 * What every queue message, Workflow run, task and event will carry (from step 12). There is no
 * role in it on purpose: a role can change before the work runs. reopenEnvelope() reads it again.
 */
export type TenantEnvelope = { orgId: string; userId: string; requestId: string };

export const toEnvelope = (ctx: Owner, requestId: string): TenantEnvelope => ({ orgId: ctx.orgId, userId: ctx.userId, requestId });

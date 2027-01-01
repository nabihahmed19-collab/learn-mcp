import { exports } from "cloudflare:workers";
import { writeLimited } from "../errors.ts";
import type { TenantContext } from "./context.ts";
import { tenantObjectName } from "./names.ts";

/**
 * This caller's own Durable Object: a draft order and a write-rate limit. Named only from the
 * verified company and user IDs, never from anything a tool receives as input (see names.ts), so
 * nobody can reach another person's draft or limit by naming it.
 *
 * `exports.UserState` is this same Worker's own export (declared in cloudflare.config.ts), not a
 * binding to another Worker: it needs no env entry, only the `exports` entry.
 */
export function openUserState(tenant: Pick<TenantContext, "orgId" | "userId">) {
	const id = exports.UserState.idFromName(tenantObjectName(tenant));
	return exports.UserState.get(id);
}

export type UserState = ReturnType<typeof openUserState>;

/**
 * Called at the start of every write tool. Returns the refusal to return as-is when the caller
 * is over the limit, or undefined when the call may go ahead.
 */
export async function checkWriteLimit(userState: UserState) {
	const limit = await userState.recordWrite();
	return limit.ok ? undefined : writeLimited(limit.retryAfterSeconds);
}

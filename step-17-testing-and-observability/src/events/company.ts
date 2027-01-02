import { exports } from "cloudflare:workers";
import { tenantKey } from "../tenant/names.ts";

/**
 * The company's own events object: its recent events, its subscriptions and what still has to be
 * sent. Its name comes from the verified company ID, never from anything an app sends, so no
 * address, cursor or subscription ID can reach another company's object.
 */
export function openCompanyEvents({ orgId }: { orgId: string }) {
	return exports.CompanyEvents.get(exports.CompanyEvents.idFromName(tenantKey({ orgId }, "events")));
}
export type CompanyEvents = ReturnType<typeof openCompanyEvents>;

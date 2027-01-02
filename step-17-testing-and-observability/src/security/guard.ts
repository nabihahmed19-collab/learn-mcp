import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { toolError } from "../errors.ts";
import type { TenantContext } from "../tenant/context.ts";
import { tenantObjectName } from "../tenant/names.ts";
import { errorType, span } from "../telemetry.ts";
import type { Audit, Outcome } from "./audit.ts";
import { hasHiddenCharacters, markUntrusted } from "./text.ts";

/** These cost money on each call, because Workers AI reads the question. */
const USES_AI = new Set(["search_sales_policy", "find_products"]);

/** Their answers hold only our own words and the caller's own input. Every other tool is marked, also a new one. */
const OWN_WORDS = new Set([
	"describe_schema", "get_company_settings", "update_company_settings", "invite_member", "change_member_role", "remove_member",
	"bulk_import_orders", "start_sales_report", "generate_sales_report", "approve_report", "cancel_report",
]);

/**
 * Puts the same checks around every tool, in one place, so a new tool can't miss one. It runs
 * before any tool is registered, and from then on registerTool() wraps each handler.
 */
export function guardTools(server: McpServer, tenant: TenantContext, audit: Audit, aiCalls: RateLimit): void {
	const register = server.registerTool.bind(server) as (name: string, config: object, handler: Handler) => unknown;
	type Handler = (...input: unknown[]) => Promise<CallToolResult>;

	const guarded = (name: string, config: { annotations?: { readOnlyHint?: boolean } }, handler: Handler) =>
		register(name, config, (...input) => span(`tool ${name}`, { tool: name, org: tenant.orgId }, async () => {
			const started = Date.now();
			const done = (outcome: Outcome, result?: CallToolResult, error?: string) =>
				audit({ tool: name, outcome, error, ms: Date.now() - started, writes: config.annotations?.readOnlyHint !== true, input: input[0], result });

			if (hasHiddenCharacters(input[0])) {
				done("refused");
				return toolError("The input has hidden or control characters, which can hide instructions. Nothing was done. Send plain text.");
			}
			if (USES_AI.has(name) && !(await aiCalls.limit({ key: tenantObjectName(tenant) })).success) {
				done("limited");
				return toolError("Too many searches in the last minute. Wait a minute and try again.");
			}
			try {
				const result = await handler(...input);
				done(outcomeOf(result), result);
				return OWN_WORDS.has(name) ? result : markUntrusted(result);
			} catch (error) {
				done("failed", undefined, errorType(error));
				throw error;
			}
		}));
	server.registerTool = guarded as unknown as McpServer["registerTool"];
}

function outcomeOf(result: CallToolResult): Outcome {
	if (result.isError) return "refused";
	const asked = (result as { resultType?: string }).resultType === "input_required" || (result.structuredContent as { confirmation?: unknown } | undefined)?.confirmation;
	return asked ? "asked" : "done";
}

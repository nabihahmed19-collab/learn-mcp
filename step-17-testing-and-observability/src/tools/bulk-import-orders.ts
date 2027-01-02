import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { scopeLabel } from "../auth/scopes.ts";
import { adminOnly, toolError } from "../errors.ts";
import { HEADER, MAX_BYTES, MAX_ROWS, readCsv } from "../imports/csv.ts";
import { type ImportMessage, toMessages } from "../imports/message.ts";
import { startImport, stopImport } from "../imports/queries.ts";
import { type Confirm, confirmable, confirmationToken } from "../security/confirm.ts";
import { span } from "../telemetry.ts";
import type { TenantContext } from "../tenant/context.ts";
import { forTenant, Refusal, type SalesData } from "../tenant/database.ts";
import { toEnvelope } from "../tenant/names.ts";
import { checkWriteLimit, type UserState } from "../tenant/user-state.ts";

const inputSchema = z.object({
	csv: z
		.string()
		.min(1)
		.max(MAX_BYTES)
		.describe(`The CSV text exactly as the user gave it, with the first line ${HEADER}. Dates are YYYY-MM-DD, and unit_price is the price paid at the time. Never correct, complete or leave out a row: the server reports the bad ones.`),
	confirmation_token: confirmationToken,
});

const outputSchema = confirmable({ import_id: z.string(), status: z.literal("running"), total_rows: z.number() });

export function registerBulkImportOrders(server: McpServer, ctx: SalesData, tenant: TenantContext, queue: Queue<ImportMessage>, userState: UserState, confirm: Confirm): void {
	server.registerTool(
		"bulk_import_orders",
		{
			title: "Import old orders from a CSV",
			description:
				`Import past orders from CSV text, for company admins only. One row is one order of one product, at most ${MAX_ROWS} rows. It answers at once with an import ID, and the rows are saved in the background: call get_import_status to see the result, and don't tell the user that the orders are saved before it says so. An order whose order_ref was imported before is skipped, so sending the same file again is safe. For a single new order, use create_order.`,
			inputSchema,
			outputSchema,
			_meta: scopeLabel("bulk_import_orders"),
			// It only adds. Each call records a new import, so it isn't marked idempotent, although
			// order_ref keeps a repeat from adding an order twice.
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		async ({ csv, confirmation_token }, call) => {
			if (tenant.role !== "admin") return adminOnly("import orders in bulk", tenant.role);
			try {
				const rows = readCsv(csv);
				const answer = await confirm(call, confirmation_token, {
					tool: "bulk_import_orders",
					args: { csv },
					question: `Add up to ${rows.length} old order(s) from this file to ${tenant.orgName}? No tool can remove them again.`,
					word: "import",
				});
				if (answer) return answer;
				const limited = await checkWriteLimit(userState);
				if (limited) return limited;
				const importId = crypto.randomUUID();
				// The import is recorded first, so the consumer always finds it.
				await forTenant(ctx, (client) => startImport(client, ctx, importId, rows.length));
				const messages = toMessages(toEnvelope(tenant, crypto.randomUUID()), importId, rows);
				try {
					await span("queue send imports", { org: tenant.orgId, messages: messages.length }, () => queue.sendBatch(messages.map((body) => ({ body }))));
				} catch {
					await forTenant(ctx, (client) => stopImport(client, ctx, importId, "failed", "The rows could not be put on the queue."));
					return toolError("The import could not be started, because the queue didn't accept the rows. Try again in a moment with the same file.");
				}
				return {
					content: [{ type: "text", text: `Import ${importId} has started: ${rows.length} row(s) are being saved in the background. Check it with get_import_status in about 10 seconds.` }],
					structuredContent: { import_id: importId, status: "running" as const, total_rows: rows.length },
				};
			} catch (error) {
				if (error instanceof Refusal) return toolError(error.message);
				throw error;
			}
		},
	);
}

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { scopeLabel } from "../auth/scopes.ts";
import { adminOnly } from "../errors.ts";
import { changeSettings, readSettings, type Settings, settingsSchema } from "../settings.ts";
import type { TenantContext } from "../tenant/context.ts";
import type { SalesData } from "../tenant/database.ts";
import { checkWriteLimit, type UserState } from "../tenant/user-state.ts";

const outputSchema = settingsSchema.extend({ company: z.string() });

const isRealDay = (value: string) => {
	const [month = 0, day = 0] = value.split("-").map(Number);
	// 2001 has no 29 February, which can't start a year because it isn't there every year.
	const date = new Date(Date.UTC(2001, month - 1, day));
	return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

const changeSchema = z
	.object({
		currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter code, such as PKR.").optional().describe("A three-letter currency code, such as PKR."),
		fiscal_year_start: z
			.string()
			.regex(/^\d{2}-\d{2}$/, "Use MM-DD, such as 07-01.")
			.refine(isRealDay, "This day does not exist in every year.")
			.optional()
			.describe("The first day of the sales year, as MM-DD, such as 07-01."),
		sales_threshold: z.number().min(0).max(100_000_000_000).optional().describe("The order total from which a sale counts as large."),
	})
	.refine((change) => Object.values(change).some((value) => value !== undefined), "Give at least one setting to change.");

const describeSettings = (company: string, settings: Settings) =>
	`Settings of ${company}:\n- Currency: ${settings.currency ?? "not set"}\n- Sales year starts on: ${settings.fiscal_year_start ?? "not set"}\n- Large sale from: ${settings.sales_threshold ?? "not set"}`;

export function registerCompanySettings(server: McpServer, kv: KVNamespace, sales: SalesData, tenant: TenantContext, userState: UserState): void {
	server.registerTool(
		"get_company_settings",
		{
			title: "Show the company's settings",
			description:
				"Show this company's currency, the first day of its sales year, and the total from which a sale counts as large. Use this before you write an amount with a currency, or work with a sales year. A setting that is null is not set: say so, and don't guess it.",
			inputSchema: z.object({}),
			outputSchema,
			_meta: scopeLabel("get_company_settings"),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async () => {
			const settings = await readSettings(kv, sales);
			return { content: [{ type: "text", text: describeSettings(tenant.orgName, settings) }], structuredContent: { company: tenant.orgName, ...settings } };
		},
	);

	server.registerTool(
		"update_company_settings",
		{
			title: "Change the company's settings",
			description:
				"Change this company's currency, the first day of its sales year, or its large-sale total. It changes them for everybody in the company, and only a company admin may do it. Give only the settings that the user asked to change: the others stay as they are.",
			inputSchema: changeSchema,
			outputSchema,
			_meta: scopeLabel("update_company_settings"),
			// It replaces an old value. The same call twice gives the same result.
			annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
		},
		async (change) => {
			if (tenant.role !== "admin") return adminOnly("change the company's settings", tenant.role);
			const limited = await checkWriteLimit(userState);
			if (limited) return limited;
			const settings = await changeSettings(kv, sales, change);
			return { content: [{ type: "text", text: `Saved. ${describeSettings(tenant.orgName, settings)}` }], structuredContent: { company: tenant.orgName, ...settings } };
		},
	);
}

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { listMemberships } from "../auth/companies.ts";
import { scopeLabel } from "../auth/scopes.ts";
import type { TenantContext } from "../tenant/context.ts";

const outputSchema = z.object({
	companies: z.array(z.object({ name: z.string(), role: z.enum(["admin", "member"]), current: z.boolean() })),
});

export function registerListMyCompanies(server: McpServer, db: D1Database, tenant: TenantContext): void {
	server.registerTool(
		"list_my_companies",
		{
			title: "List my companies",
			description:
				"List the companies that the signed-in user belongs to, their role in each, and which one this connection works in. Use this when the user asks which company they are in, or wants to work in another one. No tool can switch the company: the user must disconnect and connect this server again, and pick the other company.",
			inputSchema: z.object({}),
			outputSchema,
			_meta: scopeLabel("list_my_companies"),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async () => {
			const companies = (await listMemberships(db, tenant.userId)).map(({ orgId, orgName, role }) => ({ name: orgName, role, current: orgId === tenant.orgId }));
			const lines = companies.map((company) => `- ${company.name} (${company.role})${company.current ? ", this connection" : ""}`);
			const text = `${lines.join("\n")}\nThis connection works in ${tenant.orgName} only. To work in another company, disconnect this server, connect it again, and pick that company.`;
			return { content: [{ type: "text", text }], structuredContent: { companies } };
		},
	);
}

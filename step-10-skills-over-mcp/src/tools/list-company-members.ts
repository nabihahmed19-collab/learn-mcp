import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantContext } from "../tenant/context.ts";
import { listCompanyMembers, MEMBERS_MAX } from "../auth/companies.ts";
import { toolError } from "../errors.ts";
import { scopeLabel } from "../auth/scopes.ts";

const outputSchema = z.object({
	company: z.string(),
	members: z.array(z.object({ name: z.string(), email: z.string(), role: z.enum(["admin", "member"]) })),
});

export function registerListCompanyMembers(server: McpServer, db: D1Database, tenant: TenantContext): void {
	server.registerTool(
		"list_company_members",
		{
			title: "List the people in the company",
			description: `List the people in the signed-in user's own company, with each person's name, email and role (at most ${MEMBERS_MAX}). Use this when the user asks who is in their company or who its admins are. Only a company admin may use it. It can't show another company.`,
			// No company input: the company comes from the sign-in, so nobody can ask for another one.
			inputSchema: z.object({}),
			outputSchema,
			_meta: scopeLabel("list_company_members"),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async () => {
			if (tenant.role !== "admin") {
				return toolError(
					`Permission denied: only admins can view the company member list. Your current role is ${tenant.role}. Ask a company admin if you need this list.`,
				);
			}
			const members = await listCompanyMembers(db, tenant.orgId);
			const lines = members.map((member) => `- ${member.name} (${member.email}), ${member.role}`);
			return {
				content: [{ type: "text", text: `${members.length} person(s) in ${tenant.orgName}:\n${lines.join("\n")}` }],
				structuredContent: { company: tenant.orgName, members },
			};
		},
	);
}

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Auth } from "../auth/auth.ts";
import { changeRole, findMember, INVITE_HOURS, inviteMember, removeMember } from "../auth/members.ts";
import { scopeLabel } from "../auth/scopes.ts";
import { type Confirm, confirmable, confirmationToken } from "../security/confirm.ts";
import { adminOnly, toolError } from "../errors.ts";
import { openCompanyEvents } from "../events/company.ts";
import type { TenantContext } from "../tenant/context.ts";
import { Refusal } from "../tenant/database.ts";
import { checkWriteLimit, type UserState } from "../tenant/user-state.ts";

const email = z.email().max(254);
const role = z.enum(["admin", "member"]);

/** A refusal is a normal answer that the model can read. Anything else is a real error. */
const orRefuse = (error: unknown) => {
	if (error instanceof Refusal) return toolError(error.message);
	throw error;
};

export function registerMemberTools(server: McpServer, auth: () => Auth, db: D1Database, baseURL: string, tenant: TenantContext, userState: UserState, confirm: Confirm): void {
	server.registerTool(
		"invite_member",
		{
			title: "Invite a person to the company",
			description: `Invite one person to this company by email, as a member or an admin. Only a company admin may do it. The server sends no email: the answer has a one-time code, which the user must give to that person directly. The code works once, for that email only, and for ${INVITE_HOURS} hours. A new invitation to the same email replaces the old one. Invite as an admin only when the user clearly asks for it.`,
			inputSchema: z.object({
				email: email.describe("The email address of the person to invite, as the user gave it."),
				role: role.default("member").describe("'member' (the default) or 'admin', who can manage people and settings."),
			}),
			outputSchema: z.object({ email: z.string(), role, code: z.string(), join_page: z.string(), expires_at: z.string() }),
			_meta: scopeLabel("invite_member"),
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		async (input) => {
			if (tenant.role !== "admin") return adminOnly("invite people", tenant.role);
			const limited = await checkWriteLimit(userState);
			if (limited) return limited;
			try {
				const { code, expiresAt, ...invited } = await inviteMember(auth(), db, tenant, input);
				const join_page = `${baseURL}/join`;
				const text = `Invited ${invited.email} to ${tenant.orgName} as ${invited.role}. No email was sent. Give this person the page and the code yourself, in a private message:\nPage: ${join_page}\nCode: ${code}\nThey must sign in there with ${invited.email}. The code works once, until ${expiresAt}.`;
				return { content: [{ type: "text", text }], structuredContent: { ...invited, code, join_page, expires_at: expiresAt } };
			} catch (error) {
				return orRefuse(error);
			}
		},
	);

	server.registerTool(
		"change_member_role",
		{
			title: "Change a person's role",
			description:
				"Make a person in this company an admin or a normal member. Only a company admin may do it. It works from that person's next call. The last admin can't be made a member.",
			inputSchema: z.object({ email: email.describe("The email address of a person in this company. See list_company_members."), role, confirmation_token: confirmationToken }),
			outputSchema: confirmable({ email: z.string(), role }),
			_meta: scopeLabel("change_member_role"),
			annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
		},
		async ({ confirmation_token, ...input }, ctx) => {
			if (tenant.role !== "admin") return adminOnly("change roles", tenant.role);
			try {
				const person = await findMember(db, tenant, input.email);
				const answer = await confirm(ctx, confirmation_token, {
					tool: "change_member_role",
					args: input,
					question: input.role === "admin"
						? `Make ${person.email} an admin of ${tenant.orgName}? They are ${person.role} now. An admin can invite and remove people, also you, and approve reports.`
						: `Make ${person.email} a normal member of ${tenant.orgName}? They are ${person.role} now, and lose the rights of an admin at once.`,
					word: person.email,
				});
				if (answer) return answer;
				const limited = await checkWriteLimit(userState);
				if (limited) return limited;
				const changed = await changeRole(db, tenant, input);
				return { content: [{ type: "text", text: `${changed.email} is now ${changed.role === "admin" ? "an admin" : "a member"} of ${tenant.orgName}.` }], structuredContent: changed };
			} catch (error) {
				return orRefuse(error);
			}
		},
	);

	server.registerTool(
		"remove_member",
		{
			title: "Remove a person from the company",
			description:
				"Remove one person from this company. Only a company admin may do it. They lose access at their next call, on every app. The orders they recorded stay. The last admin can't be removed.",
			inputSchema: z.object({ email: email.describe("The email address of a person in this company. See list_company_members."), confirmation_token: confirmationToken }),
			outputSchema: confirmable({ email: z.string(), removed: z.literal(true) }),
			_meta: scopeLabel("remove_member"),
			annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
		},
		async ({ confirmation_token, ...input }, ctx) => {
			if (tenant.role !== "admin") return adminOnly("remove people", tenant.role);
			try {
				const person = await findMember(db, tenant, input.email);
				const answer = await confirm(ctx, confirmation_token, {
					tool: "remove_member",
					args: input,
					question: `Remove ${person.email} (${person.role}) from ${tenant.orgName}? They lose access at once, and need a new invitation to come back. The orders they recorded stay.`,
					word: person.email,
				});
				if (answer) return answer;
				const limited = await checkWriteLimit(userState);
				if (limited) return limited;
				const { userId, ...removed } = await removeMember(db, tenant, input);
				// Their subscriptions end now. If this fails, the check before each send still stops them.
				await openCompanyEvents(tenant).endSubscriptionsOf(userId).catch(() => undefined);
				return { content: [{ type: "text", text: `${removed.email} was removed from ${tenant.orgName}, and has no access from now on.` }], structuredContent: { ...removed, removed: true as const } };
			} catch (error) {
				return orRefuse(error);
			}
		},
	);
}

import type { Auth } from "./auth.ts";
import { findMembership, type Role, toRole } from "./companies.ts";
import { Refusal } from "../tenant/database.ts";
import type { TenantContext } from "../tenant/context.ts";

// Inviting, joining, changing a role and removing. The tools have already checked that the caller
// is an admin. The company always comes from the tenant context, never from a tool's input.

export const INVITE_HOURS = 48;

const cleanEmail = (email: string) => email.trim().toLowerCase();

const hash = async (code: string) =>
	Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code))), (byte) => byte.toString(16).padStart(2, "0")).join("");

type Invitation = { id: string; organizationId: string; email: string; role: Role; status: string; expiresAt: Date; inviterId: string };

/**
 * Makes an invitation and its one-time code. The server sends no email, so the admin gives the
 * code to the person directly. Only the code's hash is stored, so a copy of the database can't
 * be used to join a company.
 */
export async function inviteMember(auth: Auth, db: D1Database, tenant: TenantContext, input: { email: string; role: Role }) {
	const email = cleanEmail(input.email);
	if (await memberByEmail(db, tenant.orgId, email)) throw new Refusal(`${email} is already in ${tenant.orgName}. Nothing was changed.`);

	const code = Array.from(crypto.getRandomValues(new Uint8Array(20)), (byte) => byte.toString(16).padStart(2, "0")).join("");
	const expiresAt = new Date(Date.now() + INVITE_HOURS * 3_600_000);
	const { adapter } = await auth.$context;
	// A new invitation replaces an older one, so only the newest code works.
	await adapter.updateMany({
		model: "invitation",
		where: [{ field: "organizationId", value: tenant.orgId }, { field: "email", value: email }, { field: "status", value: "pending" }],
		update: { status: "canceled" },
	});
	await adapter.create({
		model: "invitation",
		data: { organizationId: tenant.orgId, email, role: input.role, status: "pending", expiresAt, createdAt: new Date(), inviterId: tenant.userId, codeHash: await hash(code) },
	});
	return { email, role: input.role, code, expiresAt: expiresAt.toISOString() };
}

/**
 * Joins a company with a code. It needs two things that match: a signed-in account with the
 * invited email, and the code that the admin gave to that person. The answer is the same for
 * every failure, so nobody can use it to find out which invitations exist.
 */
export async function acceptInvitation(auth: Auth, db: D1Database, user: { id: string; email: string }, code: string): Promise<{ company: string; role: Role } | null> {
	const { adapter } = await auth.$context;
	const invitation = await adapter.findOne<Invitation>({
		model: "invitation",
		where: [{ field: "codeHash", value: await hash(code.trim()) }, { field: "email", value: cleanEmail(user.email) }, { field: "status", value: "pending" }],
	});
	if (!invitation || new Date(invitation.expiresAt).getTime() <= Date.now()) return null;

	// An admin who was removed or demoted since then can't bring people in with an old code.
	const inviter = await findMembership(db, invitation.inviterId, invitation.organizationId);
	if (inviter?.role !== "admin") return null;
	if (await findMembership(db, user.id, invitation.organizationId)) return null;

	// Only one request can turn "pending" into "accepted", so a code works once.
	const claimed = await adapter.updateMany({
		model: "invitation",
		where: [{ field: "id", value: invitation.id }, { field: "status", value: "pending" }],
		update: { status: "accepted" },
	});
	if (claimed !== 1) return null;
	const role: Role = invitation.role === "admin" ? "admin" : "member";
	await adapter.create({ model: "member", data: { organizationId: invitation.organizationId, userId: user.id, role, createdAt: new Date() } });
	return { company: inviter.orgName, role };
}

// The next two are single SQL statements and not calls to Better Auth's adapter, because the
// check for the last admin and the change must happen together. As two steps, two admins who
// remove each other at the same moment could leave a company with nobody in charge.
const IS_ADMIN = (table: string) => `instr(',' || ${table}.role || ',', ',admin,') > 0`;
const ANOTHER_ADMIN = `(SELECT count(*) FROM "member" a WHERE a.organizationId = ?1 AND ${IS_ADMIN("a")}) > 1`;
const PERSON = `(SELECT id FROM "user" WHERE email = ?2)`;

/** The person loses access at their next call, because every request reads the membership again. */
export async function removeMember(db: D1Database, tenant: TenantContext, input: { email: string }) {
	const email = cleanEmail(input.email);
	const gone = await db
		.prepare(`DELETE FROM "member" WHERE organizationId = ?1 AND userId = ${PERSON} AND (NOT ${IS_ADMIN(`"member"`)} OR ${ANOTHER_ADMIN}) RETURNING userId`)
		.bind(tenant.orgId, email)
		.first<{ userId: string }>();
	if (!gone) throw await whyNot(db, tenant, email, "removed");
	return { email, userId: gone.userId };
}

export async function changeRole(db: D1Database, tenant: TenantContext, input: { email: string; role: Role }) {
	const email = cleanEmail(input.email);
	const { meta } = await db
		.prepare(
			`UPDATE "member" SET role = ?3 WHERE organizationId = ?1 AND userId = ${PERSON}
			 AND (?3 = 'admin' OR NOT ${IS_ADMIN(`"member"`)} OR ${ANOTHER_ADMIN})`,
		)
		.bind(tenant.orgId, email, input.role)
		.run();
	if (meta.changes === 0) throw await whyNot(db, tenant, email, "made a member");
	return { email, role: input.role };
}

/** For the question before a change. The same words for a stranger and for somebody in another company. */
export async function findMember(db: D1Database, tenant: TenantContext, email: string): Promise<{ name: string; email: string; role: Role }> {
	const found = await db
		.prepare(`SELECT u.name AS name, u.email AS email, m.role AS role FROM "member" m JOIN "user" u ON u.id = m.userId WHERE m.organizationId = ? AND u.email = ?`)
		.bind(tenant.orgId, cleanEmail(email))
		.first<{ name: string; email: string; role: string }>();
	if (!found) throw await whyNot(db, tenant, cleanEmail(email), "");
	return { ...found, role: toRole(found.role) };
}

const memberByEmail = (db: D1Database, orgId: string, email: string) =>
	db
		.prepare(`SELECT m.userId FROM "member" m JOIN "user" u ON u.id = m.userId WHERE m.organizationId = ? AND u.email = ?`)
		.bind(orgId, email)
		.first<{ userId: string }>();

async function whyNot(db: D1Database, tenant: TenantContext, email: string, change: string): Promise<Refusal> {
	// The same words for a stranger and for somebody in another company.
	if (!(await memberByEmail(db, tenant.orgId, email))) return new Refusal(`Nobody with the email ${email} is in ${tenant.orgName}. Nothing was changed.`);
	return new Refusal(
		`${email} is the only admin of ${tenant.orgName}, so they can't be ${change}: nobody could manage the company any more. Make another person an admin first with change_member_role. Nothing was changed.`,
	);
}

// Reads of Better Auth's own tables. A company is an "organization" there, and
// "member" holds one row for each person in each company, with their role.

export type Role = "admin" | "member";
export type Membership = { orgId: string; orgName: string; role: Role };

type Row = { orgId: string; orgName: string; role: string };

// Better Auth can store several roles as "admin,member". Anything that isn't
// clearly an admin counts as a member, the role with fewer rights.
export const toRole = (stored: string): Role => (stored.split(",").includes("admin") ? "admin" : "member");

const toMembership = (row: Row): Membership => ({ orgId: row.orgId, orgName: row.orgName, role: toRole(row.role) });

/** This person's place in this company right now, or null if they are not in it. */
export async function findMembership(db: D1Database, userId: string, orgId: string): Promise<Membership | null> {
	const row = await db
		.prepare(
			`SELECT o.id AS orgId, o.name AS orgName, m.role AS role
			 FROM "member" m JOIN "organization" o ON o.id = m.organizationId
			 WHERE m.userId = ? AND m.organizationId = ?`,
		)
		.bind(userId, orgId)
		.first<Row>();
	return row ? toMembership(row) : null;
}

export async function listMemberships(db: D1Database, userId: string): Promise<Membership[]> {
	const { results } = await db
		.prepare(
			`SELECT o.id AS orgId, o.name AS orgName, m.role AS role
			 FROM "member" m JOIN "organization" o ON o.id = m.organizationId
			 WHERE m.userId = ? ORDER BY m.createdAt, m.id`,
		)
		.bind(userId)
		.all<Row>();
	return results.map(toMembership);
}

/** How many admins a company has right now. With only one, nobody else can approve their work. */
export async function countAdmins(db: D1Database, orgId: string): Promise<number> {
	const { results } = await db.prepare(`SELECT role FROM "member" WHERE organizationId = ?`).bind(orgId).all<{ role: string }>();
	return results.filter((row) => toRole(row.role) === "admin").length;
}

/** A person's name, to write down who did something. */
export const personName = async (db: D1Database, userId: string) =>
	(await db.prepare(`SELECT name FROM "user" WHERE id = ?`).bind(userId).first<{ name: string }>())?.name ?? "a former member";

export const MEMBERS_MAX = 100;

export async function listCompanyMembers(db: D1Database, orgId: string) {
	const { results } = await db
		.prepare(
			`SELECT u.name AS name, u.email AS email, m.role AS role
			 FROM "member" m JOIN "user" u ON u.id = m.userId
			 WHERE m.organizationId = ? ORDER BY u.name, u.id LIMIT ?`,
		)
		.bind(orgId, MEMBERS_MAX)
		.all<{ name: string; email: string; role: string }>();
	return results.map((row) => ({ ...row, role: toRole(row.role) }));
}

/**
 * Makes sure that a person belongs to a company, and returns the one to start with.
 * At the first sign-in they get a personal company, where they are the admin.
 * The two rows are written together, so there is never a company without its person.
 */
export async function ensureCompany(db: D1Database, user: { id: string; name: string }): Promise<string> {
	const existing = await listMemberships(db, user.id);
	if (existing[0]) return existing[0].orgId;

	const orgId = crypto.randomUUID();
	const now = new Date().toISOString();
	try {
		await db.batch([
			// The slug is unique, so two sign-ins at the same moment can't make two companies.
			db
				.prepare(`INSERT INTO "organization" (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`)
				.bind(orgId, `${user.name}'s company`, `personal-${user.id}`, now),
			db
				.prepare(`INSERT INTO "member" (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, 'admin', ?)`)
				.bind(crypto.randomUUID(), orgId, user.id, now),
		]);
		return orgId;
	} catch (error) {
		const [made] = await listMemberships(db, user.id);
		if (made) return made.orgId;
		throw error;
	}
}

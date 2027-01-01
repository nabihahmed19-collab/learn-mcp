import type { McpServer } from "@modelcontextprotocol/server";
import { type Skill, skillEntry, SkillsExtension, type SkillSource } from "@modelcontextprotocol/server/ext/skills";
import { loadSettings } from "../settings.ts";
import type { TenantContext } from "../tenant/context.ts";
import { forTenant, type SalesData } from "../tenant/database.ts";
import { loadPlaybook, renderPlaybook } from "./playbook.ts";
import monthlySalesReview from "./monthly-sales-review/SKILL.md?raw";

const uriOf = (name: string) => `skill://${name}/SKILL.md`;
export const REVIEW_URI = uriOf("monthly-sales-review");
// The same address for every company. What is behind it depends on who asks, and never on the
// address, so there is no company ID here to guess or to change.
export const PLAYBOOK_URI = uriOf("company-playbook");

type Served = { skill: Skill; text: string };
const serve = async (name: string, text: string): Promise<Served> => ({
	// The digest is made from the text itself, so any change to a playbook gives a new digest.
	// That is how an app sees new content and asks the user to approve the skill again.
	skill: await skillEntry(name, { "SKILL.md": text }),
	text,
});

/**
 * Which skills this caller may see. It is made for each request from the tenant context, so
 * "whose playbook?" is already decided before any address is looked at.
 */
function skillsFor(sales: SalesData, tenant: TenantContext): SkillSource {
	const review = () => serve("monthly-sales-review", monthlySalesReview);

	// A company that filled nothing in still gets the skill. It says "not set yet", so people know
	// that it exists and can ask an admin.
	const playbook = async (): Promise<Served> => {
		const { facts, currency } = await forTenant(sales, async (client) => ({
			facts: await loadPlaybook(client, sales.orgId),
			// Straight from the database, not from the copy in KV: an old currency would give an old digest.
			currency: (await loadSettings(client, sales.orgId)).currency,
		}));
		return serve("company-playbook", renderPlaybook(tenant.orgName, currency, facts));
	};

	const find = async (uri: string) => (uri === REVIEW_URI ? review() : uri === PLAYBOOK_URI ? playbook() : undefined);

	return {
		async list() {
			// With the database down, the shared skill is still listed. forTenant has logged the error.
			const [shared, own] = await Promise.all([review(), playbook().catch(() => undefined)]);
			return { skills: [shared, own].flatMap((one) => (one ? [one.skill] : [])) };
		},
		async get(uri) {
			return (await find(uri))?.skill;
		},
		async read(uri) {
			const found = await find(uri);
			return found && { text: found.text, mimeType: "text/markdown" };
		},
	};
}

/** Adds skills/list and skills/get to the server, and the skill files to resources/read. */
export function registerSkills(server: McpServer, sales: SalesData, tenant: TenantContext): void {
	new SkillsExtension({
		source: skillsFor(sales, tenant),
		// Private: no shared cache may give one company's answer to another. 0: ask again each time.
		// This is also the SDK's default. It is written out because the isolation depends on it.
		cacheHint: { ttlMs: 0, cacheScope: "private" },
		strict: true,
	}).attach(server);
}

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nearestPassages, savePolicyDocument } from "../../src/policies/queries.ts";
import { testEmbed } from "../../src/policies/test-embedder.ts";
import { DATABASES, hasDatabase, removeCompanies, setCompany, withClient } from "./sales-db.ts";

// search_sales_policy's own query, proved directly: company A's search must never return a
// passage that belongs to company B, even when B's rule is a closer match to the question.

const MARK = "Policy isolation test city";
const A = `policy-a-${crypto.randomUUID()}`;
const B = `policy-b-${crypto.randomUUID()}`;

async function seedPolicy(client: Awaited<ReturnType<typeof withClient<import("../../src/tenant/neon.ts").Client>>> extends never ? never : any, orgId: string, content: string) {
	await setCompany(client, orgId);
	await savePolicyDocument(client, orgId, "test", {
		document: "discounts",
		title: "Discount policy",
		passages: [{ line: 1, content }],
		vectors: [testEmbed(`Discount policy: ${content}`, 1024)],
	});
}

describe.skipIf(!hasDatabase).each(DATABASES)("policy search isolation in the $name database", ({ owner: OWNER_URL }) => {
	beforeAll(() =>
		withClient(OWNER_URL, async (client) => {
			await removeCompanies(client, MARK);
			await client.query("BEGIN");
			await seedPolicy(client, A, "1. A may give at most 5% off.");
			await seedPolicy(client, B, "1. A may give at most 5% off, and up to 40% for a loyal customer.");
			await client.query(
				"INSERT INTO staging.customers VALUES ($1, $2, $3), ($4, $5, $3)", [A, "marker", MARK, B, "marker2"]);
			await client.query("COMMIT");
		}),
	);
	afterAll(() => withClient(OWNER_URL, (client) => removeCompanies(client, MARK)));

	it("never returns the other company's passage, even when it scores higher", async () => {
		await withClient(OWNER_URL, async (client) => {
			const question = testEmbed("Discount policy: Can I give a loyal customer 40% off?", 1024);
			const forB = await nearestPassages(client, B, question);
			expect(forB.some((p) => p.text.includes("40%"))).toBe(true); // sanity: the embedder can find it

			const forA = await nearestPassages(client, A, question);
			expect(forA.every((p) => !p.text.includes("40%"))).toBe(true);
			expect(forA.every((p) => p.document === "discounts")).toBe(true);
		});
	});
});

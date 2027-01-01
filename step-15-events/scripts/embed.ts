// Loads the sample policies of both companies, and the embeddings of their product descriptions.
//   npm run embed                 the dev branches
//   npm run embed -- production   the production branches
// Running it again replaces what is there, so it is safe to repeat.
import { savePolicyDocument } from "../src/policies/queries.ts";
import { connectNeon } from "../src/tenant/neon.ts";
import { COMPANIES, loadPolicies, need, scriptEmbedder } from "./policies.ts";
import { ownerUrl, TARGETS } from "./target.ts";

const embedder = scriptEmbedder();
if (embedder.name === "test") throw new Error("Never load test embeddings into a real database.");

for (const { folder, target, orgId: variable } of COMPANIES) {
	const orgId = need(variable);
	const documents = await loadPolicies(folder, embedder);
	const client = await connectNeon(ownerUrl(TARGETS.find((one) => one.name === target)!));
	try {
		await client.query("BEGIN");
		await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
		for (const document of documents) {
			const { replaced } = await savePolicyDocument(client, orgId, "embed-script", document);
			console.log(`${folder}/${document.document}: ${document.passages.length} rule(s) ${replaced ? "replaced" : "added"}`);
		}
		const products = await client.query<{ name: string; description: string }>(
			"SELECT product_name AS name, description FROM staging.products WHERE org_id = $1 AND description IS NOT NULL ORDER BY 1", [orgId]);
		const vectors = await embedder.embed(products.rows.map((row) => row.description));
		for (const [index, { name }] of products.rows.entries()) {
			await client.query("UPDATE staging.products SET description_embedding = $3::vector WHERE org_id = $1 AND product_name = $2", [orgId, name, `[${vectors[index]!.join(",")}]`]);
		}
		await client.query("COMMIT");
		console.log(`${folder}: ${products.rows.length} product description(s)`);
	} catch (error) {
		await client.query("ROLLBACK").catch(() => undefined);
		console.error(`${folder}: NOTHING was changed. ${(error as Error).message}`);
		process.exitCode = 1;
	} finally {
		await client.end();
	}
}

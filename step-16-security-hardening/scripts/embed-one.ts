// One-off: load one company's real policies by its real org id.
//   node --env-file=.dev.vars --experimental-strip-types scripts/embed-one.ts <target> <orgId> <folder>
import { savePolicyDocument } from "../src/policies/queries.ts";
import { connectNeon } from "../src/tenant/neon.ts";
import { loadPolicies, scriptEmbedder } from "./policies.ts";
import { ownerUrl, production, TARGETS } from "./target.ts";

const [targetName, orgId, folder] = process.argv.slice(2).filter((arg) => arg !== "production");
if (!targetName || !orgId || !folder) throw new Error("Usage: embed-one.ts <shared|enterprise> <orgId> <folder>");

const embedder = scriptEmbedder();
if (embedder.name === "test") throw new Error("Never load test embeddings into a real database.");
const documents = await loadPolicies(folder, embedder);
const target = TARGETS.find((t) => t.name === targetName);
if (!target) throw new Error(`Unknown target: ${targetName}`);
const client = await connectNeon(ownerUrl(target));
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
	console.log(`${folder}: ${products.rows.length} product description(s), target=${targetName} production=${production}`);
} catch (error) {
	await client.query("ROLLBACK").catch(() => undefined);
	console.error(`NOTHING was changed. ${(error as Error).message}`);
	process.exitCode = 1;
} finally {
	await client.end();
}

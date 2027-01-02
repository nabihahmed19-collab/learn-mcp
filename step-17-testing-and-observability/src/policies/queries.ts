import type { Client } from "../tenant/neon.ts";
import { Refusal } from "../tenant/database.ts";
import type { Passage } from "./split.ts";

// Like the sales queries, each one filters on org_id itself, and row-level security is the second guard.

export const MOST_RESULTS = 3;

/** pgvector reads a vector as text: [0.1,0.2,...] */
const toSql = (vector: number[]) => `[${vector.join(",")}]`;

export type FoundPassage = { document: string; title: string; line: number; text: string; similarity: number };

/**
 * The company's nearest passages, best first. `<=>` is cosine distance: 0 is the same direction.
 * Similarity is 1 minus that. The caller drops what is below the threshold.
 */
export async function nearestPassages(client: Client, orgId: string, question: number[], limit = MOST_RESULTS): Promise<FoundPassage[]> {
	// If the vector index is used, it holds all companies' rows. This tells it to go on until
	// enough rows of this company are found, and not to stop at the first few of anybody's.
	await client.query("SELECT set_config('hnsw.iterative_scan', 'strict_order', true)");
	const { rows } = await client.query<FoundPassage>(
		`SELECT p.document_id AS document, d.title, p.line, p.content AS text, p.similarity
		 FROM (SELECT org_id, document_id, line, content, 1 - (embedding <=> $2::vector) AS similarity
			FROM staging.policy_passages WHERE org_id = $1 ORDER BY embedding <=> $2::vector LIMIT $3) p
		 JOIN staging.policy_documents d ON d.org_id = p.org_id AND d.document_id = p.document_id
		 ORDER BY p.similarity DESC, p.document_id, p.line`,
		[orgId, toSql(question), limit],
	);
	return rows;
}

export type FoundProduct = { product: string; category: string; description: string; price: string | null; similarity: number };

export async function nearestProducts(client: Client, orgId: string, need: number[], limit = MOST_RESULTS): Promise<FoundProduct[]> {
	const { rows } = await client.query<FoundProduct>(
		`SELECT product_name AS product, category, description, current_price::text AS price, 1 - (description_embedding <=> $2::vector) AS similarity
		 FROM staging.products
		 WHERE org_id = $1 AND description IS NOT NULL AND description_embedding IS NOT NULL
		 ORDER BY description_embedding <=> $2::vector, product_name LIMIT $3`,
		[orgId, toSql(need), limit],
	);
	return rows;
}

export type PolicyDocument = { document: string; title: string; passages: Passage[]; vectors: number[][] };

/** The document that a new one with this name would replace, or null. */
export async function policyTitle(client: Client, orgId: string, document: string): Promise<{ title: string; rules: number } | null> {
	const { rows } = await client.query<{ title: string; rules: number }>(
		`SELECT title, (SELECT count(*)::int FROM staging.policy_passages p WHERE p.org_id = $1 AND p.document_id = $2) AS rules
		 FROM staging.policy_documents WHERE org_id = $1 AND document_id = $2`, [orgId, document]);
	return rows[0] ?? null;
}

/** Saves a document in place of its previous version. Runs in one transaction, so a search never sees half of it. */
export async function savePolicyDocument(client: Client, orgId: string, userId: string, { document, title, passages, vectors }: PolicyDocument, mayReplace = true): Promise<{ replaced: boolean }> {
	// This also locks the document, so two admins who save it at once go one after the other.
	const saved = await client.query<{ replaced: boolean }>(
		`INSERT INTO staging.policy_documents (org_id, document_id, title, updated_by) VALUES ($1, $2, $3, $4)
		 ON CONFLICT (org_id, document_id) DO UPDATE SET title = excluded.title, updated_by = excluded.updated_by, updated_at = now()
		 RETURNING xmax <> 0 AS replaced`,
		[orgId, document, title, userId],
	);
	if (saved.rows[0]!.replaced && !mayReplace) throw new Refusal(`Somebody else saved a document named ${document} just now, so nothing was changed. Call the tool again to see what it would replace.`);
	await client.query("DELETE FROM staging.policy_passages WHERE org_id = $1 AND document_id = $2", [orgId, document]);
	await client.query(
		`INSERT INTO staging.policy_passages (org_id, document_id, line, content, embedding)
		 SELECT $1, $2, n.line, n.content, n.embedding::vector FROM unnest($3::int[], $4::text[], $5::text[]) AS n(line, content, embedding)`,
		[orgId, document, passages.map((p) => p.line), passages.map((p) => p.content), vectors.map(toSql)],
	);
	return { replaced: saved.rows[0]!.replaced };
}

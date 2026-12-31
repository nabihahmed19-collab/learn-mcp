import { testEmbed } from "./test-embedder.ts";

export const MODEL = "@cf/baai/bge-m3";
export const DIMENSIONS = 1024;
/** Workers AI takes up to 100 texts in one call. */
const BATCH = 100;

/**
 * Turns texts into vectors. The threshold belongs to the model: another model gives other numbers,
 * so a threshold tuned for one means nothing for the other.
 */
export type Embedder = { name: "workers-ai" | "test"; threshold: number; embed: (texts: string[]) => Promise<number[][]> };

/** The lowest similarity that counts as an answer. Chosen with `npm run eval:retrieval`. */
export const THRESHOLDS = { "workers-ai": 0.5, test: 0.2 };

/** Fails loudly on a wrong answer from the model. A bad vector would only show up as bad results. */
export function checkVectors(vectors: unknown, count: number): number[][] {
	if (!Array.isArray(vectors) || vectors.length !== count) throw new Error("The embeddings model gave the wrong number of vectors.");
	for (const vector of vectors) {
		if (!Array.isArray(vector) || vector.length !== DIMENSIONS || !vector.every(Number.isFinite)) {
			throw new Error(`An embedding must have ${DIMENSIONS} numbers.`);
		}
	}
	return vectors;
}

/** Splits the texts into batches and checks every answer. `run` calls the model. */
export async function embedAll(texts: string[], run: (batch: string[]) => Promise<unknown>): Promise<number[][]> {
	const vectors: number[][] = [];
	for (let start = 0; start < texts.length; start += BATCH) {
		const batch = texts.slice(start, start + BATCH);
		vectors.push(...checkVectors(await run(batch), batch.length));
	}
	return vectors;
}

export const testEmbedder: Embedder = {
	name: "test",
	threshold: THRESHOLDS.test,
	embed: (texts) => embedAll(texts, async (batch) => batch.map((text) => testEmbed(text, DIMENSIONS))),
};

/** The Worker's embedder. It reaches Workers AI through its binding, so there is no key to keep. */
export function createEmbedder(env: Pick<Env, "AI" | "EMBEDDER">): Embedder {
	// Env types this as the live value, but the tests replace it.
	if ((env.EMBEDDER as string) === "test") return testEmbedder;
	return {
		name: "workers-ai",
		threshold: THRESHOLDS["workers-ai"],
		embed: (texts) => embedAll(texts, async (batch) => ((await env.AI.run(MODEL, { text: batch })) as { data?: unknown }).data),
	};
}

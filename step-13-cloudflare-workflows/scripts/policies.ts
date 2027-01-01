// Shared by the embed and eval scripts: the sample policies, and an embedder for this computer.
import { readdir, readFile } from "node:fs/promises";
import { embedAll, type Embedder, MODEL, testEmbedder, THRESHOLDS } from "../src/policies/embedder.ts";
import type { PolicyDocument } from "../src/policies/queries.ts";
import { splitPolicy, textToEmbed } from "../src/policies/split.ts";

export const COMPANIES = [
	{ folder: "ali-traders", target: "shared", orgId: "ALI_ORG_ID" },
	{ folder: "megamart", target: "enterprise", orgId: "MEGA_ORG_ID" },
] as const;

export function need(name: string): string {
	const value = process.env[name];
	if (!value || value === "replace-me") {
		console.error(`${name} is missing. Add it to .dev.vars first.`);
		process.exit(1);
	}
	return value;
}

/**
 * The same model as the Worker's AI binding, reached with a token because a script has no binding.
 * It must be the same: each model has its own map of meanings, so a question from one model
 * compared with passages from another gives numbers that mean nothing.
 */
export function scriptEmbedder(): Embedder {
	if (process.env.EMBEDDER === "test") return testEmbedder;
	const url = `https://api.cloudflare.com/client/v4/accounts/${need("WORKERS_AI_ACCOUNT_ID")}/ai/run/${MODEL}`;
	const headers = { Authorization: `Bearer ${need("WORKERS_AI_API_TOKEN")}`, "Content-Type": "application/json" };
	return {
		name: "workers-ai",
		threshold: THRESHOLDS["workers-ai"],
		embed: (texts) =>
			embedAll(texts, async (text) => {
				const response = await fetch(url, { method: "POST", headers, body: JSON.stringify({ text }), signal: AbortSignal.timeout(30_000) });
				// 401 or 403 means that the token is wrong, or lacks the Workers AI permission.
				if (!response.ok) throw new Error(`Workers AI answered ${response.status}.`);
				return ((await response.json()) as { result?: { data?: unknown } }).result?.data;
			}),
	};
}

/** Reads one company's policy files, and embeds one passage per rule. */
export async function loadPolicies(folder: string, embedder: Embedder): Promise<PolicyDocument[]> {
	const files = (await readdir(`policies/${folder}`)).filter((file) => file.endsWith(".md")).sort();
	return Promise.all(
		files.map(async (file) => {
			const text = await readFile(`policies/${folder}/${file}`, "utf8");
			const title = /^# (.+)$/m.exec(text)?.[1]?.trim();
			if (!title) throw new Error(`${file} needs a title: a first line that starts with "# ".`);
			const passages = splitPolicy(text);
			return { document: file.slice(0, -3), title, passages, vectors: await embedder.embed(passages.map((p) => textToEmbed(title, p))) };
		}),
	);
}

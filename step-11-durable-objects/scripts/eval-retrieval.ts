// Measures the search with the fixed questions in evals/retrieval.json.
//   npm run eval:retrieval                 the real model
//   EMBEDDER=test npm run eval:retrieval   the test embedder, as CI does
// It uses the server's own query, as the server's own role. The policies go in under two made-up
// companies, inside a transaction that is always rolled back, so nothing stays in the database.
import { readFile } from "node:fs/promises";
import { nearestPassages, savePolicyDocument } from "../src/policies/queries.ts";
import { connectNeon } from "../src/tenant/neon.ts";
import { COMPANIES, loadPolicies, need, scriptEmbedder } from "./policies.ts";

type Question = { company: string; question: string; expect: "abstain" | { document: string; line: number } };
const questions = JSON.parse(await readFile("evals/retrieval.json", "utf8")) as Question[];
const baselines = JSON.parse(await readFile("evals/baseline.json", "utf8")) as Record<string, { found: number; abstained: number }>;

const embedder = scriptEmbedder();
const vectors = await embedder.embed(questions.map((one) => one.question));
const documents = await Promise.all(COMPANIES.map(({ folder }) => loadPolicies(folder, embedder)));

const client = await connectNeon(need("CONNECTOR_DATABASE_URL"));
let found = 0;
let abstained = 0;
try {
	await client.query("BEGIN");
	const setCompany = (id: string) => client.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
	const ids = new Map(COMPANIES.map(({ folder }) => [folder as string, `eval-${folder}-${crypto.randomUUID()}`]));
	for (const [index, { folder }] of COMPANIES.entries()) {
		await setCompany(ids.get(folder)!);
		for (const document of documents[index]!) await savePolicyDocument(client, ids.get(folder)!, "eval", document);
	}

	console.log(`\nEmbedder: ${embedder.name}, threshold ${embedder.threshold}\n`);
	for (const [index, { company, question, expect }] of questions.entries()) {
		const orgId = ids.get(company);
		if (!orgId) throw new Error(`Unknown company in the question set: ${company}`);
		await setCompany(orgId);
		const nearest = await nearestPassages(client, orgId, vectors[index]!);
		const kept = nearest.filter((p) => p.similarity >= embedder.threshold);
		const place = expect === "abstain" ? -1 : kept.findIndex((p) => p.document === expect.document && p.line === expect.line);
		const right = expect === "abstain" ? kept.length === 0 : place >= 0;
		if (right && expect === "abstain") abstained++;
		else if (right) found++;
		const wanted = expect === "abstain" ? "abstain" : `${expect.document}:${expect.line}${place >= 0 ? ` (place ${place + 1})` : ""}`;
		const scores = nearest.map((p) => `${p.document}:${p.line} ${p.similarity.toFixed(3)}`).join("  ");
		console.log(`${right ? "ok  " : "MISS"} ${company.padEnd(11)} ${wanted.padEnd(24)} ${question}\n       ${scores}`);
	}
} finally {
	await client.query("ROLLBACK").catch(() => undefined);
	await client.end();
}

const answerable = questions.filter((one) => one.expect !== "abstain").length;
console.log(`\nFound in the top three: ${found} of ${answerable}\nAbstained rightly:      ${abstained} of ${questions.length - answerable}`);

// The numbers may only go up. To accept a lower one, somebody must change this file on purpose.
const baseline = baselines[embedder.name];
if (!baseline) throw new Error(`evals/baseline.json has no numbers for ${embedder.name}.`);
if (found < baseline.found || abstained < baseline.abstained) {
	console.error(`\nWORSE than the baseline (${baseline.found} found, ${baseline.abstained} abstained).`);
	process.exitCode = 1;
}

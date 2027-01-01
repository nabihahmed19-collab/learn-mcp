import { describe, expect, it } from "vitest";
import { createEmbedder, DIMENSIONS, embedAll, testEmbedder } from "../src/policies/embedder.ts";
import { MAX_DOCUMENT, MAX_RULES, splitPolicy } from "../src/policies/split.ts";

const similarity = (a: number[], b: number[]) => a.reduce((sum, value, index) => sum + value * b[index]!, 0);

describe("splitting a policy", () => {
	it("makes one passage per rule, with the line it starts on", () => {
		expect(splitPolicy("# Returns\r\n\r\n1. First rule.\r\n2. Second rule.\r\n   Exception: not on Fridays.\r\n\r\n## More\r\n3) Third rule.")).toEqual([
			{ line: 3, content: "1. First rule." },
			{ line: 4, content: "2. Second rule. Exception: not on Fridays." },
			{ line: 8, content: "3) Third rule." },
		]);
	});

	it("refuses a document that it can't split without losing something", () => {
		expect(() => splitPolicy("Be nice to customers.")).toThrow(/No rules found/);
		expect(() => splitPolicy("1. A rule.\n\nA rule without a number.")).toThrow(/Line 3 belongs to no rule/);
		expect(() => splitPolicy("1. A rule.\n".padEnd(MAX_DOCUMENT + 1, "x"))).toThrow(/Split it into smaller documents/);
		expect(() => splitPolicy(Array.from({ length: MAX_RULES + 1 }, (_, i) => `${i + 1}. A rule.`).join("\n"))).toThrow(/the most is 100/);
		expect(() => splitPolicy(`1. ${"x".repeat(1001)}`)).toThrow(/line 1 has more than/);
	});
});

describe("embedding", () => {
	it("fails loudly on a vector of the wrong length, a missing one, or no answer", async () => {
		const good = new Array(DIMENSIONS).fill(0.1);
		expect(await embedAll(["a"], async () => [good])).toEqual([good]);
		for (const bad of [[good.slice(1)], [[...good.slice(1), Number.NaN]], [], undefined]) {
			await expect(embedAll(["a"], async () => bad)).rejects.toThrow();
		}
	});

	it("sends long lists in batches, and keeps their order", async () => {
		const sizes: number[] = [];
		const texts = Array.from({ length: 230 }, (_, i) => String(i));
		const vectors = await embedAll(texts, async (batch) => (sizes.push(batch.length), batch.map((text) => new Array(DIMENSIONS).fill(Number(text)))));
		expect(sizes).toEqual([100, 100, 30]);
		expect(vectors.map((vector) => vector[0])).toEqual(texts.map(Number));
	});

	it("asks Workers AI for the right model through the binding", async () => {
		const asked: unknown[] = [];
		const AI = { run: async (...args: unknown[]) => (asked.push(args), { data: [new Array(DIMENSIONS).fill(1)] }) };
		await createEmbedder({ AI, EMBEDDER: "workers-ai" } as unknown as Parameters<typeof createEmbedder>[0]).embed(["hello"]);
		expect(asked).toEqual([["@cf/baai/bge-m3", { text: ["hello"] }]]);
	});

	it("the test embedder always gives the same vector, and closer ones for the same words", async () => {
		const [rule, same, near, far] = await testEmbedder.embed(["A discount for a customer", "A discount for a customer", "Is there a rebate for this client?", "Where do I park?"]);
		expect(same).toEqual(rule);
		expect(similarity(rule!, near!)).toBeGreaterThan(0.5);
		expect(similarity(rule!, far!)).toBeLessThan(0.1);
	});
});

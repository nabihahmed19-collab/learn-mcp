// Asks Claude the 30 messages of evals/prompts.json and checks which tool it picks.
//   npm run evals            (needs ANTHROPIC_API_KEY in .dev.vars, and costs a little per run)
// Part 1 only looks at the choice: nothing is run. Part 2 really runs three reading tools, through
// the MCP connector. Neither shows widgets, so those are checked by hand in the apps.
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync, writeFileSync } from "node:fs";
import { mcp, SERVER, tokenOf } from "./mcp.ts";

type Prompt = { id: number; who: string; prompt: string; tools: string[]; args: Record<string, unknown>; widget: string | null };
type Listed = { tools: { name: string; description?: string; inputSchema: Anthropic.Tool.InputSchema }[] };

const MODEL = "claude-opus-5-6";
if (!process.env.ANTHROPIC_API_KEY) {
	console.error("ANTHROPIC_API_KEY is missing in .dev.vars. Without API credits, type the messages by hand: see evals/results.md.");
	process.exit(1);
}
const claude = new Anthropic();
const token = tokenOf("a");
const prompts = JSON.parse(readFileSync("evals/prompts.json", "utf8")) as Prompt[];
const listed = await mcp<Listed>(token, "tools/list");
const tools: Anthropic.Tool[] = listed.tools.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema }));
// The model must know today's date to fill in "this week".
const system = `You are the sales assistant of a small distributor. Today is ${new Date().toISOString().slice(0, 10)}.`;

const same = (wanted: unknown, got: unknown) => String(wanted).toLowerCase() === String(got).toLowerCase();

async function choose({ id, prompt, tools: expected, args }: Prompt) {
	const answer = await claude.messages.create({
		model: MODEL, max_tokens: 16_000, system, tools, output_config: { effort: "medium" },
		cache_control: { type: "ephemeral" }, messages: [{ role: "user", content: prompt }],
	});
	const call = answer.content.find((block) => block.type === "tool_use");
	const input = (call?.input ?? {}) as Record<string, unknown>;
	const rightTool = call ? expected.includes(call.name) : expected.length === 0;
	// The arguments are checked only for the first tool in the list, because the others take different ones.
	const wrongArgs = call?.name === expected[0] ? Object.keys(args).filter((key) => !same(args[key], input[key])) : [];
	return { id, prompt, expected: expected.join(" or ") || "none", got: call?.name ?? `none (${answer.stop_reason})`, wrongArgs, ok: rightTool && wrongArgs.length === 0 };
}

const results: Awaited<ReturnType<typeof choose>>[] = [];
// The first one alone, so that the others can reuse its cached tool list. Then five at a time.
results.push(await choose(prompts[0]!));
for (let i = 1; i < prompts.length; i += 5) results.push(...(await Promise.all(prompts.slice(i, i + 5).map(choose))));

// Only reading tools are switched on here, so this part can't change anything.
const READING = ["get_sales_summary", "list_orders", "answer_business_question"];
const live: string[] = [];
for (const { id, prompt } of prompts.filter(({ id }) => [3, 7, 28].includes(id))) {
	const answer = await claude.beta.messages.create({
		model: MODEL, max_tokens: 16_000, system, betas: ["mcp-client-2026-11-21"],
		mcp_servers: [{ type: "url", url: `${SERVER}/mcp`, name: "stockroom", authorization_token: token }],
		tools: [{ type: "mcp_toolset", mcp_server_name: "stockroom", default_config: { enabled: false }, configs: Object.fromEntries(READING.map((name) => [name, { enabled: true }])) }],
		messages: [{ role: "user", content: prompt }],
	});
	const used = answer.content.flatMap((block) => (block.type === "mcp_tool_use" ? [block.name] : []));
	const failed = answer.content.some((block) => block.type === "mcp_tool_result" && block.is_error);
	live.push(`| ${id} | ${used.join(", ") || "none"} | ${used.length > 0 && !failed ? "pass" : "FAIL"} |`);
}

const passed = results.filter((one) => one.ok).length;
writeFileSync("evals/results-api.md", [
	`# Automated eval, ${new Date().toISOString().slice(0, 10)}, ${MODEL}`, "", `The right tool and arguments: ${passed} of ${results.length}.`, "",
	"| # | Message | Expected | Chosen | Wrong arguments | Result |", "| --- | --- | --- | --- | --- | --- |",
	...results.map((one) => `| ${one.id} | ${one.prompt} | ${one.expected} | ${one.got} | ${one.wrongArgs.join(", ")} | ${one.ok ? "pass" : "FAIL"} |`), "",
	"## Really run, through the MCP connector", "", "| # | Tools used | Result |", "| --- | --- | --- |", ...live, "",
].join("\n"));
console.log(`${passed} of ${results.length} passed. See evals/results-api.md.`);
if (passed < results.length) process.exitCode = 1;

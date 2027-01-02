import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import prompts from "../evals/prompts.json";
import { as, connect } from "./helpers.ts";

// The eval set is only useful while it fits the server. A renamed tool, field or widget fails here,
// before anybody types 30 messages for nothing.
type Tool = { name: string; inputSchema: Record<string, unknown>; _meta?: { ui?: { resourceUri?: string } } };
const tools = new Map<string, Tool>();

beforeAll(async () => {
	const { mcp } = as((await connect("Sana")).tokens.access_token);
	const { result } = await mcp<{ tools: Tool[] }>("tools/list");
	for (const tool of result!.tools) tools.set(tool.name, tool);
});

describe("the eval set", () => {
	it("has 30 different messages, from managers and staff", () => {
		expect(new Set(prompts.map((one) => one.prompt)).size).toBe(30);
		expect(new Set(prompts.map((one) => one.who))).toEqual(new Set(["manager", "staff"]));
	});

	it.each(prompts)("message $id names real tools, arguments and widgets", ({ tools: names, args, widget }) => {
		for (const name of names) expect(tools.has(name), name).toBe(true);
		const first = tools.get(names[0] ?? "");
		if (!first) return;
		const properties = first.inputSchema.properties as Record<string, Parameters<typeof z.fromJSONSchema>[0]>;
		for (const [key, value] of Object.entries(args)) {
			expect(properties, key).toHaveProperty(key);
			expect(z.fromJSONSchema(properties[key]!).safeParse(value).success, `${key}: ${value}`).toBe(true);
		}
		if (widget) expect(first._meta?.ui?.resourceUri).toContain(widget);
	});
});

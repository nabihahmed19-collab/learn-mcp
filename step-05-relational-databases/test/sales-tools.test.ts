import { describe, expect, it } from "vitest";
import { as, connect, type ToolResult } from "./helpers.ts";

// The three sales tools read Neon. Tests here run without a database, so they check what
// the tools do when no database is connected, and that the model sees them with the right safety hints.
// Live answers are checked against the dev branch by hand (see NOTES.md).

describe("the sales tools without a database", () => {
	it("are listed as read-only, and say the database is not connected", async () => {
		const sana = await connect("Sana");
		const { mcp, call } = as(sana.tokens.access_token);

		const tools = (await mcp<ToolResult>("tools/list")).result?.tools ?? [];
		const names = tools.map((tool) => tool.name);
		expect(names).toEqual(expect.arrayContaining(["describe_schema", "answer_business_question", "compare_designs"]));
		for (const name of ["describe_schema", "answer_business_question", "compare_designs"]) {
			expect(tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint).toBe(true);
		}

		const answer = await call("answer_business_question", { question: "monthly_revenue" });
		expect(answer.isError).toBe(true);
		expect(answer.content[0]?.text).toContain("not connected");
	});

	it("refuse a question the model made up", async () => {
		const sana = await connect("Sana");
		const { call } = as(sana.tokens.access_token);
		const reply = await call("answer_business_question", { question: "drop_everything" });
		expect(reply.isError).toBe(true);
	});
});

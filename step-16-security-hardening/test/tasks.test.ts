import { describe, expect, it } from "vitest";
import { as, connect, mcpRequest, send, WITH_TASKS } from "./helpers.ts";

// The parts of the Tasks extension that need no sales data. tenancy/tasks.test.ts has the rest.
describe("the Tasks extension", () => {
	it("is announced, beside the skills and events extensions", async () => {
		const { tokens } = await connect("Ali");
		const { result } = await as(tokens.access_token).mcp("server/discover");
		expect(Object.keys(result.capabilities.extensions).sort()).toEqual(["io.modelcontextprotocol/events", "io.modelcontextprotocol/skills", "io.modelcontextprotocol/tasks"]);
	});

	it("tells an app that doesn't support tasks what is missing", async () => {
		const { tokens } = await connect("Ali", "notes:read sales:write offline_access");
		for (const [method, more] of [["tasks/get", {}], ["tasks/cancel", {}], ["tasks/update", { inputResponses: {} }]] as const) {
			const { error } = await as(tokens.access_token).mcp(method, { taskId: crypto.randomUUID(), ...more });
			expect(error, method).toMatchObject({ code: -32021, data: { requiredCapabilities: { extensions: { "io.modelcontextprotocol/tasks": {} } } } });
		}
	});

	it("reading a task needs only the basic permission, but changing one needs the permission to start one", async () => {
		const { tokens } = await connect("Ali", "notes:read offline_access");
		const taskId = "not-a-task";
		expect((await as(tokens.access_token, WITH_TASKS).mcp("tasks/get", { taskId })).error).toMatchObject({ code: -32602, message: "Task not found" });
		for (const [method, more] of [["tasks/cancel", {}], ["tasks/update", { inputResponses: {} }]] as const) {
			const refused = await send(mcpRequest(tokens.access_token, method, { taskId, ...more }, WITH_TASKS));
			expect(refused.status, method).toBe(403);
			expect(refused.headers.get("WWW-Authenticate")).toContain("sales:write");
		}
		expect((await send(mcpRequest(null, "tasks/get", { taskId }, WITH_TASKS))).status).toBe(401);
	});

	it("an app that can't show the question is sent to one report for each year", async () => {
		const { tokens } = await connect("Ali", "notes:read sales:write offline_access");
		for (const abilities of [{}, { extensions: WITH_TASKS.extensions }, { ...WITH_TASKS, elicitation: { url: {} } }]) {
			const reply = await as(tokens.access_token, abilities).call("generate_sales_report", { year: 2025, to_year: 2026 });
			expect(reply.isError).toBe(true);
			expect(reply.content[0]!.text).toContain("one report for each year");
		}
	});
});

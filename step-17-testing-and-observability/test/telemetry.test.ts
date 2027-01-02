import { describe, expect, it, vi } from "vitest";
import { guardTools } from "../src/security/guard.ts";
import { SalesDatabaseError } from "../src/tenant/database.ts";
import { errorType, span } from "../src/telemetry.ts";

describe("a span", () => {
	it("gives back what the work gives back, and never swallows an error", async () => {
		expect(await span("ok", { n: 1 }, async () => 5)).toBe(5);
		await expect(span("bad", {}, async () => Promise.reject(new SalesDatabaseError("Row: Ali Traders, Lahore")))).rejects.toThrow(SalesDatabaseError);
	});
});

describe("a tool that breaks", () => {
	it("is recorded with the type of its error, and without the message, which can hold a customer's data", async () => {
		const audit = vi.fn();
		const tools: Record<string, (input: object) => Promise<unknown>> = {};
		// any: the guard needs only registerTool from a server.
		const server = { registerTool: (name: string, _config: object, handler: any) => (tools[name] = handler) } as any;
		guardTools(server, { orgId: "o", userId: "u" } as any, audit, { limit: async () => ({ success: true }) });
		server.registerTool("list_orders", { annotations: { readOnlyHint: true } }, async () => {
			throw new SalesDatabaseError("Row: Ali Traders, Lahore");
		});
		await expect(tools.list_orders!({})).rejects.toThrow();
		expect(audit).toHaveBeenCalledWith(expect.objectContaining({ tool: "list_orders", outcome: "failed", error: "SalesDatabaseError" }));
		expect(JSON.stringify(audit.mock.calls)).not.toContain("Ali Traders");
	});

	it("something that is not an error still gets a name", () => expect(errorType("text")).toBe("unknown"));
});

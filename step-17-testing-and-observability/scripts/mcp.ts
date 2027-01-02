// Calls the live server the way an app does, for the evals and the business check.
import { readFileSync } from "node:fs";

export const SERVER = "https://learn-mcp-step-17.safiyahmed838.workers.dev";
export const TOKENS = ".dev.vars.tokens.json";
const VERSION = "2026-07-28";

export function tokenOf(who: "a" | "b"): string {
	try {
		const token = (JSON.parse(readFileSync(TOKENS, "utf8")) as Record<string, string>)[who];
		if (token) return token;
	} catch {
		// No file yet.
	}
	console.error(`No token for test user ${who.toUpperCase()}. Run: npm run sign-in -- ${who}`);
	process.exit(1);
}

export async function mcp<T>(token: string, method: string, params: Record<string, unknown> = {}): Promise<T> {
	const response = await fetch(`${SERVER}/mcp`, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
			"MCP-Protocol-Version": VERSION, "Mcp-Method": method, ...(typeof params.name === "string" && { "Mcp-Name": params.name }),
		},
		body: JSON.stringify({
			jsonrpc: "2.0", id: 1, method,
			params: {
				...params,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": VERSION,
					"io.modelcontextprotocol/clientInfo": { name: "step-17-checks", version: "1.0.0" },
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	});
	if (response.status === 401) throw new Error("The token is too old. Run npm run sign-in again.");
	const text = await response.text();
	// The answer is JSON, or one server-sent event that holds the same JSON.
	const data = text.split("\n").filter((line) => line.startsWith("data:")).at(-1)?.slice(5) ?? text;
	const reply = JSON.parse(data) as { result?: T; error?: { message: string } };
	if (!reply.result) throw new Error(`${method}: ${reply.error?.message ?? response.status}`);
	return reply.result;
}

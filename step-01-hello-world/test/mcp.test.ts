import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createServer } from "../src/server.ts";

const PROTOCOL_VERSION = "2026-07-28";

/**
 * Sends one MCP request the way a 2026-07-28 client does: no initialize handshake,
 * the protocol version and client details travel with every request (in headers
 * and in the request's _meta envelope).
 */
async function mcp(method: string, params: Record<string, unknown> = {}, id = 1) {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		Accept: "application/json, text/event-stream",
		"MCP-Protocol-Version": PROTOCOL_VERSION,
		"Mcp-Method": method,
	};
	if (method === "tools/call") headers["Mcp-Name"] = String(params.name);

	const response = await exports.default.fetch("https://example.com/mcp", {
		method: "POST",
		headers,
		body: JSON.stringify({
			jsonrpc: "2.0",
			id,
			method,
			params: {
				...params,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
					"io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	});
	expect(response.status).toBe(200);
	return (await response.json()) as {
		id: number;
		result?: {
			content: { type: string; text: string }[];
			structuredContent?: Record<string, string>;
			isError?: boolean;
			tools?: { name: string }[];
		};
		error?: { message: string };
	};
}

/**
 * Sends a tools/call the way an older (2025-era) client does: no per-request envelope.
 * The handler serves it on its legacy stateless path, connecting the factory's server
 * to a fresh transport, and replies as a server-sent event.
 */
async function legacyGreet(name: string, id: number) {
	const response = await exports.default.fetch("https://example.com/mcp", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			"MCP-Protocol-Version": "2025-11-25",
		},
		body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "greet", arguments: { name } } }),
	});
	expect(response.status).toBe(200);
	const body = await response.text();
	const data = body.split("\n").find((line) => line.startsWith("data: "));
	if (!data) throw new Error(`No data line in legacy reply: ${body}`);
	return JSON.parse(data.slice("data: ".length)) as {
		id: number;
		result?: { structuredContent?: Record<string, string> };
	};
}

describe("learn-mcp-step-01", () => {
	it("lists the greet and get_time tools", async () => {
		const reply = await mcp("tools/list");
		expect(reply.result?.tools?.map((tool) => tool.name).sort()).toEqual(["get_time", "greet"]);
	});

	it("keeps no state between requests: 20 concurrent greets each get their own name", async () => {
		const names = Array.from({ length: 20 }, (_, i) => `Customer ${i + 1}`);

		const replies = await Promise.all(
			names.map((name, i) => mcp("tools/call", { name: "greet", arguments: { name } }, i + 1)),
		);

		replies.forEach((reply, i) => {
			expect(reply.id).toBe(i + 1);
			expect(reply.result?.isError).toBeFalsy();
			expect(reply.result?.structuredContent?.greeting).toBe(`Hello, ${names[i]}! Welcome to Stockroom.`);
			expect(reply.result?.content[0]?.text).toContain(names[i]);
		});
	});

	it("older clients too: 20 concurrent greets over the legacy protocol each get their own name", async () => {
		const names = Array.from({ length: 20 }, (_, i) => `Legacy ${i + 1}`);

		const replies = await Promise.all(names.map((name, i) => legacyGreet(name, i + 1)));

		replies.forEach((reply, i) => {
			expect(reply.id).toBe(i + 1);
			expect(reply.result?.structuredContent?.greeting).toBe(`Hello, ${names[i]}! Welcome to Stockroom.`);
		});
	});

	it("the factory builds a new McpServer on every call", () => {
		expect(createServer()).not.toBe(createServer());
	});

	it("get_time defaults to UTC", async () => {
		const reply = await mcp("tools/call", { name: "get_time", arguments: {} });
		expect(reply.result?.structuredContent?.timezone).toBe("UTC");
	});

	it("get_time returns a recoverable error for an unknown time zone", async () => {
		const reply = await mcp("tools/call", { name: "get_time", arguments: { timezone: "Mars/Base" } });
		expect(reply.result?.isError).toBe(true);
		expect(reply.result?.content[0]?.text).toContain("not a known IANA time zone");
	});
});

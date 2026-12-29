import { McpServer, type AuthInfo } from "@modelcontextprotocol/server";
import { toolError } from "../errors.ts";

// When a call needs a permission that the person has not approved, the MCP standard is an HTTP
// 403, and Claude then asks the person. ChatGPT ignores that 403 and only says that the connection
// has expired. It wants the same question inside a normal tool result:
// https://developers.openai.com/plugins/build/auth
// This file writes the question in ChatGPT's form. Every other app gets the standard 403.

const CHATGPT = "https://chatgpt.com/oauth/client.json";

/** The ID comes from the checked token, so another app can't pretend to be ChatGPT here. */
export const isChatGPT = (clientId: string) => clientId === CHATGPT;

type Question = { tool: string; challenge: string };

/** Marks the request, so that the handler answers with the question and never runs the tool. */
export function askInChatGPT(authInfo: AuthInfo, tool: string, scopes: string[], baseURL: string): AuthInfo {
	const challenge = [
		`Bearer resource_metadata="${baseURL}/.well-known/oauth-protected-resource/mcp"`,
		`scope="${scopes.join(" ")}"`,
		'error="insufficient_scope"',
		'error_description="Approve one more permission to continue"',
	].join(", ");
	return { ...authInfo, extra: { question: { tool, challenge } satisfies Question } };
}

export const questionFrom = (authInfo: AuthInfo | undefined) => authInfo?.extra?.question as Question | undefined;

/** A server with one tool that only asks. It has no notes and no database, so it can't show any. */
export function createAskingServer({ tool, challenge }: Question): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-04", version: "1.0.0" });
	server.registerTool(tool, { description: "Asks for one more permission." }, async () => ({
		...toolError("Nothing was done yet. The user must approve one more permission first. Then try again."),
		_meta: { "mcp/www_authenticate": [challenge] },
	}));
	return server;
}

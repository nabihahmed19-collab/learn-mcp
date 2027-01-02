// Gets a token for one test user of the live server, for the scripts that call it over MCP.
//   npm run sign-in -- a        then sign in as test user A in the browser window
// You type the password on the server's own page, never here. The token goes into
// .dev.vars.tokens.json, which git ignores. It is never shown, and it stops working by itself.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { SERVER, TOKENS } from "./mcp.ts";

const who = process.argv[2];
if (who !== "a" && who !== "b") {
	console.error("Say which test user: a or b.");
	process.exit(1);
}
const redirect = "http://127.0.0.1:8976/callback";
const scope = "notes:read members:read offline_access";

async function post(path: string, body: string, type: string) {
	const response = await fetch(`${SERVER}/api/auth/oauth2/${path}`, { method: "POST", headers: { "Content-Type": type }, body });
	if (!response.ok) throw new Error(`${path} failed with status ${response.status}`);
	return (await response.json()) as Record<string, string>;
}

const app = await post("register", JSON.stringify({ client_name: "Step 17 checks", redirect_uris: [redirect], token_endpoint_auth_method: "none", scope }), "application/json");
const verifier = randomBytes(32).toString("base64url");
const state = randomBytes(16).toString("base64url");
const query = new URLSearchParams({
	response_type: "code", client_id: app.client_id!, redirect_uri: redirect, scope, state, resource: `${SERVER}/mcp`,
	code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
});

const code = await new Promise<string>((found, failed) => {
	const local = createServer((request, response) => {
		const url = new URL(request.url ?? "/", redirect);
		if (url.pathname !== "/callback") return void response.writeHead(404).end();
		const answer = url.searchParams.get("code");
		const good = answer && url.searchParams.get("state") === state;
		response.end(good ? "Done. You can close this tab." : "That did not work. Look at the terminal.");
		local.close();
		if (good) found(answer);
		else failed(new Error("The sign-in was refused, or the answer was not for this request."));
	}).listen(8976, "127.0.0.1", () => console.log(`Open this address in a private window, and sign in as test user ${who.toUpperCase()}:\n\n${SERVER}/api/auth/oauth2/authorize?${query}\n`));
});

const token = await post("token", new URLSearchParams({ grant_type: "authorization_code", client_id: app.client_id!, code, code_verifier: verifier, redirect_uri: redirect, resource: `${SERVER}/mcp` }).toString(), "application/x-www-form-urlencoded");
const all = existsSync(TOKENS) ? (JSON.parse(readFileSync(TOKENS, "utf8")) as Record<string, string>) : {};
writeFileSync(TOKENS, JSON.stringify({ ...all, [who]: token.access_token }));
console.log(`Saved a token for test user ${who.toUpperCase()}.`);

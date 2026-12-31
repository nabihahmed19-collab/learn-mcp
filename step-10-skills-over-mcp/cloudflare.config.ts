import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// `npm run dev` reaches the dev branch as the connector role. Its string holds a password, so it
// is read from .dev.vars, which git ignores, and never written here.
try {
	process.loadEnvFile(".dev.vars");
} catch {
	// No .dev.vars, for example in a fresh clone. Only local runs need it.
}

export default defineConfig(({ mode }) => ({
	worker: {
		// Each step deploys as its own Worker, so earlier steps stay live while they are graded.
		name: "learn-mcp-step-10",
		// The day this step was created, in UTC. Node.js compatibility is on by default
		// from 2026-08-04, so it needs no flag here.
		compatibilityDate: "2026-12-30",
		entrypoint,
		// Keeps the logs, so an operator can see which database a company used. The sign-in pages
		// have codes in their addresses, so those are left out.
		observability: { enabled: true, redactQueryString: true },
		env: {
			// The Workers KV namespace that holds the notes, read in the code as env.NOTES.
			// Local runs and tests use a simulated one. This ID is the real one,
			// learn-mcp-step-10-notes. An ID is not a secret: it gives no access by itself.
			NOTES: bindings.kv({ id: "ef4a1b197cf74548bb7fc58b611965de" }),
			// The D1 database for sign-in data only (users, sessions, companies), read as env.AUTH_DB.
			AUTH_DB: bindings.d1({ id: "18edecf2-bfb1-4e2b-9d32-311563d010f4" }),
			// The way to the shared database on Neon: Hyperdrive keeps connections open and shares them between requests.
			HYPERDRIVE: bindings.hyperdrive({
				id: "3c7a30f670474b8eb479f0e01facfd86",
				...(mode === "dev" && process.env.CONNECTOR_DATABASE_URL && { dev: { connectionString: process.env.CONNECTOR_DATABASE_URL } }),
			}),
			// The dedicated database of an enterprise company, with its own way to Neon.
			HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
				id: "0cf647f8518e4bcbbc83b8a946b09b51",
				...(mode === "dev" && process.env.ENTERPRISE_CONNECTOR_DATABASE_URL && { dev: { connectionString: process.env.ENTERPRISE_CONNECTOR_DATABASE_URL } }),
			}),
			// Workers AI turns questions and policy rules into embeddings. No key is needed: the binding
			// is the permission. It always runs in Cloudflare's cloud, also during `npm run dev`.
			AI: bindings.ai(),
			// Which embedder to use. The tests set "test", which needs no network.
			EMBEDDER: bindings.text("workers-ai"),
			// The public address of this server. Apps and tokens use it, so it must be exact.
			// `npm run dev` runs with the mode "dev", which uses the address on your own computer.
			BETTER_AUTH_URL: bindings.text(
				mode === "dev" ? "http://localhost:5173" : "https://learn-mcp-step-10.nabihahmed19.workers.dev",
			),
			// Protects cookies and signing keys. Its value is never in this file or in git.
			BETTER_AUTH_SECRET: bindings.secret(),
		},
	},
}));

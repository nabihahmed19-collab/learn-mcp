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
		name: "learn-mcp-step-06",
		// The day this step was created, in UTC. Node.js compatibility is on by default
		// from 2026-08-04, so it needs no flag here.
		compatibilityDate: "2026-12-30",
		entrypoint,
		env: {
			// The Workers KV namespace that holds the notes, read in the code as env.NOTES.
			// Local runs and tests use a simulated one. This ID is the real one,
			// learn-mcp-step-06-notes. An ID is not a secret: it gives no access by itself.
			NOTES: bindings.kv({ id: "6646ad06f15743ffbad94a5d3ba8f3d5" }),
			// The D1 database for sign-in data only (users, sessions, companies), read as env.AUTH_DB.
			AUTH_DB: bindings.d1({ id: "4a29b2c9-33ff-4d8a-82d6-733512a14a86" }),
			// The way to Neon: Hyperdrive keeps connections open and shares them between requests.
			HYPERDRIVE: bindings.hyperdrive({
				id: "8792fbcd541a4d3eae51b1be9ed6dfeb",
				...(mode === "dev" && process.env.CONNECTOR_DATABASE_URL && { dev: { connectionString: process.env.CONNECTOR_DATABASE_URL } }),
			}),
			// The public address of this server. Apps and tokens use it, so it must be exact.
			// `npm run dev` runs with the mode "dev", which uses the address on your own computer.
			BETTER_AUTH_URL: bindings.text(
				mode === "dev" ? "http://localhost:5173" : "https://learn-mcp-step-06.nabihahmed19.workers.dev",
			),
			// Protects cookies and signing keys. Its value is never in this file or in git.
			BETTER_AUTH_SECRET: bindings.secret(),
		},
	},
}));

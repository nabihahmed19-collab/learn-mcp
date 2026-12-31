import { bindings, defineConfig, exports } from "cf/config";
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
		name: "learn-mcp-step-11",
		// The day this step was created, in UTC. Node.js compatibility is on by default
		// from 2026-08-04, so it needs no flag here.
		compatibilityDate: "2026-12-31",
		entrypoint,
		// Keeps the logs, so an operator can see which database a company used. The sign-in pages
		// have codes in their addresses, so those are left out.
		observability: { enabled: true, redactQueryString: true },
		env: {
			// The Workers KV namespace that holds the notes, read in the code as env.NOTES.
			// Local runs and tests use a simulated one. This ID is the real one,
			// learn-mcp-step-11-notes. An ID is not a secret: it gives no access by itself.
			NOTES: bindings.kv({ id: "ee0951e504f04bb8b68d9ea6c791a707" }),
			// The D1 database for sign-in data only (users, sessions, companies), read as env.AUTH_DB.
			AUTH_DB: bindings.d1({ id: "60365b5d-ac0a-498b-8743-46865f2eab08" }),
			// The way to the shared database on Neon: Hyperdrive keeps connections open and shares them between requests.
			HYPERDRIVE: bindings.hyperdrive({
				id: "fa084645465b43059d17f45617824658",
				...(mode === "dev" && process.env.CONNECTOR_DATABASE_URL && { dev: { connectionString: process.env.CONNECTOR_DATABASE_URL } }),
			}),
			// The dedicated database of an enterprise company, with its own way to Neon.
			HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
				id: "83b6a0e805504897963762a68e133231",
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
				mode === "dev" ? "http://localhost:5173" : "https://learn-mcp-step-11.nabiha-ahmed-data.workers.dev",
			),
			// Protects cookies and signing keys. Its value is never in this file or in git.
			BETTER_AUTH_SECRET: bindings.secret(),
		},
		// UserState (src/durable/user-state.ts): one SQLite-backed object per signed-in person,
		// holding a draft order and a write-rate limit. This Worker reaches its own instances
		// through `exports.UserState` (tenant/user-state.ts), so it needs no env binding here.
		exports: {
			UserState: exports.durableObject({ storage: "sqlite" }),
		},
	},
}));

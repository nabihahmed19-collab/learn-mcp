import { bindings, defineConfig, exports, triggers } from "cf/config";
import type { ImportMessage } from "./src/imports/message.ts";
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
		name: "learn-mcp-step-13",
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
			// learn-mcp-step-13-notes. An ID is not a secret: it gives no access by itself.
			NOTES: bindings.kv({ id: "b612656ab7db42e8a49114f20aab7095" }),
			// The D1 database for sign-in data only (users, sessions, companies), read as env.AUTH_DB.
			AUTH_DB: bindings.d1({ id: "620f7d2a-89db-4c8f-b40c-7c2442113ba9" }),
			// The way to the shared database on Neon: Hyperdrive keeps connections open and shares them between requests.
			HYPERDRIVE: bindings.hyperdrive({
				id: "35980cd177f34822b70abac7ab43f1f6",
				...(mode === "dev" && process.env.CONNECTOR_DATABASE_URL && { dev: { connectionString: process.env.CONNECTOR_DATABASE_URL } }),
			}),
			// The dedicated database of an enterprise company, with its own way to Neon.
			HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
				id: "1d04ef2c7bfb497cadb76eec27658764",
				...(mode === "dev" && process.env.ENTERPRISE_CONNECTOR_DATABASE_URL && { dev: { connectionString: process.env.ENTERPRISE_CONNECTOR_DATABASE_URL } }),
			}),
			// The producer side: bulk_import_orders puts rows on this queue.
			ORDER_IMPORTS: bindings.queue<ImportMessage>({ name: "learn-mcp-step-13-order-imports" }),
			// The tools start, check and approve report runs through this. The Workflow is in this same
			// Worker: it is declared under `exports` below.
			SALES_REPORTS: bindings.workflow({ name: "learn-mcp-step-13-sales-report", worker: "learn-mcp-step-13", exportName: "GenerateSalesReport" }),
			// Workers AI turns questions and policy rules into embeddings. No key is needed: the binding
			// is the permission. It always runs in Cloudflare's cloud, also during `npm run dev`.
			AI: bindings.ai(),
			// Which embedder to use. The tests set "test", which needs no network.
			EMBEDDER: bindings.text("workers-ai"),
			// The public address of this server. Apps and tokens use it, so it must be exact.
			// `npm run dev` runs with the mode "dev", which uses the address on your own computer.
			BETTER_AUTH_URL: bindings.text(
				mode === "dev" ? "http://localhost:5173" : "https://learn-mcp-step-13.nabiha-ahmed-data.workers.dev",
			),
			// Protects cookies and signing keys. Its value is never in this file or in git.
			BETTER_AUTH_SECRET: bindings.secret(),
		},
		// The consumer side: Cloudflare hands messages to queue() in src/index.ts.
		triggers: [
			triggers.queue({
				name: "learn-mcp-step-13-order-imports",
				// Up to 5 messages (250 rows) in one run, or whatever has come after 2 seconds.
				maxBatchSize: 5,
				maxBatchTimeout: 2,
				// At most 2 runs at once, so a big import can't take all the database connections.
				maxConcurrency: 2,
				// After the first try and 3 more, a message moves to the dead-letter queue.
				maxRetries: 3,
				deadLetterQueue: "learn-mcp-step-13-order-imports-dlq",
			}),
			// Marks the rows of those messages as failed, so the import still finishes. It has no
			// queue behind it, so it tries for much longer, in case the database is down.
			triggers.queue({ name: "learn-mcp-step-13-order-imports-dlq", maxBatchSize: 5, maxBatchTimeout: 5, maxConcurrency: 1, maxRetries: 50 }),
		],
		// UserState (src/durable/user-state.ts): one SQLite-backed object per signed-in person,
		// holding a draft order and a write-rate limit. This Worker reaches its own instances
		// through `exports.UserState` (tenant/user-state.ts), so it needs no env binding here.
		exports: {
			UserState: exports.durableObject({ storage: "sqlite" }),
			// The year-end report job (src/reports/workflow.ts): saved steps that survive a crash.
			GenerateSalesReport: exports.workflow({ name: "learn-mcp-step-13-sales-report" }),
		},
	},
}));

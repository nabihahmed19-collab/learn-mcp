import { bindings, defineConfig, exports, triggers } from "cf/config";
import type { EventMessage } from "./src/events/publisher.ts";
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
		name: "learn-mcp-step-17",
		// This step was created on 2027-01-01 (UTC), but the local runtime that the tests use knows only
		// dates up to 2026-12-31. Node.js compatibility is on by default from 2026-08-04, so it needs no flag.
		compatibilityDate: "2026-12-31",
		entrypoint,
		// Keeps the logs, so an operator can see which database a company used. The sign-in pages
		// have codes in their addresses, so those are left out. Traces follow one call through the
		// database, the queues and the report job (see OBSERVABILITY.md).
		observability: { enabled: true, redactQueryString: true, traces: { enabled: true } },
		env: {
			// The Workers KV namespace that holds the notes, read in the code as env.NOTES.
			// Local runs and tests use a simulated one. This ID is the real one,
			// learn-mcp-step-17-notes. An ID is not a secret: it gives no access by itself.
			NOTES: bindings.kv({ id: "c6f9e520fb7f4638b2e903ce6dace34e" }),
			// The D1 database for sign-in data only (users, sessions, companies), read as env.AUTH_DB.
			AUTH_DB: bindings.d1({ id: "bef02fbe-2197-4c39-83f0-bb03e4da85c6" }),
			// The way to the shared database on Neon: Hyperdrive keeps connections open and shares them between requests.
			HYPERDRIVE: bindings.hyperdrive({
				id: "ea46e1d38bac403e844c9b05dc70633a",
				...(mode === "dev" && process.env.CONNECTOR_DATABASE_URL && { dev: { connectionString: process.env.CONNECTOR_DATABASE_URL } }),
			}),
			// The dedicated database of an enterprise company, with its own way to Neon.
			HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
				id: "26d02b68bc3f40579f371a1e988e82bb",
				...(mode === "dev" && process.env.ENTERPRISE_CONNECTOR_DATABASE_URL && { dev: { connectionString: process.env.ENTERPRISE_CONNECTOR_DATABASE_URL } }),
			}),
			// The producer side: bulk_import_orders puts rows on this queue.
			ORDER_IMPORTS: bindings.queue<ImportMessage>({ name: "learn-mcp-step-17-order-imports" }),
			// A saved order tells this queue that its company has new events waiting in the outbox.
			EVENTS: bindings.queue<EventMessage>({ name: "learn-mcp-step-17-events" }),
			// The tools start, check and approve report runs through this. The Workflow is in this same
			// Worker: it is declared under `exports` below.
			SALES_REPORTS: bindings.workflow({ name: "learn-mcp-step-17-sales-report", worker: "learn-mcp-step-17", exportName: "GenerateSalesReport" }),
			// Workers AI turns questions and policy rules into embeddings. No key is needed: the binding
			// is the permission. It always runs in Cloudflare's cloud, also during `npm run dev`.
			AI: bindings.ai(),
			// Which embedder to use. The tests set "test", which needs no network.
			EMBEDDER: bindings.text("workers-ai"),
			// The public address of this server. Apps and tokens use it, so it must be exact.
			// `npm run dev` runs with the mode "dev", which uses the address on your own computer.
			BETTER_AUTH_URL: bindings.text(
				mode === "dev" ? "http://localhost:5173" : "https://learn-mcp-step-17.safiyahmed838.workers.dev",
			),
			// Protects cookies and signing keys. Its value is never in this file or in git.
			BETTER_AUTH_SECRET: bindings.secret(),
			// Seals the server's own confirmations. A key of its own, so it can be replaced alone.
			CONFIRMATION_KEY: bindings.secret(),
			// How often one person may call, counted by Cloudflare at each location: everything, and
			// the searches that use Workers AI. Changes have a stricter count of their own (UserState).
			CALLS: bindings.rateLimit({ namespace: "1701", simple: { limit: 120, period: 60 } }),
			AI_CALLS: bindings.rateLimit({ namespace: "1702", simple: { limit: 20, period: 60 } }),
		},
		// The consumer side: Cloudflare hands messages to queue() in src/index.ts.
		triggers: [
			triggers.queue({
				name: "learn-mcp-step-17-order-imports",
				// Up to 5 messages (250 rows) in one run, or whatever has come after 2 seconds.
				maxBatchSize: 5,
				maxBatchTimeout: 2,
				// At most 2 runs at once, so a big import can't take all the database connections.
				maxConcurrency: 2,
				// After the first try and 3 more, a message moves to the dead-letter queue.
				maxRetries: 3,
				deadLetterQueue: "learn-mcp-step-17-order-imports-dlq",
			}),
			// Marks the rows of those messages as failed, so the import still finishes. It has no
			// queue behind it, so it tries for much longer, in case the database is down.
			triggers.queue({ name: "learn-mcp-step-17-order-imports-dlq", maxBatchSize: 5, maxBatchTimeout: 5, maxConcurrency: 1, maxRetries: 50 }),
			// Takes events from the outbox to each company's own list. One at a time is enough: it is
			// quick, because the sending to apps happens later, in the company's object.
			triggers.queue({ name: "learn-mcp-step-17-events", maxBatchSize: 5, maxBatchTimeout: 1, maxConcurrency: 2, maxRetries: 6, deadLetterQueue: "learn-mcp-step-17-events-dlq" }),
			triggers.queue({ name: "learn-mcp-step-17-events-dlq", maxBatchSize: 5, maxBatchTimeout: 5, maxConcurrency: 1, maxRetries: 50 }),
		],
		// UserState (src/durable/user-state.ts): one SQLite-backed object per signed-in person,
		// holding a draft order and a write-rate limit. This Worker reaches its own instances
		// through `exports.UserState` (tenant/user-state.ts), so it needs no env binding here.
		exports: {
			UserState: exports.durableObject({ storage: "sqlite" }),
			// CompanyEvents (src/durable/company-events.ts): one object per company, with its events of the
			// last 7 days, its subscriptions and what still has to be sent.
			CompanyEvents: exports.durableObject({ storage: "sqlite" }),
			// The year-end report job (src/reports/workflow.ts): saved steps that survive a crash.
			GenerateSalesReport: exports.workflow({ name: "learn-mcp-step-17-sales-report" }),
		},
	},
}));

import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The sales tests need real Postgres rules, so they use the dev branches from .dev.vars:
// one shared database, and one dedicated to a single company.
// They make their own companies there and delete them afterwards.
try {
	process.loadEnvFile(".dev.vars");
} catch {
	// No .dev.vars, for example in a fresh clone.
}
const real = (url: string | undefined) => (url?.startsWith("postgres") ? url : "");
const connector = real(process.env.CONNECTOR_DATABASE_URL);
const owner = real(process.env.DATABASE_URL);
const enterpriseConnector = real(process.env.ENTERPRISE_CONNECTOR_DATABASE_URL);
const enterpriseOwner = real(process.env.ENTERPRISE_DATABASE_URL);
if (!connector || !owner || !enterpriseConnector || !enterpriseOwner) console.warn("\nNO DATABASE: the sales and company-isolation tests are SKIPPED. Fill in .dev.vars to run them.\n");

const NOWHERE = "postgres://nobody:nothing@localhost:5432/none";

// Runs the tests inside the Workers runtime, using the Worker described in cloudflare.config.ts.
// The secret and the address are made up here, so the tests never use the real secret.
export default defineConfig({
	plugins: [
		cloudflareTest(async () => ({
			config: true,
			// No calls to Cloudflare: Workers AI has no local copy, so the tests use their own embedder.
			remoteBindings: false,
			miniflare: {
				hyperdrives: {
					HYPERDRIVE: connector || NOWHERE,
					HYPERDRIVE_ENTERPRISE: enterpriseConnector || NOWHERE,
				},
				bindings: {
					EMBEDDER: "test",
					BETTER_AUTH_SECRET: "a-made-up-secret-that-only-the-tests-use",
					CONFIRMATION_KEY: "another-made-up-key-that-only-the-tests-use",
					BETTER_AUTH_URL: "https://example.com",
					TEST_MIGRATIONS: await readD1Migrations("./migrations"),
					TEST_CONNECTOR_URL: connector,
					TEST_OWNER_URL: owner,
					TEST_ENTERPRISE_CONNECTOR_URL: enterpriseConnector,
					TEST_ENTERPRISE_OWNER_URL: enterpriseOwner,
				},
			},
		})),
	],
	// The longest test needs about 56 seconds when the database is 180 ms away, so 60 was too tight.
	test: { setupFiles: ["./test/setup.ts"], testTimeout: 120_000, hookTimeout: 90_000 },
});

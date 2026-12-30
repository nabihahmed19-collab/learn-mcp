import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The sales tests need real Postgres rules, so they use the step-06-dev branch from .dev.vars.
// They make their own companies there and delete them afterwards.
try {
	process.loadEnvFile(".dev.vars");
} catch {
	// No .dev.vars, for example in a fresh clone.
}
const real = (url: string | undefined) => (url?.startsWith("postgres") ? url : "");
const connector = real(process.env.CONNECTOR_DATABASE_URL);
const owner = real(process.env.DATABASE_URL);
if (!connector || !owner) console.warn("\nNO DATABASE: the sales and company-isolation tests are SKIPPED. Fill in .dev.vars to run them.\n");

// Runs the tests inside the Workers runtime, using the Worker described in cloudflare.config.ts.
// The secret and the address are made up here, so the tests never use the real secret.
export default defineConfig({
	plugins: [
		cloudflareTest(async () => ({
			config: true,
			miniflare: {
				hyperdrives: { HYPERDRIVE: connector || "postgres://nobody:nothing@localhost:5432/none" },
				bindings: {
					BETTER_AUTH_SECRET: "a-made-up-secret-that-only-the-tests-use",
					BETTER_AUTH_URL: "https://example.com",
					TEST_MIGRATIONS: await readD1Migrations("./migrations"),
					TEST_CONNECTOR_URL: connector,
					TEST_OWNER_URL: owner,
				},
			},
		})),
	],
	test: { setupFiles: ["./test/setup.ts"], testTimeout: 30_000, hookTimeout: 60_000 },
});

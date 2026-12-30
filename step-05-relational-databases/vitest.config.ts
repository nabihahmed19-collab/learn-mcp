import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Runs the tests inside the Workers runtime, using the Worker described in cloudflare.config.ts.
// The secret and the address are made up here, so the tests never read .dev.vars.
export default defineConfig({
	plugins: [
		cloudflareTest(async () => ({
			config: true,
			miniflare: {
				bindings: {
					BETTER_AUTH_SECRET: "a-made-up-secret-that-only-the-tests-use",
					BETTER_AUTH_URL: "https://example.com",
					TEST_MIGRATIONS: await readD1Migrations("./migrations"),
				},
			},
		})),
	],
	test: { setupFiles: ["./test/setup.ts"] },
});

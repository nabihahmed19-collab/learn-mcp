import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Runs the tests inside the Workers runtime, using the Worker described in cloudflare.config.ts.
export default defineConfig({
	plugins: [cloudflareTest({ config: true })],
});

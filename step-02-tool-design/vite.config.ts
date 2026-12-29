import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// cf builds and runs the Worker through Cloudflare's Vite plugin; TypeScript only type-checks.
export default defineConfig({
	plugins: [cloudflare()],
});

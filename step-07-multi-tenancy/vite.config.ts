import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// cf builds and runs the Worker through Cloudflare's Vite plugin; TypeScript only type-checks.
export default defineConfig({
	plugins: [cloudflare()],
	// The sign-in server must know its own address, so the port may not change by itself.
	server: { port: 5173, strictPort: true },
});

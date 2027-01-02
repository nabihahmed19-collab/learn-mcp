import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Builds ONE widgets/<name>.html entry into one self-contained file in widgets-dist/: React, the
// ext-apps runtime and every style inlined. The iframe sandbox blocks fetching a CDN script or an
// external stylesheet (see the build-mcp-app skill's iframe-sandbox notes), so nothing here may
// stay as a separate request. We build one widget per `vite build` run (see package.json's
// build:widgets), because the singlefile plugin can't inline a chunk that two HTML entries
// share — building together left a `jsx-runtime.js` import unresolved in each page.
// src/widgets/register.ts imports the finished files with Vite's `?raw` suffix and ships their
// text as the ui:// resources.
const name = process.env.WIDGET;
if (!name) throw new Error("Set WIDGET=<orders-table|sales-chart|order-form|task-status> before running this config.");

export default defineConfig({
	plugins: [react(), viteSingleFile()],
	build: {
		outDir: "widgets-dist",
		emptyOutDir: false,
		rollupOptions: { input: resolve(__dirname, `widgets/${name}.html`) },
	},
});

// Builds every widgets/*.html entry into its own self-contained file in widgets-dist/. One
// `vite build` per widget, because the singlefile plugin can't inline a chunk two HTML entries
// share (see vite.widgets.config.ts). Run with: npm run build:widgets
import { rmSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";

const WIDGETS = ["orders-table", "sales-chart", "order-form", "task-status"];

rmSync("widgets-dist", { recursive: true, force: true });

const packageFile = createRequire(import.meta.url).resolve("vite/package.json");
const { bin } = JSON.parse(readFileSync(packageFile, "utf8")) as { bin: string | Record<string, string> };
const vite = join(dirname(packageFile), typeof bin === "string" ? bin : bin["vite"]!);
for (const name of WIDGETS) {
	const run = spawnSync(process.execPath, [vite, "build", "--config", "vite.widgets.config.ts"], {
		stdio: "inherit",
		env: { ...process.env, WIDGET: name },
	});
	if (run.status !== 0) {
		console.error(`${name}: widget build failed.`);
		process.exit(run.status ?? 1);
	}
}
console.log(`\nBuilt ${WIDGETS.length} widget(s) into widgets-dist/.`);

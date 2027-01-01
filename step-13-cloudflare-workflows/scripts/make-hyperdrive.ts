// Makes the Hyperdrive configs from hyperdrive*.json, then deletes those files.
//   npm run db:hyperdrive        You run this yourself, because it sends database passwords.
// It hands the request to cf directly, because Windows removes the quote marks on the way.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { TARGETS } from "./target.ts";

const packageFile = createRequire(import.meta.url).resolve("cf/package.json");
const { bin } = JSON.parse(readFileSync(packageFile, "utf8")) as { bin: string | Record<string, string> };
const cf = join(dirname(packageFile), typeof bin === "string" ? bin : bin["cf"]!);
const dryRun = process.argv.includes("--dry-run");

for (const { name, file } of TARGETS) {
	if (!existsSync(file)) {
		console.log(`${name}: no ${file}, so there is nothing to do.`);
		continue;
	}
	const body = readFileSync(file, "utf8");
	const { password } = (JSON.parse(body) as { origin: { password: string } }).origin;
	const run = spawnSync(process.execPath, [cf, "hyperdrive", "create", "--body", body, ...(dryRun ? ["--dry-run"] : [])], { encoding: "utf8" });
	if (run.status !== 0) {
		console.error(`${name}: FAILED\n${`${run.stdout}${run.stderr}`.replaceAll(password, "<hidden>")}`);
		process.exitCode = 1;
		continue;
	}
	if (dryRun) {
		console.log(`${name}: the request is good. Nothing was made.`);
		continue;
	}
	rmSync(file); // it holds the password
	console.log(`${name}: made, and ${file} is deleted.`);
}

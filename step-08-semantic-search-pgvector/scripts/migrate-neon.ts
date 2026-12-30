// Applies the numbered SQL files in migrations-neon/ once each, in order, to EVERY tenant database.
// Run with: npm run db:migrate   (add `-- production` for the production branches)
import { readdir, readFile } from "node:fs/promises";
import { connectNeon } from "../src/tenant/neon.ts";
import { ownerUrl, type Target, TARGETS } from "./target.ts";

const files = (await readdir("migrations-neon")).filter((f) => f.endsWith(".sql")).sort();

async function migrate(target: Target): Promise<void> {
	const client = await connectNeon(ownerUrl(target));
	try {
		// Records which files ran, so a file is never applied twice.
		await client.query(`
			CREATE TABLE IF NOT EXISTS schema_migrations (
				name text PRIMARY KEY,
				applied_at timestamptz NOT NULL DEFAULT now()
			)`);
		const done = new Set((await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
		for (const file of files) {
			if (done.has(file)) {
				console.log(`skip  ${file} (already applied)`);
				continue;
			}
			const sql = await readFile(`migrations-neon/${file}`, "utf8");
			// Each file runs in its own transaction: all of it works, or none of it does.
			await client.query("BEGIN");
			try {
				await client.query(sql);
				await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
				await client.query("COMMIT");
				console.log(`apply ${file}`);
			} catch (error) {
				await client.query("ROLLBACK");
				throw new Error(`${file} failed and was rolled back: ${(error as Error).message}`);
			}
		}
	} finally {
		await client.end();
	}
}

// One failure doesn't stop the others, but the run then fails, so nobody misses it.
const failed: string[] = [];
for (const target of TARGETS) {
	try {
		await migrate(target);
	} catch (error) {
		failed.push(target.name);
		console.error(`FAILED on ${target.name}: ${(error as Error).message}`);
	}
}
console.log(failed.length > 0 ? `\nNOT DONE on: ${failed.join(", ")}` : `\ndone: ${files.length} file(s) on ${TARGETS.length} databases`);
if (failed.length > 0) process.exitCode = 1;

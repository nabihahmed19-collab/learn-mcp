// Applies the numbered SQL files in migrations-neon/ once each, in order.
// Run with: npm run db:migrate   (it reads DATABASE_URL from .dev.vars)
import { readdir, readFile } from "node:fs/promises";
import { connectNeon } from "../src/db/neon.ts";

const url = process.env.DATABASE_URL;
if (!url) {
	console.error("DATABASE_URL is missing. Add it to .dev.vars first.");
	process.exit(1);
}

const client = await connectNeon(url);
try {
	// Records which files ran, so a file is never applied twice.
	await client.query(`
		CREATE TABLE IF NOT EXISTS schema_migrations (
			name text PRIMARY KEY,
			applied_at timestamptz NOT NULL DEFAULT now()
		)`);

	const files = (await readdir("migrations-neon")).filter((f) => f.endsWith(".sql")).sort();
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
	console.log(`done: ${files.length} file(s) checked`);
} finally {
	await client.end();
}

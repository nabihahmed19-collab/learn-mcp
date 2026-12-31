// Used only by `npm run auth:generate`, which writes the SQL for the sign-in tables.
// That tool can't open a D1 database, so it gets an empty SQLite database in memory.
import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { authOptions } from "../src/auth/auth.ts";

export const auth = betterAuth({
	...authOptions({
		AUTH_DB: undefined as unknown as D1Database, // never called while the tool runs
		BETTER_AUTH_SECRET: "only-for-writing-the-tables-never-used",
		BETTER_AUTH_URL: "http://localhost:5173",
	}),
	database: new DatabaseSync(":memory:"),
});

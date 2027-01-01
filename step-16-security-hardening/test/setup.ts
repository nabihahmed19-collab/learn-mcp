import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

// Makes the sign-in tables in the simulated database, from the same files as the real one.
await applyD1Migrations(env.AUTH_DB, (env as unknown as { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] }).TEST_MIGRATIONS);

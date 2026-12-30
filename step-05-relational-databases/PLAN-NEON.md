# Plan: connect the step 05 server to Neon

This is a plan only. No code has changed yet. Read it, ask questions, then we start.

## What is already done
- The step 05 folder is a copy of step 04, with its own sign-in database on Cloudflare.
- The step 05 server has 62 passing tests.
- Neon has three branches: `production`, `step-05` (from production) and `dev` (from step-05). None expire.
- The `dev` connection string is in `.dev.vars` as `DATABASE_URL`. That file is ignored by Git.

## What we will change
1. **Driver: `pg`.** It is the driver Neon suggests for Workers, and step 6 adds Hyperdrive on top of it. Why: it sends plain SQL, so we can read and check every query.
2. **Connection.** One small helper opens a connection with `DATABASE_URL`. It logs an error if the connection drops, so a lost connection never crashes a request.
3. **Migrations.** Numbered SQL files in `migrations-neon/`, for example `001_flat_sales.sql`. A small script runs each one once, in order, and records which ones ran. Why: each database ends up the same, and nobody edits an old file.
4. **Tests get their own database.** The tests make a fresh schema on the `dev` branch (or a branch made for the test run), run the migrations, test, then remove the schema. Why: a fake database can't catch a wrong SQL line.

## What stays the same
- Sign-in stays in D1 (`learn-mcp-step-05-auth`).
- The tools from step 04 still work.
- Nothing is deployed in this plan.

## Questions for you
1. Do the tests use the `dev` branch, or should we make a separate test branch for each run? My suggestion: a separate schema on `dev`, so we don't need a new branch each time.
2. When we deploy in step 6, do we want the connection string as a deployed secret? That comes later, after the Worker exists.

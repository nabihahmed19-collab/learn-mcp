# Check of step-06-neon-production before commit

Checked on 2026-12-30 with the work-checker skill. Pass and fail come from the code's report, [`step-check.md`](step-check.md) (no AI in it, saved unedited). The leads in part 2 are Claude's reading: check each quote yourself before you act on it.

**Where it ran:** on the learner's computer, without `--run`, because the checker's script can't find npm on this Windows computer. The type check and the 76 tests were run directly, and all passed.

## 1. What the code found

- [ ] **"no `Route:` line"**, **"no `Hours:` line"** and **"no `Practice:` line"**. Left out by choice. Step 06's submission checklist doesn't ask for them.
- [ ] **"no package-lock.json committed"**. The file is there and will be part of the first commit.
- [ ] **".dev.vars: looks like a Postgres connection string with a password"** (lines 5 to 7) and a secret (line 3). They are real, and git ignores the file, so it must stay out of the commit.
- [ ] **"vitest.config.ts line 25"** and **"scripts/auth.cli.ts line 10"**. Made-up values: "a-made-up-secret-that-only-the-tests-use" and "only-for-writing-the-tables-never-used".
- [ ] **"it answered HTTP 403, not 401"** and **"no `resource_metadata`"**. Cloudflare blocks the checker's Python client with "error code: 1010" before the server sees the call. The same call from curl got a 401 with `resource_metadata`.

## 2. Claude's review: leads to check yourself

- [ ] **Row-level security is forced, and each planted bug is caught.** Evidence found: "FORCE ROW LEVEL SECURITY" (`migrations-neon/009_row_level_security.sql`), "NOBYPASSRLS" (`migrations-neon/008_connector_role.sql`), and three tests named "planted bug" (`test/tenant-isolation.test.ts`).
- [ ] **Works in Claude and ChatGPT.** Evidence found: paging in `claude.png` and `chatgpt.png`, new orders in `claude-4-create-order.png` and `chatgpt-4-create-order.png`.
- [ ] **NOTES.md starts with the live URL.** Evidence found: line 3.
- [ ] **Reflection.** Three lines are there. The second line says what was hard, but not how you got past it.
- [ ] **The sales tests need a database.** Without `.dev.vars` they are skipped with a warning ("the sales and company-isolation tests are SKIPPED"), so a grader needs their own Neon branch to run them.
- [ ] **A repeated order.** `create_order` has no protection against the same order being sent twice: "Each call makes a new order, so never repeat a call that worked" (`src/tools/create-order.ts`). That is only an instruction to the model.

## 3. Not checked

The practice questions, and whether the deployed secret is the right length. The checker never signs in, so the tools behind sign-in were tested by hand in both apps.

## 4. Your decisions

- [ ] Tea at 3.40 and vinegar at 4.20 are demo prices. Recorded in `NOTES.md`.

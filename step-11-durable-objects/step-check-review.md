# Check of step-11-durable-objects before commit

Checked on 2026-12-31 with the work-checker skill. Pass and fail come from the code's report, [`step-check.md`](step-check.md) (no AI in it, saved unedited). The leads in part 2 are Claude's reading: check each quote yourself before you act on it.

**Where it ran:** this project thread, on the live folder. `npm run typecheck` and `npx vitest run test/tenancy/user-state.test.ts` were already run and confirmed passing earlier in this session, outside the checker's own `--run` (the checker's self-test fails on this Windows machine before it even gets to `npm`, a known issue — see `step-check.md`'s own self-test note). `--live` also couldn't reach the server from this machine's Python (`getaddrinfo failed`) — this is this computer's own known, intermittent DNS problem, not the server: a direct `curl` with the DNS resolver forced via `--resolve` got a clean `401` with the correct `WWW-Authenticate: Bearer resource_metadata="https://learn-mcp-step-11.nabiha-ahmed-data.workers.dev/.well-known/oauth-protected-resource/mcp"`, so the server itself answers correctly.

## 1. What the code found

13 exceptions. For each one, in the code's own words, then the likely cause:

- [ ] **"no `Route:` line, or more than one route left in it"**. Expected: your standing choice is to leave the Route line out of NOTES.md entirely (`NOTES.md`).
- [ ] **"no `Hours:` line with numbers"**. Not a false alarm — every other step's NOTES.md has one (checked: steps 1, 2, 3, 4, 5, 8, 9, 10 all have an `Hours:` line) but this step's doesn't. Your call whether to add one.
- [ ] **"no `Practice:` line: step 22's scorer reads it (not graded)"**. Expected: your standing choice is no practice questions for this bootcamp run.
- [ ] **6× "looks like a Postgres connection string with a password"** (`.dev.vars` lines 11, 12, 14, 15, 26, 27). False alarm for committing: `.dev.vars` is confirmed git-ignored (`git check-ignore -v` shows `.gitignore:12:.dev.vars`) and is not tracked. These are real local secrets, so they still matter if this file is ever shared or pasted anywhere outside your machine.
- [ ] **3× "looks like a secret assigned in code or config"** (`vitest.config.ts` line 36, `scripts/auth.cli.ts` line 10). Likely false alarms — these are test/CLI files that reference env-var names or short literal values used for local test wiring, not real committed secrets; worth a quick look at those two exact lines yourself to confirm nothing real is hardcoded there.
- [ ] **"The live server (--live): it couldn't be reached"**. This machine's Python couldn't resolve the hostname (`getaddrinfo failed`) — a known local DNS issue on this computer, not the server. A direct `curl` bypassing the bad resolver got a correct `401` + `WWW-Authenticate` with `resource_metadata`, matching what the checklist and the spec ask for.

## 2. Claude's review: leads to check yourself

- [ ] **Code is in step-11-durable-objects/, pushed to your fork.** Can't tell from the files: this is true once you commit and push in GitHub Desktop.
- [ ] **No secrets committed.** Evidence found: `.dev.vars` is git-ignored and untracked; `.dev.vars.example` exists with placeholders (file is in the "files the step asks for" table in `step-check.md`, all "yes").
- [ ] **Server deployed, /mcp URL works.** Evidence found: live URL in `NOTES.md` line 3; confirmed correct 401 + WWW-Authenticate behavior by direct `curl` (see above).
- [ ] **Tenant isolation: Durable Objects named from org+user, never tool input.** Evidence found: `tenantObjectName = (ctx: Owner) => tenantKey(ctx, "user", ctx.userId)` (`src/tenant/names.ts`), and `openUserState` builds the DO id only from this: `exports.UserState.idFromName(tenantObjectName(tenant))` (`src/tenant/user-state.ts`). The `tenant` passed in traces back to `resolveTenant(db, claims)`, which reads only `claims.sub` and `claims[COMPANY_CLAIM]` from the verified token (`src/tenant/context.ts`) — never from a tool argument.
- [ ] **Cross-tenant suite passes.** Evidence found: `test/tenancy/cross-tenant.test.ts` has a real suite (`describe.skipIf(!hasDatabase)("two companies on one server", …)` with tests like `"naming another company in a tool's input changes nothing"` and `"nobody can connect to a company they are not in, and a removed person loses it at once"`). Can't tell from the files whether it passed on its last real run tonight — this machine's known Neon DNS flakiness has made Neon-backed suites intermittently fail for reasons unrelated to the code earlier this session. Worth one more `npm test` run before you commit, to see it green with your own eyes.
- [ ] **Works in Claude / ChatGPT.** Evidence found: `claude.png` and `chatgpt.png` are present (file-presence check passed); you tested both live tonight (draft built, viewed, submitted as a real order in each).
- [ ] **Screenshots show a draft built over several messages and submitted, plus the rate-limit error, in Claude and ChatGPT.** Evidence found for the build-and-submit part. Can't tell from the files whether either screenshot shows the rate-limit refusal itself — your own two images show a successful build+submit, not a refusal message. Your call whether the checklist's "plus the rate-limit error" wording needs a refusal screenshot added, given what we learned tonight about the limit being a rolling window.
- [ ] **NOTES.md starts with the live /mcp URL.** Evidence found: `NOTES.md` line 3.
- [ ] **Reflection: three lines in your own words.** Evidence found: all three lines present under `## Reflection` in `NOTES.md`, in your own phrasing.
- [ ] **Tagged step-11-done and pushed.** Evidence found: `step-check.md`'s git table shows `Tag step-11-done: yes` already exists; one file (`step-check.md` itself) is still uncommitted as of this check.
- [ ] **Submitted through the form.** Can't tell from the files — this is something only you do, outside the repo.

## 3. Not checked

The live `/mcp` URL's full sign-in flow end to end (only the no-token refusal was checked directly); the typecheck/tests weren't run through the checker's own `--run` (they were run manually earlier and passed, but not re-verified in this exact pass); whether the cross-tenant suite is green right now on this machine.

## 4. Your decisions

- [ ] Add an `Hours:` line to NOTES.md, or confirm you're intentionally skipping it for this step (every other step so far has one).
- [ ] Decide whether the two existing screenshots satisfy "plus the rate-limit error" in the checklist, given tonight's finding that the limit is a rolling window and may not visibly trigger in a short chat test.
- [ ] Run `npm test` once more yourself right before committing, to see the cross-tenant suite pass with your own eyes (this machine's Neon DNS has been flaky tonight for reasons unrelated to your code).

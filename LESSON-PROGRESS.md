# Lesson progress

The teacher's bookmark. Not graded, and not evidence that a step is done.

- **Step:** 07, multi-tenancy (`step-07-multi-tenancy`) is next. Steps 05 and 06 are finished. Step 06 is live at https://learn-mcp-step-06.nabihahmed19.workers.dev/mcp.
- **Last piece finished:** step 06, tested in Claude and ChatGPT, with 76 tests passing. The learner commits, tags `step-06-done` and pushes.
- **Next:** check that the tag `step-06-done` is pushed, then open step 07 in a new session.
- **Watch out:** the live step 05 server uses the Neon branch `dev`, so never change it. Step 06 has a new sign-in database, so the learner's company gets a new ID, and the demo sales rows must be given to that ID. Tea 3.40 and vinegar 4.20 are demo prices. `neondb_owner` skips row-level security (BYPASSRLS).
- **Still owed for step 04:** project defence 1. When the link is ready: put it in `step-04-auth/NOTES.md`, commit, and only then add the tag `step-04-done`. Remind them before the hackathon submission. The next defence is at step 08.
- **Ideas to check again:** row-level security stops a forgotten filter but not a bad policy; a failed order has no number to search for; a tool's input should hold only what can change the answer; why a permission and a role are two different checks; whether sign-in fits the free plan's CPU limit.
- **How the learner likes to work:** simple wording, questions together in one message with a short example each, few and short steps.
- **Work checker:** its self-test fails on this Windows computer (35 of 38), so run the typecheck, tests and live check directly. Its live check shows 403, because Cloudflare blocks its Python client: use curl.

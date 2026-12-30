# Lesson progress

The teacher's bookmark. Not graded, and not evidence that a step is done.

- **Step:** 07, multi-tenancy, is built, live and tested. The learner commits it, tags it `step-07-done` and pushes. Steps 05 and 06 are finished, tagged and pushed.
- **Last piece finished:** `NOTES.md`, `TENANCY.md`, screenshots from both apps and 107 tests passing. Single sign-on (6) was skipped as optional.
- **Next:** step 08, search by meaning with pgvector. It ends with project defence 2, a short video. The Wi-Fi router often can't look up Neon, so the database tests can fail until the learner sets DNS to 1.1.1.1.
- **Watch out:** the live step 05 server uses the Neon branch `dev`, so never change it. Step 06 has a new sign-in database, so the learner's company gets a new ID, and the demo sales rows must be given to that ID. Tea 3.40 and vinegar 4.20 are demo prices. `neondb_owner` skips row-level security (BYPASSRLS).
- **Still owed for step 04:** project defence 1. When the link is ready: put it in `step-04-auth/NOTES.md`, commit, and only then add the tag `step-04-done`. Remind them before the hackathon submission. 
- **Ideas to check again:** row-level security stops a forgotten filter but not a bad policy; a failed order has no number to search for; a tool's input should hold only what can change the answer; why a permission and a role are two different checks; whether sign-in fits the free plan's CPU limit.
- **How the learner likes to work:** simple wording, questions together in one message with a short example each, few and short steps.
- **Work checker:** its self-test fails on this Windows computer (35 of 38), so run the typecheck, tests and live check directly. Its live check shows 403, because Cloudflare blocks its Python client: use curl.

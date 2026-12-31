# Lesson progress

The teacher's bookmark. Not graded, and not evidence that a step is done.

- **Step:** 11, per-user state with Durable Objects, is next. Steps 00 to 10 are built, live and tested in both apps.
- **Last piece finished:** the defence videos for steps 4, 8 and 10 are linked in their `NOTES.md`, and step 08 has a CI check (`.github/workflows/step-08-retrieval.yml`).
- **Next:** open step 11. The next defence videos are at steps 15, 18 and 21.
- **Watch out:** the live step 05 server uses the Neon branch `dev`, so never change it. Step 06 has a new sign-in database, so the learner's company gets a new ID, and the demo sales rows must be given to that ID. Tea 3.40 and vinegar 4.20 are demo prices. `neondb_owner` skips row-level security (BYPASSRLS).
- **Still owed:** the tag `step-10-done-v2` on the commit with the step 10 video link.
- **Ideas to check again:** row-level security stops a forgotten filter but not a bad policy; a failed order has no number to search for; a tool's input should hold only what can change the answer; why a permission and a role are two different checks; whether sign-in fits the free plan's CPU limit.
- **How the learner likes to work:** simple wording, questions together in one message with a short example each, few and short steps.
- **Work checker:** its self-test fails on this Windows computer (35 of 38), so run the typecheck, tests and live check directly. Its live check shows 403, because Cloudflare blocks its Python client: use curl.

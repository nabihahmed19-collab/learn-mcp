# Lesson progress

The teacher's bookmark. Not graded, and not evidence that a step is done.

- **Step:** 13, durable jobs with Cloudflare Workflows, is next. Steps 00 to 11 are tagged and pushed. Step 12 is finished; its commit and the tag `step-12-done` are done by the learner in GitHub Desktop.
- **Last piece finished:** all of step 12: live import tested in Claude and ChatGPT, Talk it through, NOTES.md with the reflection, 144 tests pass.
- **Next:** open step 13 in a new session, starting from a copy of step 12. No video in this step. Defence videos are at steps 15, 18 and 21.
- **Watch out:** the live step 05 server uses the Neon branch `dev`, so never change it. Step 06 has a new sign-in database, so the learner's company gets a new ID, and the demo sales rows must be given to that ID. Tea 3.40 and vinegar 4.20 are demo prices. `neondb_owner` skips row-level security (BYPASSRLS).
- **Ideas to check again:** row-level security stops a forgotten filter but not a bad policy; a queue moves work but the database keeps it (the dead-letter queue drops messages after 24 hours on the free plan); a failed order has no number to search for; a tool's input should hold only what can change the answer; why a permission and a role are two different checks; whether sign-in fits the free plan's CPU limit.
- **How the learner likes to work:** simple wording, questions together in one message with a short example each, few and short steps.
- **Work checker:** its self-test fails on this Windows computer (35 of 38), so run the typecheck, tests and live check directly. Its live check fails to reach the server (DNS resolution error) because of this computer's own flaky local DNS, not the server: use curl with `--resolve` to confirm instead.
- **Cloudflare account:** step 11 moved to a second Cloudflare account because the first one hit a resource cap. Learner's own choice, to avoid deleting anything from the first account. Each new step folder must be bound to it first: `npx cf auth activate step11-account .`, then check `npx cf auth whoami`.

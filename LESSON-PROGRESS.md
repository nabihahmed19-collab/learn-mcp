# Lesson progress

The teacher's bookmark. Not graded, and not evidence that a step is done.

- **Step:** 15, Events. Steps 00 to 14 are finished.
- **Last piece finished:** step 15 is built, tested, deployed and tried live in Claude and ChatGPT, both with the fallback tool. NOTES.md has the learner's answers and reflection.
- **Next:** the learner records the defence video, adds its link to `step-15-events/NOTES.md`, commits, tags `step-15-done` and pushes. Then step 16 in a new session. The learner also wants to explore real alerts for people (such as email) when a task waits for approval.
- **Watch out:** the live step 05 server uses the Neon branch `dev`, so never change it. Step 06 has a new sign-in database, so the learner's company gets a new ID, and the demo sales rows must be given to that ID. Tea 3.40 and vinegar 4.20 are demo prices. `neondb_owner` skips row-level security (BYPASSRLS).
- **Ideas to check again:** when a task is `working` and when it is `input_required`; row-level security stops a forgotten filter but not a bad policy; a queue moves work but the database keeps it (the dead-letter queue drops messages after 24 hours on the free plan); a failed order has no number to search for; a tool's input should hold only what can change the answer; why a permission and a role are two different checks; whether sign-in fits the free plan's CPU limit.
- **How the learner likes to work:** simple wording, questions together in one message with a short example each, few and short steps.
- **Work checker:** its self-test fails on this Windows computer (35 of 38), so run the typecheck, tests and live check directly. Its live check fails to reach the server (DNS resolution error) because of this computer's own flaky local DNS, not the server: use curl with `--resolve` to confirm instead.
- **Cloudflare account:** step 11 moved to a second Cloudflare account because the first one hit a resource cap. Learner's own choice, to avoid deleting anything from the first account. Each new step folder must be bound to it first: `npx cf auth activate step11-account .`, then check `npx cf auth whoami`.
- **Free ChatGPT plan:** the learner has free ChatGPT, with no Work or Cloud chats, so live event subscriptions can't be tested there.

# Architecture rules

These are the few boundaries that every change to this server stays inside. A person decides them. An agent may propose a change to a rule, but a rule and the code it governs never change in the same commit.

`scripts/check-architecture.sh` checks them. Run it with `npm run check:architecture`. CI runs it on every push and fails if a rule is broken.

| Rule | Only allowed in | Why |
| --- | --- | --- |
| 1. Opening the database and saying which company is asking | `src/tenant/database.ts`, through the driver in `src/tenant/neon.ts` | If another file opens it and forgets the company check, a customer could see another company's data. |
| 2. Making the names of stored things | `src/tenant/names.ts` | A name without the company mixes up or overwrites two companies' things. |
| 3. Reading a secret key | `src/auth/auth.ts` and `src/server.ts` | A short fixed list is easy to track if a key leaks. |
| 4. Asking for a company or user ID as input | Nowhere: no tool, prompt or resource | Anybody could type another company's ID. It comes from the verified sign-in. |

## What the check can't see

It searches the text of `src/` one line at a time. It misses a rule broken in a roundabout way, an input split over two lines, a company ID under another name (such as `shop`), and wrong logic inside an allowed file. The cross-tenant tests and a person's review cover those.

The scripts in `scripts/` are outside the check. They run on the owner's computer, and are never part of the live server.

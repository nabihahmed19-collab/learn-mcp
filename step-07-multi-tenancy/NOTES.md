# Step 07 notes: Multi-tenancy

Live server: https://learn-mcp-step-07.nabihahmed19.workers.dev/mcp

hour:3 

## What it does

- One server handles many companies: small companies share a single Neon database, while an enterprise company gets its own.
- Users choose a company when connecting. To switch companies, they reconnect.
- Admins can invite members, update roles, remove users, and manage company settings.
- The full comparison, decisions, and test results are documented in `TENANCY.md`.

## Decisions

- Ali Traders uses the shared tables since it is the most cost-effective option and requires only one migration.
- MegaMart gets its own dedicated database because its contract requires separate data.
- If MegaMart's database goes down, requests fail with a clear error message instead of falling back to the shared database.
- Invitations require a single-use secret code that the admin shares outside the app.
- The last remaining admin cannot be removed—they must promote someone else to admin first.

## How the apps worked

- Claude (signed in as Ali, shared database): Showed only Ali's sales (`527.10`, `claude.png`). MegaMart's order `SO-9001` returned not found (`claude-2-other-company-order.png`).
- ChatGPT (signed in as a second Mega admin, own database): Showed only Mega's sales (`65,210.00`, `chatgpt.png` and `chatgpt-2-sales.png`). Ali's order `SO-1012` returned not found (`chatgpt-3-other-company-order.png`).
- That second Mega admin joined on the live server using a one-time invite code.
- Ali's new order saved only to the shared database, and Mega's settings saved only to Mega's database.
- Not tested live: A regular member trying to change company settings. This is covered by an automated test in `test/tenancy/members.test.ts`, which confirms the call is refused.

## How to run it

1. Run `npm install`, then copy `.dev.vars.example` to `.dev.vars` and fill in your values.
2. Run `npm run db:local` and `npm run db:migrate` to set up the databases.
3. Run `npm run dev` to start the server, `npm test` to run all 107 tests, and `npm run deploy` to put it live.

## What I would tell a customer

"Is my data safe on a shared server?"

- The server verifies who you are and which company you belong to on every request.
- Every query is automatically locked to your company only.
- Even if there is a bug in the code, the database itself (Row-Level Security) blocks any attempt to see another company's rows, and our tests specifically tried to cross between companies and were blocked every time.

What a separate database costs: It costs more money (another database to pay for) and more effort to set up, update with migrations, back up, and monitor. It is only worth it when a customer genuinely needs it, like a contract that requires separate data.

## Reflection

- What I learned: One server can safely serve many companies at the same time. Small companies can share the same tables because the database filters every row by company, while big companies with strict needs can get their own separate database. On every request, the server checks the sign-in token and routes each company to the right place.
- What was hard, and how I got past it: The hardest part was understanding the difference between the three data tenancy models (shared tables, separate schemas, and separate databases) and how they work with sign-in and Row-Level Security. It finally clicked once I compared Ali Traders and MegaMart side by side like rooms in a storage building.
- What I will learn next on my own: How to deploy, monitor, and safely manage a multi-company database setup in real-world projects.

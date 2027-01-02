# Step 17 notes: Testing, evals and observability

Live server: https://learn-mcp-step-17.safiyahmed838.workers.dev/mcp

## My architecture rules

* Database: No, other files may not open the database. Only `src/tenant/database.ts` should do it so the company check is never forgotten.
* Names: No, a tool may not write its own label. Only `src/tenant/names.ts` should make them, or their things get mixed up or overwritten.
* Secrets: A short fixed list (`src/auth/auth.ts` and `src/server.ts`), so it is easy to track and protect the key.
* Tool inputs: No, a tool may never ask for a company ID. It must always come from the verified sign-in token.

## The mistake I planted

A direct import of the database driver in `src/tools/get-sales-summary.ts`. The check failed with exit code 1, and the edit was undone:

```text
BROKEN: rule 1a (only the tenant module loads the database driver)
  src/tools/get-sales-summary.ts:1:import { Client } from "pg";
  Instead: use sales.run(...) from src/tenant/database.ts.
```

## My decisions

* Would a test or an eval notice a changed tool description? An eval. The code didn't change, so the tests still pass. An eval tests how the AI behaves with real user messages, so it catches that Claude stopped picking `get_sales_summary`.
* Evals: I have no paid Claude API credits, so I run the 30 messages by hand in Claude and ChatGPT.
* Browser check: I chose Claude's own browser, because it is fast to start and needs nothing to install. Claude opened my live chats there and read them. It may not click or type on claude.ai, so I typed the questions myself.

## Results

* Evals, first round: 24 of 30 in Claude, 26 of 30 in ChatGPT. See `evals/results.md`.
* Business answers: 10 of 10 match the live server, and one wrong answer was caught. See `verification/oracle.md`.
* Tests: 299 passed.
* One live trace, a question about sales totals: the request, the sign-in checks in D1, the rate limit, `tool get_sales_summary`, then `neon transaction`.

How to run: `npm install`, `npm run dev`, `npm test`, `npm run check:architecture`, `npm run oracle`, `npm run deploy`.

Screenshots: `claude.png`, `chatgpt.png`, `ci.png` (the passing tests), `evals.png` (the eval results) and `trace.png` (drawn from the real trace in `verification/trace.txt`).

## My two reasons

* Must money match to the cent? Yes, because these are purchases, and rounding or leaving out the figures after the decimal can grow bigger with time.
* Why a clearer description? So that the AI client which is going to use the tool first gets to know what the tool does, and what its inputs and outputs are.

## Reflection

What I learned: testing and observation.

What was hard: getting the answers right. I got past it by doing it manually and looking at the data of the sales report.

What I will learn next on my own: to create my own product like this.

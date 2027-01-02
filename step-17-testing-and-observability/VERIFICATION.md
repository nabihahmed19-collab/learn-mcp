# Verification: step 17, 2 January 2027, commit: the one tagged `step-17-done`

| Level | What ran | Result | Evidence |
| --- | --- | --- | --- |
| 1. Source code | `npm run typecheck`, `npm run check:architecture` | pass | `ARCHITECTURE.md`, CI run |
| 2. Automated tests | 299 tests, the cross-tenant suite included | pass: 298 at once, 1 after its time limit was raised | CI run |
| 2. Evals | 30 messages by hand in Claude and ChatGPT | first round: 24 of 30 in Claude, 26 of 30 in ChatGPT | `evals/results.md` |
| 3. Browser | I used the live server myself in claude.ai and ChatGPT in a normal browser, as test user A | the tables and the chart show the same numbers as my oracle answers (see below) | `verification/browser/` |
| 4. Domain | 10 business questions I worked out myself, and 1 wrong on purpose (`npm run oracle`) | 10 of 10 match, and the wrong one was caught | `verification/oracle.md` |

## What the screens showed

* `claude-orders-table.png`: SO-1001 is 92.00 (my answer 7), and Sara Stores has 4 orders (my answer 8).
* `claude-sales-by-customer.png`: a chart with 527.10 from 11 orders.
* `chatgpt-rice-orders.png`: only two orders with rice in March, SO-1008 and SO-1009.

## What failed and what I changed

* One test about sales reports ran out of time at 60 seconds. It needs about 56, because every question to the database takes about 180 ms from this computer. The limit is now 120 seconds. The test itself did not change.
* Claude never used `answer_business_question`. I gave it a clearer description. ChatGPT had already used it. Claude still did not use it after the change.

## What this does not prove

* No agent drove the browser. I chose Claude's own browser for that, but ran out of time. So nobody read the console for errors, and test user B was checked only by the script, not on a screen.
* Each message was typed once, so a second try could pick another tool.
* After the description changed, only three messages were typed again, and only in Claude.
* The demo company has 11 orders. Nothing here shows how the server behaves with many orders or many users at once.

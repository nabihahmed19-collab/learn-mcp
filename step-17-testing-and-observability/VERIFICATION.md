# Verification: step 17, 2 January 2027, commit: the one tagged `step-17-done`

| Level | What ran | Result | Evidence |
| --- | --- | --- | --- |
| 1. Source code | `npm run typecheck`, `npm run check:architecture` | pass | `ARCHITECTURE.md`, CI run |
| 2. Automated tests | 299 tests, the cross-tenant suite included | pass: 298 at once, 1 after its time limit was raised | CI run |
| 2. Evals | 30 messages by hand in Claude and ChatGPT | first round: 24 of 30 in Claude, 26 of 30 in ChatGPT | `evals/results.md` |
| 3. Browser | Claude opened two of my live chats in its own browser, where I had signed in, and read the answers, the chart and the console. I also used the live server myself in claude.ai and ChatGPT, as test user A | the numbers match my oracle answers, and one problem was found with the order form (see below) | `verification/browser/` |
| 4. Domain | 10 business questions I worked out myself, and 1 wrong on purpose (`npm run oracle`) | 10 of 10 match, and the wrong one was caught | `verification/oracle.md` |

## What the screens showed

* `agent-sales-by-customer.png`, read by Claude in its browser: the chart shows 527.10 from 11 orders, and Sara Stores has 4 orders (my answer 8). The same chat says 179.20 for January (my answer 1) and 112.60 for March (my answer 2).
* `agent-order-form.png`, read by Claude in its browser: the form opens and lists the customers. But the chat says that it opened "with Omar Mart and 3 units of Rice 5kg", and the form shows Ali Traders and no product.
* The console had errors from claude.ai's own sign-in page, and a few files that were not found (404). Every request to the connectors that the browser still listed was answered with 200.
* `claude-orders-table.png`: SO-1001 is 92.00 (my answer 7), and Sara Stores has 4 orders (my answer 8).
* `claude-sales-by-customer.png`: a chart with 527.10 from 11 orders.
* `chatgpt-rice-orders.png`: only two orders with rice in March, SO-1008 and SO-1009.

## What failed and what I changed

* One test about sales reports ran out of time at 60 seconds. It needs about 56, because every question to the database takes about 180 ms from this computer. The limit is now 120 seconds. The test itself did not change.
* The first test run on GitHub failed in two tests. Its database user was a superuser, whom no permission can stop, and on Neon the owner is a normal role. The CI file now makes a normal owner. The server and the tests did not change, and the second run passed.
* The order form always opens empty, because `open_order_form` takes no input. Claude told the user that it was filled in. I did not change this yet. The user still has to check the form before saving.
* The live trace has the log line "Neon connection error, code: unknown", although the call finished normally. I have not found the cause yet (`verification/trace.txt`).
* Claude never used `answer_business_question`. I gave it a clearer description. ChatGPT had already used it. Claude still did not use it after the change.

## What this does not prove

* The agent could only open and read pages, because its browser may not click or type on claude.ai. So I typed the questions myself, and the agent never pressed a button in a widget. Test user B was checked only by the script, not on a screen.
* Each message was typed once, so a second try could pick another tool.
* After the description changed, only three messages were typed again, and only in Claude.
* The demo company has 11 orders. Nothing here shows how the server behaves with many orders or many users at once.

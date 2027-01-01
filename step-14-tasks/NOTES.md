# Step 14 notes: Long-Running Work with Tasks

Live server: https://learn-mcp-step-14.nabiha-ahmed-data.workers.dev/mcp

## What I built and how to run it

* `generate_sales_report`: starts a report as a task, in an app that supports tasks. The app gets a ticket straight away and uses it to check, answer or cancel. In any other app it starts the report the step 13 way.
* `tasks/get`, `tasks/update` and `tasks/cancel`: how an app checks a task, answers its question and cancels it.
* `cancel_report`: cancels a report in an app without tasks. `start_sales_report`, `get_report_status` and `approve_report` still work as in step 13.
* The TaskStatus card: shows the progress, the numbers and the final status.
* The Workflow from step 13 still does the work. It now also asks for a yes before a report over more than one year.
* How to run: `npm install`, `npm run dev` to test locally, `npm test` for the tests, `npm run deploy` to put it live.

## My decisions

- When the task is done: when an admin approves the report and it is officially published. While it waits for the admin, the task stays `working`, with a message that says so.
- Who may check and cancel: the person who started it and the admins. A colleague gets the same answer as for a ticket that doesn't exist.
- No answer to "this is large, go on?": the task waits 24 hours, then it is marked as cancelled with the reason "Timed out waiting for confirmation".
- What stays after a cancel: no draft and no partial numbers. Only a clean record, such as "2026 report cancelled by Omar".

## Client support for tasks

- On 1 January 2027 the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix) listed no app with Tasks.
- My Claude app told the server that it can show forms, but not that it supports tasks. So it used the fallback. The server's log shows this.
- ChatGPT used the fallback tools too.
- So the real task calls are proven by the automated tests, and not yet in an app.

## What I tested live

- Claude: Ali made the 2026 report (527.10 from 11 orders), saw the draft in the card, approved it, and it was published (`claude.png`, `claude-3-published.png`).
- Claude: a report over 2025 and 2026 together was refused, because this app can't show a task's question. Nothing was started.
- Claude: Ali cancelled a draft. Its numbers were removed, and "2026 report cancelled by ali." stayed (`claude-2-cancelled.png`).
- ChatGPT: the same report, from draft to published (`chatgpt.png`). Its first text said "Waiting to start" while the card already showed the draft, because the card keeps checking and ChatGPT had checked once, too early.

## Talking it through

What a task is: a task is like ordering a custom birthday cake at a bakery. Instead of standing at the counter for hours while they bake it, you place your order and immediately get a receipt number. You can go home, come back later to check if it is ready, or cancel the order using that receipt number, and pick up the cake once it is done.

Why refuse a large report when the app can't ask: refusing is much safer because building a huge report without confirmation wastes server money, database power, and time or risks running something the user did not actually want. Just like a bank app should block a big money transfer if it cannot show the "Are you sure?" screen, your server should never silently run a heavy, high-cost job when the user could not see the warning.

Somebody from another company finds a ticket: you should get a plain "Not found" error. If the server said "This report belongs to another company," it would confirm that the ticket number actually exists and belongs to a real customer, leaking information to an outsider. Saying "Not found" hides whether the ticket is real at all.

Cancelled only on the label: a few days later, the background Workflow could finish running, burn extra database resources, and still publish the report or send notifications even though Ali believes he cancelled it. That would break trust and put out a report the company specifically asked to stop.

## Reflection

What I learned: I learned that an MCP Task is just a standard tracking ticket (like a dry-cleaner receipt) that wraps a background Workflow so AI clients like Claude can check status, pass input, or cancel a long job without custom tools. I also realized MCP Tasks only help the AI track the job. Humans still need real alerts (like emails) from the backend.

What was hard, and how I got past it: What confused me at first was how a task handle was different from the Workflow itself and whether it sends notifications to humans. Breaking it down as "Workflow does the work in the back room, task handle is the ticket in the front room for Claude" made it click.

What I will learn next on my own: I want to look into how to connect real human notifications (like email alerts) inside a Cloudflare Workflow when a task pauses for approval, by reading the docs and testing a small notification step.

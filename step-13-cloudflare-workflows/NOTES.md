# Step 13 notes: Durable Jobs with Cloudflare Workflows

Live server: https://learn-mcp-step-13.nabiha-ahmed-data.workers.dev/mcp

## What I built and how to run it

* `start_sales_report`: starts the report of one year and answers straight away with a run ID.
* `get_report_status`: shows the current step, the numbers once they are ready, and the reason if the report stopped.
* `approve_report`: lets an admin approve a draft. It is for admins only.
* The Workflow: it reads the orders, saves a draft, waits up to 7 days for an approval, checks both people again and then publishes.
* How to run: `npm install`, `npm run dev` to test locally, `npm test` for the tests, `npm run deploy` to put it live.

## My decisions

- Who approves: a second admin, so nobody approves their own report. If the company has only one admin, they may approve it, and it is marked as self-approved.
- How long it waits: 7 days, then it is marked as expired, and the creator can start a fresh one.
- Who sees a draft: only the creator and the admins, with the label "Draft / Pending Approval". Colleagues see it only after approval, so nobody acts on unverified numbers.
- Sales change while it waits: the report stays locked as a snapshot and is flagged as outdated. The admin is told both totals, and chooses to approve the snapshot or start a new report.

## What I tested live

- Omar started the 2026 report in Claude: 527.10 from 11 orders, as a draft. Ali, the second admin, approved it in ChatGPT, and it was published. Both of them then saw it as published.
- The first time, ChatGPT checked about 2 seconds too early and gave a wrong reason for "not published". The approval message now says to wait a few seconds, and I ran the whole test again.

## Talking it through

- After a crash: it does not read all the orders again. Cloudflare saved a checkpoint after reading the orders and saving the draft, so it picks up from that last save point and continues, just like reloading a video game after a power cut.
- Why a Workflow and not a queue: the report needs to pause and wait for a human, which can take days, and remember its exact place across multiple saved steps. A queue processes independent jobs right away and finishes. It isn't built to sleep for days waiting for an approval click.
- The person who started it leaves before the approval: flag it, don't blindly publish it or throw it away. Check on the day of the approval, not just on the day it was started. You always check today's permissions and membership when a sensitive action actually finishes.

## Reflection

- What I learned: I learned how a Workflow saves checkpoints so a job can pause for days and pick up right where it left off without starting over, and why the server must re-check today's permissions right before publishing instead of trusting old facts from when the job began. I also learned that if a crash happens mid-step, that step runs again, so it needs to be safe to run twice.
- What was hard, and how I got past it: What confused me at first was why we would stop or flag Omar's report when he left the company, since the sales numbers themselves were still valid. Talking it through made it clear that blindly publishing under a former employee's name is an accountability and access risk, so flagging it for the admin to review and start a new one is the right balance.
- What I will learn next on my own: I want to look into how to make individual Workflow steps idempotent (safe to run twice after a mid-step crash) by reading the Cloudflare Workflows docs and testing a simulated crash on one step.

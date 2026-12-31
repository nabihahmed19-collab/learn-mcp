# Step 11 notes: Per-User State with Durable Objects

Live server: https://learn-mcp-step-11.nabiha-ahmed-data.workers.dev/mcp

## What I built and how to run it

* Per-user state (`UserState` Durable Object): Each signed-in person gets their own private Durable Object to store their draft order and track their write-rate limit.
* Four tools: `add_to_draft`, `view_draft`, `clear_draft`, and `submit_draft`.
* Multi-message drafts: Users can build an order step by step across multiple messages, then either submit it as a real order or clear it.
* Rate limiting: Capped at 20 tool calls per rolling minute to prevent runaway clients from spamming the server.
* Auto-cleanup alarm: A 24-hour alarm automatically wipes any draft that hasn't been touched.
* How to run: Run `npm install` to set up, `npm run dev` to test locally, and `npm run deploy` to push it live.

## My decisions

- I deployed this step to a second Cloudflare account instead of reusing or cleaning up my first one. Claude gave me the options; I chose this one myself because I didn't want to delete anything from the first account, so everything there keeps working properly in the future too.
- The draft belongs to the signed-in person, not the company, so it's private even from co-workers.
- Adding the same product twice adds the quantities together instead of making two lines.
- The price is locked in at submit time, not when the item was added to the draft.
- If submitting fails partway, the draft is kept so nothing is lost.
- The rate-limit message tells the person how long to wait and makes clear nothing was saved.
- While testing the rate limit live, I found a real concurrency bug: two write-tool calls arriving at nearly the same instant could both read "under the limit" before either had recorded its own count, letting both through. I fixed it by making the check-and-record a single atomic database statement, and proved it with 80 truly simultaneous requests against the live server, which capped at exactly 20 every time.

## Reflection

- What I learned: A rate limit like this is meant to stop calls that arrive at almost the exact same instant, not slow, paced calls. I also learned that a chat assistant's own summary isn't always reliable. When it really matters, check the actual stored data directly.
- What was hard, and how I got past it: The rate-limit testing kept giving confusing results because the chat's summary didn't match the real saved draft, making it look broken even when parts of it worked. I got past it by insisting on reading the real server data directly instead of trusting the summary, and sticking with it until we found the real cause.
- What I will learn next on my own: I want to check how the 24-hour alarm cleans up an old draft automatically without breaking anything.

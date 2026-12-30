# Step 06 notes: Production data tools on Neon

Live server: https://learn-mcp-step-06.nabihahmed19.workers.dev/mcp
hours: 2
## Decisions

- Normal members can record orders since it is part of everyday work.
- Today's price lives in `products.current_price`, while each order line saves its own copy so past orders stay unchanged when prices update.
- Tea 250g (`3.40`, its latest sale price) and Vinegar 500ml (`4.20`) are demo assumptions that the business still needs to confirm.

## Which check catches which planted bug

- Policy with `WITH CHECK (true)`: Caught by the data matrix—company A can write a row belonging to company B. The query check isn't needed here.
- Query outside `forTenant`: Caught by the data matrix—company A gets zero rows back, not even its own. The query check isn't needed here.
- Query missing the `org_id` filter: Missed by the data matrix because row-level security still hides company B's rows. Caught by the query check, which runs as the owner (bypassing policies) and returns company B's rows too.

## How the apps worked

- Claude: two pages of orders (`claude.png`), sales by month (`claude-2-summary.png`), the refusal before I approved the permission to record orders (`claude-3-permission-needed.png`), and order `SO-1012` for 42.00 (`claude-4-create-order.png`).
- ChatGPT: two pages of orders (`chatgpt.png`), sales by month with the December order (`chatgpt-2-summary.png`), the question before it writes (`chatgpt-3-allow-order.png`), and order `SO-1013` for 12.60 (`chatgpt-4-create-order.png`).
- Hyperdrive: the live database listed the open connections as "Cloudflare Hyperdrive", signed in as `stockroom_connector`.

## Reflection

- What I learned: In step 6 I learned that a transaction saves the whole order or nothing at all, and Row-Level Security inside the database blocks another company's rows even if my code forgets a filter.
- What was hard, and how I got past it: The hard part was understanding Row-Level Security and how different checks catch different bugs (like `WITH CHECK (true)` vs. a missing `org_id` filter).
- What I will learn next on my own: Next I want to learn how to deploy and manage this full multi-tenant setup smoothly on my own in real world projects.

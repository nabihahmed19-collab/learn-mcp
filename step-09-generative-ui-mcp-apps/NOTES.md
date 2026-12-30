# Step 09 notes

Live server: https://learn-mcp-step-09.nabihahmed19.workers.dev/mcp

## What I built

- Three React widgets, built with Vite and bundled as self-contained `ui://` resources: an orders table, a sales bar chart, and an order-entry form.
- Linked `list_orders` to the orders table and `get_sales_summary` to the sales chart, so they render inline instead of as plain text.
- Added a new `open_order_form` tool that opens the order form with the company's own customers and priced products to pick from.
- The order form has a review step: fill it in, click "Review order" to see a summary and the total, then "Confirm & save" — it only calls `create_order` after that second click.

## Testing

- Companies tested: Ali Traders (Claude) and Mega2 (ChatGPT), both signed up fresh on this step's own server.
- All three widgets were tried in both clients: the orders table and sales chart rendered inline, and the order form's review-then-confirm flow worked as intended.
- Found and fixed one issue during testing: the model sometimes asked for order details in text instead of opening the form right away — tightened the tool descriptions so it opens the form immediately when the user hasn't already given every detail.
- Typecheck clean, all 115 automated tests pass.
- Screenshots: `claude.png` (Ali, in Claude: the orders table widget) and `chatgpt.png` (Mega2, in ChatGPT: the order form's review step).

## Tenant isolation

- `open_order_form` only lists its caller's own customers and products (checked by the automated cross-tenant test suite).
- The widgets show only data the signed-in company's own tools return; no widget takes a company or user ID as input.

## Reflection

What I learned building Step 9: How MCP Apps widgets work, specifically how a tool can tell the host (like Claude or ChatGPT) which interactive widget to display instead of just returning plain text, turning a simple tool call into a real usable UI right inside the chat.

What was hard, and how I got past it: Getting through the two-step order form flow and the setup steps so the widget talked cleanly to the backend tools. I got past it by breaking the flow down step by step and testing each part before moving on.

What I will check next on my own: Testing how the widgets look and behave on a phone, and checking edge cases like what the form shows when a customer has no products yet.

Hours: 3

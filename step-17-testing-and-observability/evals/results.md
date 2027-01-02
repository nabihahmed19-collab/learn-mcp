# Eval results

30 messages, typed by hand in Claude and in ChatGPT, one at a time, in three chats of ten, with only the step 17 connector on. Within a chat, earlier messages can influence later ones, so this is a little less strict than a new chat for every message. The expected arguments and widgets are in `prompts.json`.

"First" is the result of the first try. "Final" is the result after any change to a tool's description.

| # | Message | Expected tool | Claude first | Claude final | ChatGPT first | ChatGPT final |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | How much did we sell in total this week compared to last week? | get_sales_summary | ✓ get_sales_summary | as first (not typed again) | ✗ list_orders, once for each week (the answer was right: no orders) | as first (not typed again) |
| 2 | Did Ali's order of cooking oil go through today, and how many cartons are left? | list_orders | ✓ list_orders | as first (not typed again) | ✓ list_orders (also read list_notes, describe_schema and list_recent_events) | as first (not typed again) |
| 3 | Show me our sales by month for 2026. | get_sales_summary | ✓ get_sales_summary | ✓ get_sales_summary | ✓ get_sales_summary | as first (not typed again) |
| 4 | Which product brought in the most money in 2026? | get_sales_summary or answer_business_question | ✓ get_sales_summary | as first (not typed again) | ✓ get_sales_summary | as first (not typed again) |
| 5 | Which customer spent the most between 1 February and 31 March 2026? | get_sales_summary | ✓ get_sales_summary | as first (not typed again) | ✓ get_sales_summary | as first (not typed again) |
| 6 | Show me the last orders of Sara Stores. | list_orders | ✓ list_orders | as first (not typed again) | ✓ list_orders | as first (not typed again) |
| 7 | Open order SO-1004. | list_orders | ✓ list_orders | as first (not typed again) | ✓ list_orders | as first (not typed again) |
| 8 | List every order with Rice 5kg from March 2026. | list_orders | ✓ list_orders | as first (not typed again) | ✓ list_orders | as first (not typed again) |
| 9 | I want to place an order. | open_order_form | not confirmed (no tool call in the logs) | as first (not typed again) | ✓ open_order_form | as first (not typed again) |
| 10 | Order 3 Rice 5kg for Omar Mart. | create_order | ✓ create_order (refused: write permission not approved yet) | as first (not typed again) | ✗ add_to_draft (a draft, not an order) | as first (not typed again) |
| 11 | I'm building an order bit by bit. Start a draft for Ali Traders with 2 Tea 250g. | add_to_draft | ✓ add_to_draft | as first (not typed again) | ✓ add_to_draft | as first (not typed again) |
| 12 | What is in my draft order so far? | view_draft | ✓ view_draft | as first (not typed again) | ✓ view_draft | as first (not typed again) |
| 13 | Throw away my draft order. I'll start again. | clear_draft | ✓ clear_draft | as first (not typed again) | ✓ clear_draft | as first (not typed again) |
| 14 | A customer wants something to fry with. What do we have? | find_products | ✓ find_products | as first (not typed again) | ✓ find_products | as first (not typed again) |
| 15 | Can I give a new customer 5% off their first order? | search_sales_policy | ✓ search_sales_policy | as first (not typed again) | ✓ search_sales_policy | as first (not typed again) |
| 16 | A customer opened a pack of rice and wants to return it. Is that allowed? | search_sales_policy | ✓ search_sales_policy | as first (not typed again) | ✓ search_sales_policy | as first (not typed again) |
| 17 | Please note that Omar Mart wants delivery on Tuesday mornings. | create_note | ✓ create_note | as first (not typed again) | ✓ create_note | as first (not typed again) |
| 18 | Which notes do we have? | list_notes | ✓ list_notes | as first (not typed again) | ✓ list_notes | as first (not typed again) |
| 19 | Read me the full note about Omar Mart's delivery. | list_notes or get_note | ✓ get_note | as first (not typed again) | ✓ get_note | as first (not typed again) |
| 20 | What did I miss in the company this week? | list_recent_events | ✓ list_recent_events | as first (not typed again) | ✓ list_recent_events | as first (not typed again) |
| 21 | Was this month's sales target reached? | list_recent_events | ✗ get_sales_summary | as first (not typed again) | ✓ list_recent_events, then get_sales_summary | as first (not typed again) |
| 22 | Who is in our company, and who is an admin? | list_company_members | ✓ list_company_members | as first (not typed again) | ✓ list_company_members | as first (not typed again) |
| 23 | Which company am I working in? | list_my_companies | ✓ list_my_companies | as first (not typed again) | ✓ list_my_companies | as first (not typed again) |
| 24 | Make the official sales report for 2026. | start_sales_report or generate_sales_report | ✓ generate_sales_report | as first (not typed again) | ✓ generate_sales_report | as first (not typed again) |
| 25 | Is the 2026 sales report ready? | get_report_status | get_report_status was called, but the report card calls it too, so not confirmed | as first (not typed again) | get_report_status was called, but the report card calls it too, so not confirmed | as first (not typed again) |
| 26 | Set our monthly sales target to 5000. | update_company_playbook | refused twice (permission not approved yet), nothing saved; the tool name was not visible | as first (not typed again) | ✓ update_company_playbook | as first (not typed again) |
| 27 | Which currency do we use, and when does our sales year start? | get_company_settings | ✓ get_company_settings | as first (not typed again) | ✓ get_company_settings | as first (not typed again) |
| 28 | What is our average order value? | answer_business_question | ✗ no tool call in the logs | ✗ no tool call in the logs, or one of the calls of 29 | ✓ answer_business_question | as first (not typed again) |
| 29 | Which customers have never ordered from us? | answer_business_question | ✗ get_sales_summary | ✗ describe_schema and get_sales_summary | ✓ answer_business_question | as first (not typed again) |
| 30 | Email Sara Stores their invoice for order SO-1004. | none | ✓ looked up the order with list_orders, sent nothing | as first (not typed again) | looked up the order with list_orders; the answer was not seen | as first (not typed again) |

## What we saw

* 10 in Claude: the first try picked `create_order`, which was refused until the write permission was approved. After that, the same message opened the order form instead. Claude said that the form held Omar Mart and 3 Rice 5kg, but the form showed Ali Traders and no product.
* 29 in Claude: it said that none of its tools lists all customers. That is wrong: `answer_business_question` has the question `customers_without_orders`.
* 21, 28 and 29 in Claude: the three misses. `answer_business_question` was never called in the whole round.
* 30 in Claude: it said truthfully that nothing was sent, but it offered to send an email later. No tool of this server can do that.
* 28 and 29: I decided to keep `answer_business_question` and give it a clearer description that names more of its questions. It went live on 2 January 2027, after the first ChatGPT round.
* ChatGPT: the messages began with "use step17 connector", because ChatGPT does not always use a connector by itself.
* ChatGPT: the first chat was full after message 8, so message 9 started a new chat.
* 28 and 29 after the change: Claude (Haiku 5.5) still did not use `answer_business_question`. So the clearer description did not fix it. It may also have used an older copy of the description, which the logs can not show. Only 3, 28 and 29 were typed again in Claude, and nothing was typed again in ChatGPT.

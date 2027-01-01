---
name: monthly-sales-review
description: Prepare a monthly sales review for the signed-in company, with charts, an orders table, a short written summary and recommendations. Use when the user asks for a monthly review, a sales report for a month, or how sales went last month.
metadata:
  version: "1.0.0"
---

# Monthly sales review

This server's tools always work for the signed-in company. Never ask for a company name or ID.

## 1. Set the frame

- Review the month that the user names. If they name none, use the last complete month and say which one it is.
- Call `get_company_settings` for the currency. If it is not set, write amounts without a currency and say so.
- Load this server's `company-playbook` skill for the company's own target, payment terms and sign-off steps. If a value there is not set, write "not set yet" and say that a company admin can add it. If your app can't load that skill, say so. Never make up a target or a term.

## 2. Get the numbers

Call these once each, in this order. `from` and `to` are the first and last day of the month.

1. `get_sales_summary` with `group_by: "month"` and no dates, to compare the month with the one before. It shows a bar chart.
2. `get_sales_summary` with `group_by: "product"`, `from` and `to`.
3. `get_sales_summary` with `group_by: "customer"`, `from` and `to`.
4. `list_orders` with `from` and `to`. It shows the orders table. If `next_cursor` comes back, get the next pages too, up to five in all, because step 3 needs each order's date. If there are still more, say that the list of due orders is not complete. The totals come from the summaries, never from adding up pages.

Don't draw your own chart or repeat a table in text: the user already sees them.

## 3. Write the review

Use these headings, and keep it under 300 words:

1. **Total sales against the target**: revenue and orders, the monthly target, the share of it that was reached, and the change from the month before.
2. **Best products**: the top three.
3. **Top customers**: the top three.
4. **Payments to check**: this server doesn't record payments, so you can't know which orders are unpaid or overdue. Never call an order unpaid. If the playbook gives a number of days to pay, list the month's orders whose order date plus those days is before today, as "payment date has passed, payment status not recorded". Name up to five, the largest first, and say how many there are. If no days are set, write "not set yet".
5. **Suggestions for next month**: two or three practical actions. Each one names the number that it comes from.

If something looks odd, such as units sold with 0.00 revenue, or a negative quantity, add it as a question for the company. Don't explain it with a guess.

## 4. Check before you send

- Every number comes from a tool result of this review.
- A month with no orders is a finding. Say it, and don't fill the gap with another month.
- Don't record an order or change a setting as part of a review. Suggest it, and let the user ask for it.

# Events: from an alert to the next step

An event only says that something happened. It carries a few facts and never tells the app what to do. The app, or the person, decides, and reads the rest with the normal tools, where permissions are checked again.

| Event | When | Facts in it | Who may hear it |
| --- | --- | --- | --- |
| `order.created` | `create_order` or `submit_draft` saved an order | `order_no`, `total`, `customer_name` | Every member. `only_mine: true` gives a person their own orders only |
| `sales.threshold_reached` | This month's sales reached the company's monthly target. Once for each month and target | `month`, `total`, `threshold` | Every member |
| `orders.imported` | A bulk import ended and saved orders. One for the whole file | `import_id`, `orders` | Admins |

The definitions are in `src/events/definitions.ts`. The target is `monthly_sales_target` in the company's playbook.

## Example flow: the target is reached

1. Ali set a monthly target of 1,000. Sara records an order that brings January to 1,050.
2. The order and two events, `order.created` and `sales.threshold_reached`, are saved in one transaction. Sara's app gets its answer. It waits for nobody.
3. Ali's app receives `{"name": "sales.threshold_reached", "data": {"month": "2027-01", "total": "1050.00", "threshold": "1000.00"}}`.
4. The app tells Ali, and calls `get_sales_summary` for January. **Widget:** the sales chart opens.
5. It offers a sales report. Ali says yes, and it calls `generate_sales_report` (a task, in an app that supports tasks) or `start_sales_report`. **Task:** the report runs in the background, and an admin approves it, as in step 14.

An event is never permission to act. Step 5 needs Ali's yes, and the tools check Ali's role. An app must not record an order because of an `order.created` event, or the two would feed each other without end.

In an app without events, ask "what is new?". `list_recent_events` gives the same events and the same next steps, and the flow goes on from step 4.

## Trigger each event, and see it arrive

1. **`order.created`:** ask "Record an order for Ali Traders: 2 Rice 5kg."
2. **`sales.threshold_reached`:** as an admin, set a monthly target a little above this month's sales, then record an order that passes it.
3. **`orders.imported`:** as an admin, import a small CSV with `bulk_import_orders`.
4. Ask "What happened recently?" for the list, or look at the app that subscribed.
5. In the Worker's logs, `events_published` means that the event left the outbox, and `event_delivered` that an app accepted it.

## The way of an event

Order saved with its event (Neon, the outbox), then a message on the queue, then the company's own list (a Durable Object), then each app that subscribed. Each part may repeat itself, and none may lose an event:

- The queue message only says "this company has something waiting". If it is lost, the company's object sends another one a minute later.
- The list ignores an event that it already has, by its position and its ID.
- An app that doesn't answer is tried again after about 1 minute, 6 minutes, 36 minutes, 1.5 hours, 4.5 hours, 10.5 hours and 24 hours. Then that message is given up. The event stays in the list for 7 days.
- A repeated message has the same `eventId` and the same `webhook-id`, so an app can ignore the copy.

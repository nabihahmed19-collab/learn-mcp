# Step 15 notes: Events

Live server: https://learn-mcp-step-15.nabiha-ahmed-data.workers.dev/mcp

## What I built and how to run it

* Three events: `order.created` (a new order), `sales.threshold_reached` (the monthly target is reached) and `orders.imported` (one summary for a whole import).
* `events/list`, `events/poll`, `events/subscribe` and `events/unsubscribe`: how an app finds the events, asks for news, and starts or stops live alerts to its own web address.
* `list_recent_events`: the same events for an app that doesn't support them. Ask "What happened recently?"
* An order and its event are saved together in Neon. A queue then passes the event to the company's own list, and the list sends it to the apps that subscribed.
* `EVENTS.md` shows an example flow and how to trigger each event.
* How to run: `npm install`, `npm run dev` to test locally, `npm test` for the tests, `npm run deploy` to put it live.

## My decisions

* The target alert rings once for each month and target. It rings again in a new month, or after an admin raises the target and sales reach the new one.
* A person hears only about events that they are already allowed to see. In this server every member can see all orders and totals, so members can hear about them. A person can also choose only their own orders. The import summary is for admins.
* Membership and role are checked before every send. A removed person gets nothing more.
* A bulk import sends no order alerts, only one summary.
* A failed delivery is tried again for about 24 hours with growing gaps, and then marked as failed. The list goes back 7 days.
* One list per company, in one Durable Object. The other choice was one per person.
  * For: each event is stored once, and removing a person is one change in one place.
  * Against: all the apps of a big company share one object, so it sends at most 10 messages at a time and holds at most 200 subscriptions.

## Client support for events

* On 1 January 2027 the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix) listed no events support for Claude on the web and Claude Desktop. Claude Code and ChatGPT were listed.
* Claude: used the fallback tool.
* ChatGPT: the server's log shows that it asked for `events/list` and got the events. It then said "Subscription unavailable". [OpenAI's page](https://developers.openai.com/plugins/build/mcp-events) says that live events need a chat that runs in the cloud, and my free plan doesn't show one. So I used the fallback tool there too.
* So live delivery is proven by the automated tests, and not yet in an app.

## What I tested live

* Claude: as Ali, I set a monthly target of 100 and recorded two orders, 75.00 and 37.50. "What happened recently?" showed both orders and one alert, 112.50 against 100.00 (`claude.png`).
* ChatGPT: it found the same alert with the fallback tool. `chatgpt.png` shows its answer when I asked it to subscribe.

## Talking it through

Useful or annoying: a shop owner with 300 orders a day would thank you for "target reached" and "import finished" because those are rare, meaningful milestones. Getting an alert for every new order would annoy them with 300 constant pings a day.

The same alert arrives twice: the app should ignore the duplicate and only process it once. It can tell it is the same alert by checking the unique event ID (or order ID like SO-1013) and skipping any ID it has already seen.

An alert never arrives: if Ali's app was off for two days, he can catch up by calling `list_recent_events` (or polling with his last cursor/bookmark) to pull every event that happened while he was offline.

## Project defence

Video: the link will be added here.

## Reflection

What I learned: I learned how MCP Events act like a doorbell wired into the server so it records and pushes updates automatically instead of waiting to be asked, and how tests prove the wiring works even when Claude or free ChatGPT cannot show live pop-ups yet.

What was hard, and how I got past it: It was confusing not being able to actually see a live alert pop up in Claude or free ChatGPT. Thinking of it as a wired doorbell with no bell hung yet, and using the test subscriber output plus `list_recent_events` as proof, made the whole setup make sense.

What I will learn next on my own: Next, I want to look into how webhook retries and HMAC signatures work in production so a receiving app can verify an event truly came from my server and stay safe if a delivery fails.

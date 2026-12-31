# Step 12 notes: Background Work with Queues

Live server: https://learn-mcp-step-12.nabiha-ahmed-data.workers.dev/mcp

## What I built and how to run it

* `bulk_import_orders`: takes old orders as CSV text (up to 500 rows), puts them on a queue in groups of 50 rows, and answers straight away with an import ID.
* `get_import_status`: shows how many rows were saved, skipped and failed, with a reason for each problem row it lists.
* Background consumer: before saving each group, it checks that the import belongs to the company and that the person is still an admin there.
* Dead-letter queue: when a group still fails after its retries, its rows are marked as failed with a reason.
* How to run: `npm install`, `npm run dev` to test locally, `npm test` for the tests, `npm run deploy` to put it live.

## My decisions

- Price: use the old price from the file. An import records history, so using today's price would rewrite past sales totals and break accounting.
- Who may import: only the admin. Loading 500 orders at once is a high-impact action that shouldn't be open to normal members.
- Unknown product or customer: fail that row with a clear reason. Creating them automatically from typos would fill the catalog and customer list with duplicates.
- Same file imported twice: skip the duplicates and report them. Each row needs a unique order ID, so uploading the same file again doesn't double-count the orders.
- Same queue message twice: the server skips the order instead of saving it a second time, and tells the queue "done" so the message stops coming back.
- Rows that fail every time: mark them as failed with the reason, so they can be retried once the database is back.
- Who finds out: both the admin and the developer, with different messages. The admin sees in simple words how many rows were not saved and that they can retry later. The developer sees the technical details, such as the number of retries and the import ID.

## What I tested live

- Claude: the first import saved 4 rows and failed 4. The same file again saved 0, skipped 4 and failed 4.
- ChatGPT: I signed in with a second account, so it was a different company. It could not use the first company's customers. After that company got its own demo data, the same file saved 4 rows and failed 4.

## With file uploads

- The file can be much bigger. Since the file goes straight to storage instead of being pasted into the chat, Claude does not have to read every single row into its memory. It only gets a pointer saying where the file is saved.
- To stop Ali's orders.csv and MegaMart's orders.csv from mixing, I would save each file inside a separate folder path using the company ID and a unique upload ID (for example, `org_ali/import_123/orders.csv`), and verify the signed-in company before reading it.

## Reflection

- What I learned: The newest idea for me was that the same message can arrive twice. Before today, I thought a queue delivers every message exactly once. Now I know a queue promises "at least once" delivery, so the code must check a unique order ID before saving to avoid duplicate orders.
- What was hard, and how I got past it: ChatGPT failing all 8 rows was the confusing part at first. What made it clear was looking at the exact error reasons for each row instead of assuming the whole queue was broken.
- What I will learn next on my own: I am still curious about how Cloudflare R2 (file storage) connects to a Queue so that uploading a file triggers the background import automatically. I will look into it by trying a small test upload in the next step and watching the worker logs.

# Tenancy: how companies are kept apart

One server serves many companies. This file records how their data is kept apart, why, and how we know it works.

## The decision

| Customer | Example | Model | Why |
| --- | --- | --- | --- |
| Most companies | Ali Traders: 5 staff, small budget | Shared tables with row-level security | Cheapest to run, one migration to maintain, and the policies keep each company's rows locked away from the others |
| An enterprise company | MegaMart: 900 staff, a contract for separate data | Its own Neon database | The contract asks for separate data, and its size won't slow down smaller companies |

Three more decisions:

- **When MegaMart's database is down,** its calls fail with a clear message. They never use the shared database, because that would break the contract and could mix its data with other companies'.
- **An invited person needs a one-time code** that the admin gives to them directly, outside the app. The server sends no email, so knowing an address like `sara@ali.com` must not be enough to join.
- **The only admin can't be removed or demoted.** They must make another person an admin first, or nobody could manage the company any more.

## The three models compared

| | Shared tables + row-level security | A schema per company | A database per company |
| --- | --- | --- | --- |
| **Isolation** | Good, if every table has a forced policy and the server's role can't skip it. One bad policy can open every company | Better on paper, but one wrong `search_path` opens another company's tables | Strongest: a query can't reach another company's database |
| **Cost** | Lowest: one database for all | Low: one database for all | Highest: each database has its own compute, storage and Hyperdrive config |
| **Migrations** | Once | Once per schema, so slow with many companies | Once per database, with a script that must reach all of them |
| **Noisy neighbours** | One company's heavy report can slow the others | The same | None between databases |
| **Backups** | Restoring one company alone is hard, because its rows are mixed with others' | Possible per schema | Easy: restore that database alone |
| **Compliance** | Hard when a contract says "separate data" | Often not enough for such a contract | Fits "separate data", a chosen region and a clean deletion |

A schema per company isn't used here: it has most of the work of separate databases and not their strong isolation.

## How a request finds its company

1. The person picks a company when they connect. The access token holds it for its whole life. No tool can switch it.
2. On every request, `src/tenant/context.ts` reads the membership, the role and the tier from the database, and makes one tenant context: company, person, role, tier.
3. `src/tenant/database.ts` turns that context into a database connection, and sets the company for one transaction. Tools don't know which database they use.
4. A database name that the router doesn't know is an error, never the shared database.

The list of dedicated companies (the `tenants` table) is in the sign-in database, D1, and not in Neon. Every request already reads that database to check the membership, so this adds no extra trip, and a dedicated company doesn't depend on the shared database. Only an operator can change it.

## Every place that touches company data

| Place | How it gets the company |
| --- | --- |
| Sales tools (orders, summaries, questions, schema) | `forTenant()`: a filter on `org_id` in each query, and row-level security behind it |
| Company settings | Neon under the same policy, with a copy in Workers KV under `org:<company>:settings` |
| The `company-playbook` skill | Neon under the same policy, read for each `skills/list`, `skills/get` and `resources/read`. Its address is the same for every company and holds no ID. Answers are `cacheScope: "private"`, and nothing is copied to Workers KV |
| The `monthly-sales-review` skill | Shared by everybody, so it holds no company's data. It names only tools that work for the signed-in company |
| Notes tools and note resources | Workers KV keys that start with `org:<company>:user:<person>:note:` |
| Members, roles and invitations | The company from the tenant context, in every query on the sign-in database |
| `list_my_companies` | The signed-in person's own memberships only |
| The `summarize_notes` prompt | Reads no company data. It only writes a message |
| Logs | A company ID, tier and database name. No names, emails or rows |
| Draft orders and the write limit | A Durable Object named by `tenantObjectName()` from the company and the person |
| Bulk imports: the message | `TenantEnvelope` (company, person, request) made from the tenant context. The CSV has no company in it, and a `company` column would be refused with the header |
| Bulk imports: the consumer | The company from the envelope only. It checks that the import belongs to that company and person, then asks the database again whether the person is still an admin there, before each message is saved |
| Import results (`imports`, `import_rows`) | Neon under the same policy. `get_import_status` shows a person their own imports only |
| Report runs: the job | The same envelope as the run's parameters. The run's ID, made by `tenantRunId()`, holds the company too, and the job stops if the two don't match |
| Report runs: each step | The company from the envelope, through the tenant router. Right before publishing, the job asks the database again: is the approver still an admin there, and the starter still a member? |
| Reports (`sales_reports`) | Neon under the same policy. A draft is shown to its maker and the admins only. Everybody in the company sees a published one |
| Tasks: check, answer, cancel | The company from the tenant context, never from the ticket. The run's name is built from that company and the ticket, so another company's ticket leads nowhere. Only the starter and the admins can check or cancel, and only the starter can answer |
| Events: the outbox (`company_events`, `company_event_state`) | Neon under the same policy. Written in the transaction of the order, so for the order's company |
| Events: the queue message | The same envelope, and no event in it. The consumer opens the company from the envelope. It doesn't check the person: an order stays true after they leave |
| Events: the company's list and its subscriptions | One Durable Object per company, named `org:<company>:events` from the verified company ID. A cursor or a subscription ID from another company means nothing in it |
| Events: before every send | The database is asked again: is this subscriber still in this company, and may their role hear this event? If not, the subscription ends and nothing is sent. If the database can't answer, nothing is sent yet |

## Known limits

- **Emails are not verified.** The server sends no email. An invitation needs an account with the invited email *and* the one-time code. So whoever gets the code and signs up with that email first can join. Send the code in a private message. It works once, for 48 hours, and only its hash is stored.
- **Settings can be old for a short time.** A change clears the copy in KV, but another location can show the old value for a minute or so. The copy never lives longer than 5 minutes. So settings must never decide who may do what.
- **The address of an app can move at the last moment.** Before each send we look up where the name leads, and refuse private addresses. A Worker can't then connect to exactly that address, so a name that changes in that instant isn't caught. What is left to protect us: https with a valid certificate for that name, no redirects, no answers shown to anybody, and a Worker that runs in Cloudflare's network and not inside ours.
- **Disconnecting an app doesn't stop its subscription at once.** It can't be renewed any more, so it ends within 24 hours. Removing the person from the company stops it at the next event.
- **A removed person's import stops, but keeps what it saved.** Rows that were saved while they were still an admin stay. The import is marked refused, with the reason.
- **Removing a person keeps their notes.** Nobody can open them, but they stay in KV until somebody deletes them.
- **Moving a company to its own database is an operator's job.** Its rows must be moved first, and then its line added to `tenants`. No tool does this.
- **Closing a company is not built.** An operator would stop its sign-ins, export what the contract asks for, delete its data in Neon, KV and D1, and record it.

## Test results

Run again in step 17, on 2 January 2027 (UTC), in three groups: **299 tests passed**, one of them on a second run with more time. The database tests ran against two real Neon dev databases, one shared and one dedicated.

| What was tried, as company A against company B | Result |
| --- | --- |
| Read B's data through every reading tool, the note list and the settings, in both directions | Nothing of B's was shown |
| Guess B's order number, customer name, note ID or note address | Nothing found |
| Use B's KV key as a note ID | Refused |
| Name B in a tool's input (`org_id`, `company`, `user_id`) | Changed nothing. No tool has such an input |
| Record an order for B's customer | Refused, and nothing was saved |
| Run a query with its company filter removed | Row-level security still hid B's rows |
| Read, change, delete, write or give away rows in each of the 17 tables, on both databases | Refused, or no rows touched |
| Connect to a company that the person is not in | Refused |
| Call a tool after being removed, with a token that is still good | Refused at the next call (403) |
| Call an admin tool after being demoted | Refused at the next call |
| Use a company whose database can't be reached | A clear error. The shared database was not used |
| Two admins remove each other at the same moment | One admin was left |
| Remove a person halfway through their import, and separately demote one | The first 50 rows stayed, the other 10 were refused, and the import said why |
| Send a queue message with another company's name on this company's import | Nothing was written in either company |
| Read or approve another company's report with its run ID | Not found |
| Start a report run with another company's name in its parameters | The run stopped, and nothing was touched |
| Check, answer or cancel another company's task, or a colleague's, with its ticket | "Task not found", the same as for a ticket that was never made |
| Remove the starter while the task waits for their yes | The task was cancelled with a reason, whatever they answered |
| Demote or remove the approver, or remove the starter, between approval and publishing | The report was refused with a reason, and not published |
| Subscribe two companies with the same app address, and record an order in one | Only the subscription of that company got the event |
| Use another company's events through a cursor, `list_recent_events` or `events/unsubscribe` | Nothing of the other company was shown or stopped |
| Remove a subscriber, also while a message waits for its next try | Nothing more was sent. Their app was told only that it ended |
| Demote an admin who hears about imports | The import event was not sent. The order event still was |
| Use a confirmation that an admin of another company got, for the same person | Refused. Nobody was removed in either company |

**Would these tests notice a real leak?** In step 16, the company and the person were left out of the confirmation's seal on purpose, and the test failed, as it should. In step 15, four bugs were planted on purpose: no check of the person before a send, no check for duplicates, a target that rings at every order, and one events list for all companies. The tests caught all four. In step 14 the check that the starter is still in the company was switched off on purpose, and its test failed, as it should. Three bugs were planted on purpose: a policy that lets anything be written, a query outside the company's transaction, and a query with no company filter. The tests caught all three, on both databases.

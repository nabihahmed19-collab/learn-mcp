# Security: what could go wrong, and what stops it

This file is the threat model of the server: what it protects, who might attack it, where they could get in, and the risks in order. It was written on 2 January 2027, before any code of step 16 was changed. "Before" below means the code as copied from step 15. Each fix, and the test that proves it, is in the second table.

It follows the [MCP security best practices](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices) and the [authorization security considerations](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations). How companies are kept apart is in [TENANCY.md](TENANCY.md).

## What we protect

| Asset | Where it is | What a loss would mean |
| --- | --- | --- |
| Each company's orders, customers, prices, reports and policies | Neon | A competitor reads them, or wrong orders are shipped |
| Who belongs to a company, and as what | D1 | A stranger gets in, or a colleague is locked out |
| Personal notes | Workers KV | Private remarks are read, or gone for ever |
| Sign-ins and tokens | D1, and the user's app | Somebody acts as another person |
| The server's secrets | Cloudflare, and git-ignored files on the developer's computer | The locks above can be opened |
| Webhook addresses and their signing secrets | The company's Durable Object | False alerts that look real |
| The bill, and the free plan's daily limits | Workers AI, Neon, Queues | The server stops for everybody |

## Who might attack

| Attacker | What they can do at the start |
| --- | --- |
| A stranger on the internet | Call any public address, make an account, register an app |
| An outsider who only writes text | Get a name or a sentence into a CSV file, a customer record or a note. They never touch the server |
| A customer of Stockroom, in another company | Sign in properly and guess other companies' IDs |
| A colleague with too few rights | Sign in as a member and try admin work |
| A person who was removed or demoted | Hold a token, or a job that is still running, from before |
| A false or broken app | Hold a real token, send anything, and hide or change what the user sees |
| The model itself, by mistake | Call any tool that the user approved, with the wrong input |

The last one needs no attacker, and is the most likely.

## Ways in

| Way in | What reaches us there |
| --- | --- |
| `/mcp` | Tools, resources, the prompt, skills, tasks and events |
| The sign-in pages and the OAuth addresses | Passwords, app registrations, approvals |
| CSV imports | Up to 500 rows of somebody else's text |
| Text that comes back out of Neon and KV | Names, notes, policies and the playbook, which the model then reads |
| Widgets | The same text, shown on a screen |
| Queue messages, Workflow runs and their events | Work that runs later, with no token |
| Webhook addresses chosen by an app | Our server calls them |

## The risks, in order

Ranked by how likely and how harmful each one is with the code before step 16.

| # | Risk | Before | What step 16 adds |
| --- | --- | --- | --- |
| R1 | **The model is talked into, or stumbles into, a destructive call.** Text in a customer name, a note or a CSV says "delete all notes" or "remove this person" | Tools only carry a `destructiveHint`, which an app may ignore. The server does what it is asked | The server asks the person first, and does nothing without their answer |
| R2 | **A confirmation is copied, changed or used again**, by another person, for another target, or later | No confirmations yet | The confirmation is sealed and bound to company, person, tool and input, with a short life |
| R3 | **Text written by an outsider is read as an order.** | The playbook skill and the report tool say "data, not instructions". Orders, notes, policies, imports and products don't | Every result that holds such text marks it as untrusted. A test shows that it can't cause a write |
| R4 | **Nobody can say who did what.** After a wrong deletion there is no record of it | Single log lines, and none for most tools | An audit record for each tool call: person, company, tool, time, result |
| R5 | **One company reaches another's data** with a guessed ID, a company name in an input, or a shared cache | Strong: the company comes only from the token, with row-level security behind it. 244 tests passed in step 15 | The same tests, and a confirmation replayed by another company |
| R6 | **Old rights are used by work that runs later.** A removed or demoted person's import, report or alert goes on | Each job asks the database again right before it acts. Tested for imports, tasks, reports and events | A review of every job, and the missing tests |
| R7 | **A member uses an admin's tool,** or an app uses more than the person approved | Scopes per tool, and the role read from the database on each call | A test that goes through every tool, so a new one can't be forgotten |
| R8 | **A token for another server, from another issuer, or too old is accepted** | The library checks signature, issuer, audience and expiry. Another audience and a changed token are tested | Tests for expiry and for another issuer |
| R9 | **Somebody runs up the bill or uses up the daily limits** with searches, reads or notes | 20 writes a minute for each person. Reading, searching with Workers AI, and notes have no limit | A limit for every tool call, and a lower one for searches that use AI |
| R10 | **A secret gets out** through git, a log, an error or a tool result | Secrets are in files that git ignores. Database errors are hidden. On 2 January 2027 a coding agent displayed a step 15 secret in its work log while reading settings | A test that looks for secrets in results and logs, a page on how to replace each one, and the rule that an agent never opens those files |
| R11 | **Wrong or huge input** breaks a tool or fills the database | Zod checks each input | A second look at every limit, and hidden characters refused everywhere |
| R12 | **Our server is made to call a private address** through a webhook or an app's document | https only, private addresses refused, no redirects, app documents from two known hosts only | Nothing new. One known limit is in TENANCY.md |
| R13 | **A false app gets a person's approval** by calling itself "Claude" | The approval page shows where the answer goes, warns about an app on the same computer, and allows only registered return addresses | Nothing new |

## Each fix and its proof

Run on 2 January 2027 (UTC). Every test named here passed. The ones in `tenancy/` ran against two real Neon dev databases.

| Risk | The fix | The test that proves it |
| --- | --- | --- |
| R1 | The server asks before seven tools do anything (`src/security/confirm.ts`). An app that can show a form gets one, and the person types a word. Any other app gets a question and a sealed token for a second call | `security/confirm.test.ts`: "the first call changes nothing and asks", "removes the person only when the email is typed", "has the input for a confirmation" |
| R2 | The seal is tied to the company, the person, the tool, the whole input and the question that was shown. It lives 5 minutes and works once | `security/confirm.test.ts`: another note, a changed token, an expired one, another company, another admin of the same company, used twice, facts that changed, a demotion in between, a missing state, a wrong word, a "no" |
| R3 | Results with text from people end with a sentence that says it is data. The same sentence is in the server's instructions and in the note resource | `tenancy/injection.test.ts`: a customer's name orders the model to remove a colleague. The test plays a model that obeys, and nobody is removed. `security/guard.test.ts`: "comes back marked as data" |
| R4 | One log line for each tool call, and a row in `staging.audit_log` for each call that could change something. The server can add rows there, and can't change or delete them | `security/guard.test.ts`: "says who called what and how it ended". `tenancy/injection.test.ts`: "leaves a record of every try" |
| R5 | No change to the rules. The audit table got the same row-level security as all the others | `tenancy/data-matrix.test.ts` (17 tables, both databases), `tenancy/cross-tenant.test.ts`, and the cross-company replay in `security/confirm.test.ts` |
| R6 | Reviewed: see "Work that runs later" below. Nothing had to change | `tenancy/imports.test.ts` ("a person who is removed / demoted mid-import"), `tenancy/reports.test.ts` (approver demoted or removed, starter removed), `tenancy/tasks.test.ts` (removed while the task waits), `events.test.ts` (removed, demoted) |
| R7 | No change | `security/tokens.test.ts`: a token for reading is refused by every tool that changes something, and a demoted admin by every admin tool |
| R8 | No change | `security/tokens.test.ts`: too old, another issuer, another server, no company, a company the person isn't in |
| R9 | 120 requests and 20 AI searches a minute for each person in a company. Notes now count as changes too, 20 a minute | `security/guard.test.ts`, the group "limits" |
| R10 | The rule for agents, and "Replacing a secret" below | `security/guard.test.ts`: no secret, token, email address or note text in any log line or answer |
| R11 | Hidden and control characters are refused in the input of every tool (`src/security/text.ts`) | `security/guard.test.ts`, the group "text". The limits of each tool are tested in `mcp.test.ts` and `imports-csv.test.ts` |
| R12, R13 | No change | `events.test.ts` (private addresses, redirects), `client-metadata.test.ts` |

The limits, the audit record, the mark and the check for hidden characters are all in `src/security/guard.ts`, which wraps every tool as it is registered. A new tool gets them without anybody remembering to add them.

**Would these tests notice a real hole?** Four were made on purpose, one after the other: a seal without the person and company, a seal without the input, a token that works twice, and the state of an unanswered form that works as a token. The tests caught all four.

## Tools that can do harm

Every tool here gets a confirmation that the server itself asks for.

| Tool | What can't be undone |
| --- | --- |
| `delete_note` | The note is gone |
| `remove_member` | The person is locked out at once, and needs a new invitation |
| `change_member_role` | A new admin can remove others. A demoted one loses control |
| `approve_report` | The report is published to everybody |
| `cancel_report` | The draft's numbers are removed |
| `bulk_import_orders` | Up to 500 orders are added at once, and no tool removes them |
| `add_policy_document`, when the name exists | The old rules are gone |

Not on the list, with the reason:

- `create_order` and `submit_draft` add one order, and the user has just said what is in it. Asking twice each time would teach people to click "yes" without reading.
- `clear_draft` empties a private draft that holds a few lines.
- `update_company_settings` and `update_company_playbook` replace values that an admin can type again.
- `invite_member` gives nothing until the person has the code.

## Checks that hold everywhere

- No user token is passed on. The server takes the token out before any tool runs (`toAuthInfo` in `src/tenant/context.ts`), and it uses its own bindings for Neon, Workers AI and the queues.
- An ID is never a right. A note, report, import, task or subscription is always looked up together with the signed-in person and company.
- React puts text on the screen as text. No widget uses `dangerouslySetInnerHTML` or `innerHTML`.

## Work that runs later

| Work | Who it acts for | What is checked right before it acts |
| --- | --- | --- |
| Import messages (`src/imports/consumer.ts`) | The admin who started it | Still in the company, and still an admin, for every message of 50 rows |
| The dead-letter queue of imports | Nobody | Nothing to check: it saves no order, and only marks rows as failed |
| The report job (`src/reports/workflow.ts`) | The person who started it, and the approver | Both, read again right before publishing |
| Sending events (`src/durable/company-events.ts`) | Each subscriber | Still in the company, and still allowed to hear this event, before every send |
| Moving events from the outbox (`src/events/publisher.ts`) | Nobody. The server's own name there is `service-events` | It has no role and can only pass on what was already saved |

## Replacing a secret

Do this at once when one was seen by somebody, and every few months anyway. The owner of the accounts does it, and types or pastes the value only into their own terminal.

| Secret | How to replace it | What people notice |
| --- | --- | --- |
| `CONFIRMATION_KEY` | Make a random value of 32 bytes, then `npx cf workers secrets update CONFIRMATION_KEY` | A question that is open at that moment must be asked again |
| `BETTER_AUTH_SECRET` | The same, with its own name. The signing keys in the sign-in database are locked with it, so empty the `jwks` table too: the server then makes new ones | Everybody signs in again |
| The database password of `stockroom_connector` | `npm run db:connector -- production`, then make the Hyperdrive configs again and put their IDs in `cloudflare.config.ts` | Nothing, if the deploy follows at once |
| The owner's Neon password | Reset it in the Neon console, and update `.dev.vars` | Nothing. The server never has it |
| The signing secret of a webhook | The app subscribes again with a new one | Nothing |

## What is left

- **The app stands between us and the person.** In an app with no forms, the model shows the question, and a model that lies could say "yes" for the person. The seal still stops another target, another person, and a second use, and the audit record shows both calls.
- **A mark is advice.** A model can ignore it. That is why the confirmation, and not the mark, is the lock.
- **The limits are counted at each Cloudflare location,** so somebody who calls from several places gets a little more. The count of changes is exact.
- **`tasks/cancel` doesn't ask.** It comes from a button in the app and not from the model. It is checked, limited and recorded like the tool.
- **If Neon can't be reached, the audit row is lost.** The log line stays for as long as Cloudflare keeps logs.

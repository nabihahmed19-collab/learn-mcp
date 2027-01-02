# Observability: where to look when something breaks

Everything is kept by Cloudflare, for the Worker `learn-mcp-step-17`. In the dashboard: **Workers & Pages**, the Worker, then **Observability**.

| What you have | What it answers |
| --- | --- |
| **Logs** | What happened, for which company and person |
| **Traces** | Where one call spent its time, and where it broke |
| **Metrics** | How many requests, how many errors, how much CPU time |
| **Audit log** (`staging.audit_log` in Neon) | Who changed what. It stays after the logs are gone |

## What is logged

Each tool call writes one line:

```json
{ "event": "tool_call", "org": "<company ID>", "user": "<user ID>", "role": "admin", "tool": "list_orders", "outcome": "done", "error": null, "target": null, "ms": 212 }
```

* `outcome` is `done`, `asked` (the server wanted a confirmation first), `refused`, `limited` (too many calls) or `failed`.
* `error` is the type of the error, such as `SalesDatabaseError`. The error's message is left out, because it can hold a customer's data.
* No line holds a name, an email, a note, a token or a tool's input. `test/security/guard.test.ts` checks that.

## What is traced

Cloudflare adds spans for KV, D1, and calls to other servers. These are ours:

| Span | The work |
| --- | --- |
| `tool <name>` | One tool call, from the checks to the answer |
| `neon transaction` | One transaction for one company |
| `queue send events`, `queue send imports` | Putting work on a queue |
| `queue message events`, `queue message import` | Doing that work later |
| `workflow start report`, `workflow send answer`, `workflow send approval` | Talking to the report job |

Work that runs later has a trace of its own. Join it to the call that started it by the company, and by the `request`, `import` or `run` ID in the log lines.

## When somebody reports a problem

| They say | Look for | Then |
| --- | --- | --- |
| "It says the database could not finish" | `tool_call` with `error` = `SalesDatabaseError` | The line "Sales database error, code" in the same request has the Postgres code. Check Neon and Hyperdrive |
| "It is slow" | The trace of a slow `tool_call` (`ms`) | The longest span is the cause. Neon needs about a second to wake up after a quiet time |
| "My import doesn't finish" | `import_retry`, `import_dead_letter` | A dead letter means that all tries failed. `get_import_status` shows the reason for each row |
| "My report is stuck" | `report_drafted`, `report_failed`, with the `run` ID | A drafted report waits for an admin. That is not an error |
| "My app gets no events" | `events_queue_failed`, `events_publish_retry` | The events are still safe in the outbox, and go out with the next message |
| "It refused me" | `tool_call` with `refused` or `limited` | Check the person's `role` in the line |
| "The AI picked the wrong tool" | No error at all: that is the point | Add the message to `evals/prompts.json`, and change the tool's description |
| "Who deleted this?" | `staging.audit_log` | It holds the person, the tool and the time |

## Commands

```bash
npx cf observability tail        # live logs
npx cf o11y telemetry query      # search the stored logs and traces
```

## What this can't show

* Logs and traces are deleted after some days. Only the audit log stays.
* A wrong number with no error looks healthy here. `verification/oracle.md` is the check for that.
* Nobody is warned when errors rise. Somebody has to look.

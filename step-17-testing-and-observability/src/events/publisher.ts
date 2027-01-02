import { z } from "zod";
import { span } from "../telemetry.ts";
import { findCompany } from "../tenant/context.ts";
import { forTenant, openSales } from "../tenant/database.ts";
import { type TenantEnvelope, toEnvelope } from "../tenant/names.ts";
import { type CompanyEvents, openCompanyEvents } from "./company.ts";
import { markPublished, waitingEvents } from "./outbox.ts";

// The way of an event: outbox (Neon) -> queue -> the company's own list (Durable Object) -> apps.
// The queue message carries no event, only "this company has something waiting". The outbox stays
// the one true record, so a lost or repeated message loses and doubles nothing.

export type EventMessage = { envelope: TenantEnvelope };
const messageSchema = z.object({ envelope: z.object({ orgId: z.string().min(1), userId: z.string().min(1), requestId: z.string().min(1) }) });

/** The name that the server itself uses when no person asked for the work. It has no rights. */
export const SERVICE = "service-events";

/**
 * Runs a change that may write events, then tells the queue. The company's object is told first:
 * if this Worker stops right after the change is saved, that object looks again a minute later.
 * Neither step may ever make the change itself fail or wait for an app.
 */
export async function withEvents<T>(queue: Queue<EventMessage>, tenant: { orgId: string; userId: string }, work: () => Promise<T>): Promise<T> {
	const list = openCompanyEvents(tenant);
	await list.expectEvents().catch((error) => problem("events_watch_failed", tenant.orgId, error));
	const result = await work();
	await span("queue send events", { org: tenant.orgId }, () => queue.send({ envelope: toEnvelope(tenant, crypto.randomUUID()) })).catch((error) => problem("events_queue_failed", tenant.orgId, error));
	return result;
}

/** The queue's consumer. Cloudflare may deliver a message twice, and both times is fine. */
export async function handleEventBatch(batch: MessageBatch, env: Env): Promise<void> {
	const isDeadLetter = batch.queue.endsWith("-dlq");
	for (const message of batch.messages) {
		try {
			await span("queue message events", { queue: batch.queue, attempt: message.attempts }, () => (isDeadLetter ? lookAgainLater(message.body) : publish(message.body, env)));
			message.ack();
		} catch (error) {
			problem("events_publish_retry", "", error, message.attempts);
			message.retry({ delaySeconds: Math.min(10 * 2 ** (message.attempts - 1), 600) });
		}
	}
}

const PAGE = 100;

async function publish(body: unknown, env: Env): Promise<void> {
	const envelope = read(body);
	if (!envelope) return;
	// The company must still exist. The person is not checked here: they recorded the order while
	// they were allowed to, and it stays true after they leave. Who may HEAR it is a question for
	// each subscriber, and the company's object asks it before every single send.
	const company = await findCompany(env.AUTH_DB, envelope.orgId);
	if (!company) return log("events_no_company", envelope);
	const sales = openSales(env, { ...company, userId: envelope.userId });
	const list: CompanyEvents = openCompanyEvents(company);
	for (;;) {
		const events = await forTenant(sales, (client) => waitingEvents(client, sales.orgId, PAGE));
		if (events.length === 0) return;
		// First hand them over, then mark them. If the mark fails, they are handed over again, and
		// the list ignores what it already has.
		const added = await list.accept(events);
		await forTenant(sales, (client) => markPublished(client, sales.orgId, events.map((event) => event.position)));
		log("events_published", envelope, { events: events.length, added });
		if (events.length < PAGE) return;
	}
}

/** After the last retry. The events are still safe in the outbox, so this only plans a later look. */
async function lookAgainLater(body: unknown): Promise<void> {
	const envelope = read(body);
	if (!envelope) return;
	await openCompanyEvents(envelope).expectEvents(60 * 60_000);
	log("events_dead_letter", envelope);
}

function read(body: unknown): TenantEnvelope | undefined {
	const { data } = messageSchema.safeParse(body);
	if (!data) console.error(JSON.stringify({ event: "events_unreadable" }));
	return data?.envelope;
}

const log = (event: string, envelope: TenantEnvelope, more: object = {}) => console.log(JSON.stringify({ event, org: envelope.orgId, request: envelope.requestId, ...more }));
const problem = (event: string, org: string, error: unknown, attempt?: number) =>
	console.error(JSON.stringify({ event, org, attempt, error: error instanceof Error ? error.name : "unknown" }));

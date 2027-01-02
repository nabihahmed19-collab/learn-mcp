import { span } from "../telemetry.ts";
import { findCompany, reopenEnvelope } from "../tenant/context.ts";
import { forTenant, openSales } from "../tenant/database.ts";
import { withEvents } from "../events/publisher.ts";
import { messageSchema } from "./message.ts";
import { giveUpOnRows, importState, saveRows, stopImport } from "./queries.ts";

/**
 * Runs in the background, long after the tool has answered. Each message succeeds or fails alone.
 *
 * Which errors are tried again? Only the ones that time can fix: a database that is asleep, busy
 * or out of reach. They throw, and the message comes back later. A bad row, a person who left or
 * a message we can't read stays wrong however often we try, so those are recorded and acknowledged.
 */
export async function handleImportBatch(batch: MessageBatch, env: Env): Promise<void> {
	const isDeadLetter = batch.queue.endsWith("-dlq");
	for (const message of batch.messages) {
		try {
			await span("queue message import", { queue: batch.queue, attempt: message.attempts }, () => (isDeadLetter ? handleDeadLetter(message.body, env) : handleImport(message.body, env)));
			message.ack();
		} catch (error) {
			// forTenant has already hidden what the database said, so this can't log a row.
			console.error(JSON.stringify({ event: "import_retry", queue: batch.queue, attempt: message.attempts, error: error instanceof Error ? error.name : "unknown" }));
			// 10, 20, 40 seconds: longer each time, so a struggling database gets room.
			message.retry({ delaySeconds: Math.min(10 * 2 ** (message.attempts - 1), 300) });
		}
	}
}

async function handleImport(body: unknown, env: Env): Promise<void> {
	const opened = await open(body, env);
	if (!opened) return;
	const { sales, envelope, importId, rows } = opened;

	// 1. Does this import belong to this company and this person? If not, touch nothing.
	const state = await forTenant(sales, (client) => importState(client, sales, importId));
	if (state !== "running") return log("import_ignored", envelope, importId, { state: state ?? "not found" });

	// 2. May this person still import, right now? They could when it started, but that was then.
	const person = await reopenEnvelope(env.AUTH_DB, envelope);
	if (person?.role !== "admin") {
		const reason = person
			? "The person who started this import is no longer an admin of this company, so the remaining rows were not imported."
			: "The person who started this import is no longer in this company, so the remaining rows were not imported.";
		await forTenant(sales, (client) => stopImport(client, sales, importId, "refused", reason));
		return log("import_refused", envelope, importId, { role: person?.role ?? "none" });
	}

	// 3. Save. The orders and their outcomes are one transaction, so a retry can't save half twice.
	const saved = await withEvents(env.EVENTS, sales, () => forTenant(sales, (client) => saveRows(client, sales, importId, rows)));
	log("import_rows", envelope, importId, saved);
}

/** After the last retry, a message lands here. Its rows are marked failed, so the import ends. */
async function handleDeadLetter(body: unknown, env: Env): Promise<void> {
	const opened = await open(body, env);
	if (!opened) return;
	const { sales, envelope, importId, rows } = opened;
	// It creates no orders, so it needs no check of the person: it only tells them the truth.
	const failed = await withEvents(env.EVENTS, sales, () => forTenant(sales, (client) => giveUpOnRows(client, sales, importId, rows)));
	log("import_dead_letter", envelope, importId, { failed });
}

/** Reads a message and opens its company's database. The company comes from the envelope only. */
async function open(body: unknown, env: Env) {
	const parsed = messageSchema.safeParse(body);
	if (!parsed.success) {
		console.error(JSON.stringify({ event: "import_unreadable" }));
		return null;
	}
	const { envelope, importId, rows } = parsed.data;
	const company = await findCompany(env.AUTH_DB, envelope.orgId);
	if (!company) {
		log("import_no_company", envelope, importId);
		return null;
	}
	return { sales: openSales(env, { ...company, userId: envelope.userId }), envelope, importId, rows };
}

const log = (event: string, envelope: { orgId: string; requestId: string }, importId: string, more: object = {}) =>
	console.log(JSON.stringify({ event, org: envelope.orgId, request: envelope.requestId, import: importId, ...more }));

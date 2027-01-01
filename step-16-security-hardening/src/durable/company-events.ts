import { DurableObject } from "cloudflare:workers";
import { type EventName, type Filter, matches, mayHear, type StoredEvent } from "../events/definitions.ts";
import { SERVICE } from "../events/publisher.ts";
import { messageId, post, type Problem, type Target, verifyCallback } from "../events/webhook.ts";
import { reopenEnvelope } from "../tenant/context.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** How long an app can come back and ask "what did I miss?". */
const KEEP_MS = 7 * DAY;
/** When to try again, counted from the first try: 1 minute, then longer and longer, until a day has passed. */
const RETRY_AFTER = [1 * MINUTE, 6 * MINUTE, 36 * MINUTE, 96 * MINUTE, 276 * MINUTE, 636 * MINUTE, DAY];
const LONGEST_SUBSCRIPTION = DAY;
const SHORTEST_SUBSCRIPTION = 5 * MINUTE;
/** An old signing secret stays good for this long after an app changes it. */
const OLD_SECRET_MS = 10 * MINUTE;
const MOST_PER_PERSON = 20;
const MOST_PER_COMPANY = 200;
/** One run sends this many. Each one makes up to four outside calls, and a free plan allows 50. */
const SENDS_PER_RUN = 10;

type Row = Record<string, SqlStorageValue>;
type Subscription = {
	id: string; user_id: string; name: EventName; filter: string; url: string; secret: string; old_secret: string | null; old_secret_until: number;
	chatgpt: number; expires_at: number; last_ok_at: number | null; last_problem: Problem | null; failed_since: number | null;
};
type Delivery = { subscription_id: string; position: number; message_id: string; attempts: number; first_at: number; next_at: number };

export type Ask = { name: EventName; filter: Filter; userId: string; cursor: string | null; maxAgeMs?: number | undefined };
export type NewSubscription = Ask & { url: string; secret: string; ttlMs?: number | null | undefined; chatgpt: boolean };
export type Granted = {
	id: string; refreshBefore: string; cursor: string; truncated: boolean;
	deliveryStatus?: { active: boolean; lastDeliveryAt: string | null; lastError: string | null; failedSince?: string };
};
export type Recent = { events: Omit<StoredEvent, "causedBy">[]; cursor: string; truncated: boolean; hasMore: boolean };

const iso = (time: number) => new Date(time).toISOString();

/**
 * One object per company, named by openCompanyEvents() from the verified company ID. It keeps the
 * events of the last 7 days, who subscribed, and what still has to be sent. It never reads Neon.
 * The queue hands events to accept(), and alarm() sends them, so no tool call waits for an app.
 *
 * Every method is public over RPC, but only inside this Worker. The callers have already checked
 * the person for this request. Before each send there is no request, so #deliver() checks again.
 */
export class CompanyEvents extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		ctx.blockConcurrencyWhile(async () => {
			this.#sql(`CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value INTEGER NOT NULL)`);
			this.#sql(`CREATE TABLE IF NOT EXISTS events (position INTEGER PRIMARY KEY, event_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, caused_by TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL)`);
			this.#sql(`CREATE TABLE IF NOT EXISTS subscriptions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, filter TEXT NOT NULL, url TEXT NOT NULL, secret TEXT NOT NULL,
				old_secret TEXT, old_secret_until INTEGER NOT NULL DEFAULT 0, chatgpt INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_ok_at INTEGER, last_problem TEXT, failed_since INTEGER)`);
			// An address that agreed, for one person. Another person must ask it again.
			this.#sql(`CREATE TABLE IF NOT EXISTS verified (user_id TEXT NOT NULL, url TEXT NOT NULL, until INTEGER NOT NULL, PRIMARY KEY (user_id, url))`);
			// One row for each message that was not accepted yet. A delivered one is deleted.
			this.#sql(`CREATE TABLE IF NOT EXISTS deliveries (subscription_id TEXT NOT NULL, position INTEGER NOT NULL, message_id TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
				first_at INTEGER NOT NULL, next_at INTEGER NOT NULL, PRIMARY KEY (subscription_id, position))`);
		});
	}

	#sql<T extends Row>(query: string, ...values: SqlStorageValue[]): T[] {
		return [...this.ctx.storage.sql.exec<T>(query, ...values)];
	}
	#get = (key: string) => this.#sql<{ value: number }>("SELECT value FROM kv WHERE key = ?", key)[0]?.value ?? 0;
	#set = (key: string, value: number) => this.#sql("INSERT INTO kv VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, value);

	/** The company, read from this object's own name, so it can't be mixed up with another one. */
	get #orgId(): string {
		const [org, orgId, kind] = this.ctx.id.name?.split(":") ?? [];
		if (org !== "org" || !orgId || kind !== "events") throw new Error("This object has no company.");
		return orgId;
	}

	// --- events coming in ---

	/**
	 * "Something may be written to the outbox now." If the message on the queue gets lost, alarm()
	 * sends a new one after `delay`. It always does so once, also when all went well, because that
	 * is cheaper than being wrong about it.
	 */
	async expectEvents(delay = MINUTE): Promise<void> {
		const now = Date.now();
		this.#set("expected_at", now);
		this.#set("look_at", Math.min(this.#get("look_at") || Number.MAX_SAFE_INTEGER, now + delay));
		await this.#plan();
	}

	/** Takes events from the outbox. One that is already here is ignored. Returns how many were new. */
	async accept(events: StoredEvent[]): Promise<number> {
		const now = Date.now();
		this.#sql("DELETE FROM subscriptions WHERE expires_at <= ?", now);
		let added = 0;
		for (const event of events) {
			// It was here before, and was cleared out after 7 days. Without this, a copy would look new.
			if (event.position <= this.#get("pruned")) continue;
			const isNew = this.#sql("INSERT INTO events VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING position",
				event.position, event.eventId, event.name, event.causedBy, JSON.stringify(event.data), Date.parse(event.timestamp));
			if (isNew.length === 0) continue;
			added++;
			this.#set("head", Math.max(this.#get("head"), event.position));
			for (const one of this.#sql<Subscription>("SELECT * FROM subscriptions WHERE name = ?", event.name)) {
				if (matches(event, JSON.parse(one.filter) as Filter, one.user_id)) this.#queue(one, event.position, event.eventId, now);
			}
		}
		await this.#plan();
		return added;
	}

	/** ChatGPT wants the event's ID as the message's ID. The standard wants a random one. */
	#queue(one: Pick<Subscription, "id" | "chatgpt">, position: number, eventId: string, now: number): void {
		this.#sql("INSERT INTO deliveries (subscription_id, position, message_id, first_at, next_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
			one.id, position, one.chatgpt ? eventId : messageId(), now, now);
	}

	// --- reading, for events/poll and list_recent_events ---

	async recent({ names, filter, userId, cursor, maxAgeMs, limit }: Omit<Ask, "name"> & { names: EventName[]; limit: number }): Promise<Recent> {
		const { after, truncated } = this.#start(cursor, maxAgeMs);
		const found = this.#find(names, filter, userId, after, limit + 1);
		const events = found.slice(0, limit);
		const hasMore = found.length > limit;
		return { events: events.map(({ causedBy: _, ...event }) => event), cursor: String(hasMore ? events.at(-1)!.position : this.#get("head")), truncated, hasMore };
	}

	/** The newest events, newest first, for somebody who has no cursor. */
	async newest({ names, userId, limit }: { names: EventName[]; userId: string; limit: number }): Promise<Recent> {
		this.#prune();
		const found = this.#find(names, {}, userId, 0, limit + 1, "DESC");
		return { events: found.slice(0, limit).map(({ causedBy: _, ...event }) => event), cursor: String(this.#get("head")), truncated: false, hasMore: found.length > limit };
	}

	#find(names: EventName[], filter: Filter, userId: string, after: number, limit: number, order: "ASC" | "DESC" = "ASC"): StoredEvent[] {
		return this.#sql<{ position: number; event_id: string; name: string; caused_by: string; data: string; at: number }>(
			`SELECT * FROM events WHERE position > ? AND name IN (${names.map(() => "?").join(", ") || "NULL"}) AND (? = 0 OR caused_by = ?) ORDER BY position ${order} LIMIT ?`,
			after, ...names, filter.only_mine ? 1 : 0, userId, limit,
		).map((row) => ({ position: row.position, eventId: row.event_id, name: row.name as EventName, causedBy: row.caused_by, data: JSON.parse(row.data), timestamp: iso(row.at) }));
	}

	/** Where to begin. "Truncated" is the honest answer when older events are already gone. */
	#start(cursor: string | null, maxAgeMs: number | undefined): { after: number; truncated: boolean } {
		this.#prune();
		const head = this.#get("head");
		if (cursor === null) return { after: head, truncated: false };
		const asked = Number(cursor);
		if (asked > head) return { after: head, truncated: true }; // not a cursor that we gave
		const oldest = this.#get("pruned");
		const tooOld = maxAgeMs === undefined ? 0 : (this.#sql<{ position: number | null }>("SELECT max(position) AS position FROM events WHERE at < ?", Date.now() - maxAgeMs)[0]?.position ?? 0);
		const after = Math.max(asked, oldest, tooOld);
		return { after, truncated: after > asked };
	}

	#prune(): void {
		const old = Date.now() - KEEP_MS;
		const last = this.#sql<{ position: number | null }>("SELECT max(position) AS position FROM events WHERE at < ?", old)[0]?.position;
		if (!last) return;
		this.#set("pruned", Math.max(last, this.#get("pruned")));
		this.#sql("DELETE FROM events WHERE position <= ?", last);
	}

	// --- subscriptions ---

	/** Makes a subscription, or renews the same one. Nothing is sent before the address agreed. */
	async subscribe(ask: NewSubscription): Promise<{ ok: true; granted: Granted } | { ok: false; problem: Problem } | { ok: false; limit: number }> {
		const id = await this.#subscriptionId(ask);
		const isNew = () => this.#sql("SELECT 1 FROM subscriptions WHERE id = ? AND expires_at > ?", id, Date.now()).length === 0;
		if (isNew()) {
			this.#sql("DELETE FROM subscriptions WHERE expires_at <= ?", Date.now());
			const count = (rule: string, ...values: string[]) => this.#sql<{ n: number }>(`SELECT count(*) AS n FROM subscriptions ${rule}`, ...values)[0]!.n;
			if (count("WHERE user_id = ?", ask.userId) >= MOST_PER_PERSON) return { ok: false, limit: MOST_PER_PERSON };
			if (count("") >= MOST_PER_COMPANY) return { ok: false, limit: MOST_PER_COMPANY };
		}
		if (this.#sql("SELECT 1 FROM verified WHERE user_id = ? AND url = ? AND until > ?", ask.userId, ask.url, Date.now()).length === 0) {
			const problem = await verifyCallback({ subscriptionId: id, url: ask.url, secrets: [ask.secret] });
			if (problem) return { ok: false, problem };
			this.#sql("DELETE FROM verified WHERE until <= ?", Date.now());
			this.#sql("INSERT INTO verified VALUES (?, ?, ?) ON CONFLICT (user_id, url) DO UPDATE SET until = excluded.until", ask.userId, ask.url, Date.now() + LONGEST_SUBSCRIPTION);
		}

		// From here on there is no await, so nothing can come in between.
		const now = Date.now();
		const fresh = isNew();
		const ttl = Math.max(SHORTEST_SUBSCRIPTION, Math.min(ask.ttlMs ?? LONGEST_SUBSCRIPTION, LONGEST_SUBSCRIPTION));
		if (fresh) this.#drop(id); // an expired one of the same name, with what it still had to send
		const before = this.#sql<Subscription>("SELECT * FROM subscriptions WHERE id = ?", id)[0];
		this.#sql(
			`INSERT INTO subscriptions (id, user_id, name, filter, url, secret, chatgpt, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT (id) DO UPDATE SET secret = excluded.secret, chatgpt = excluded.chatgpt, expires_at = excluded.expires_at, last_problem = NULL, failed_since = NULL`,
			id, ask.userId, ask.name, JSON.stringify(ask.filter), ask.url, ask.secret, ask.chatgpt ? 1 : 0, now + ttl);
		if (before && before.secret !== ask.secret) this.#sql("UPDATE subscriptions SET old_secret = ?, old_secret_until = ? WHERE id = ?", before.secret, now + OLD_SECRET_MS, id);

		// A new one may first catch up from its cursor. A live one goes on where it was.
		const { after, truncated } = fresh ? this.#start(ask.cursor, ask.maxAgeMs) : { after: 0, truncated: false };
		if (fresh && ask.cursor !== null) {
			for (const event of this.#find([ask.name], ask.filter, ask.userId, after, 1000)) this.#queue({ id, chatgpt: ask.chatgpt ? 1 : 0 }, event.position, event.eventId, now);
		}
		await this.#plan();
		return {
			ok: true,
			granted: {
				id, refreshBefore: iso(now + ttl), cursor: String(this.#safeCursor(id)), truncated,
				...(before && { deliveryStatus: { active: before.failed_since === null, lastDeliveryAt: before.last_ok_at ? iso(before.last_ok_at) : null, lastError: before.last_problem, ...(before.failed_since && { failedSince: iso(before.failed_since) }) } }),
			},
		};
	}

	/** Returns false when there was nothing to stop. */
	async unsubscribe(ask: Pick<NewSubscription, "userId" | "name" | "filter" | "url">): Promise<boolean> {
		return this.#drop(await this.#subscriptionId(ask));
	}

	/** Called when a person is removed. The check before each send would stop them too, a little later. */
	async endSubscriptionsOf(userId: string): Promise<void> {
		for (const { id } of this.#sql<{ id: string }>("SELECT id FROM subscriptions WHERE user_id = ?", userId)) this.#drop(id);
		this.#sql("DELETE FROM verified WHERE user_id = ?", userId);
	}

	#drop(id: string): boolean {
		this.#sql("DELETE FROM deliveries WHERE subscription_id = ?", id);
		return this.#sql("DELETE FROM subscriptions WHERE id = ? RETURNING id", id).length > 0;
	}

	/** The same person, address, event and filter always give the same ID. Knowing it gives no rights. */
	async #subscriptionId({ userId, url, name, filter }: Pick<NewSubscription, "userId" | "url" | "name" | "filter">): Promise<string> {
		const key = new TextEncoder().encode(JSON.stringify([this.#orgId, userId, url, name, Object.entries(filter).sort(([a], [b]) => a.localeCompare(b))]));
		const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", key));
		return `sub_${[...hash.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
	}

	/** The point up to which everything arrived or was given up. Never past something still waiting. */
	#safeCursor(subscriptionId: string, except = -1): number {
		const waiting = this.#sql<{ position: number | null }>("SELECT min(position) AS position FROM deliveries WHERE subscription_id = ? AND position <> ?", subscriptionId, except)[0]?.position;
		return waiting ? waiting - 1 : this.#get("head");
	}

	// --- events going out ---

	override async alarm(): Promise<void> {
		const now = Date.now();
		if (this.#get("look_at") && this.#get("look_at") <= now) {
			try {
				await this.env.EVENTS.send({ envelope: { orgId: this.#orgId, userId: SERVICE, requestId: crypto.randomUUID() } });
				// Something was expected only just now? Then look once more, when that is surely done.
				this.#set("look_at", this.#get("expected_at") > now - MINUTE ? Date.now() + MINUTE : 0);
			} catch {
				this.#set("look_at", Date.now() + 5 * MINUTE);
			}
		}
		const due = this.#sql<Delivery>("SELECT * FROM deliveries WHERE next_at <= ? ORDER BY next_at, position LIMIT ?", now, SENDS_PER_RUN);
		// Each one is reserved for a minute, so a second run can't send it too. If this run is cut off, the
		// reservation ends and the message is tried again.
		for (const one of due) this.#sql("UPDATE deliveries SET next_at = ? WHERE subscription_id = ? AND position = ?", now + MINUTE, one.subscription_id, one.position);
		// Each one stands alone: a slow or broken app delays no other app.
		await Promise.all(due.map((delivery) => this.#deliver(delivery)));
		this.#prune();
		await this.#plan();
	}

	async #deliver({ subscription_id: id, position, message_id, attempts, first_at }: Delivery): Promise<void> {
		const find = () => this.#sql<Subscription>("SELECT * FROM subscriptions WHERE id = ? AND expires_at > ?", id, Date.now())[0];
		const later = (time: number) => this.#sql("UPDATE deliveries SET next_at = ? WHERE subscription_id = ? AND position = ?", time, id, position);
		const first = find();
		if (!first) return void this.#drop(id);

		// Is this person still in the company, and may their role still hear this? It is asked of the
		// database before every single send. When the database can't answer, nothing is sent.
		let person: Awaited<ReturnType<typeof reopenEnvelope>>;
		try {
			person = await reopenEnvelope(this.env.AUTH_DB, { orgId: this.#orgId, userId: first.user_id, requestId: message_id });
		} catch {
			return void later(Date.now() + MINUTE);
		}
		const one = find();
		if (!one) return void this.#drop(id); // stopped while we were asking
		const target = this.#target(one);
		if (!person || !mayHear(one.name, person.role)) {
			this.#drop(id);
			this.#log("event_access_ended", id, { role: person?.role ?? "none" });
			// It says that the subscription ended, and nothing about the company. ChatGPT doesn't know this message.
			if (!one.chatgpt) await post(target, messageId("terminated"), { type: "terminated", error: { code: -32_024, message: "Forbidden", data: { reason: "Access revoked" } } });
			return;
		}

		const event = this.#sql<{ event_id: string; data: string; at: number }>("SELECT event_id, data, at FROM events WHERE position = ?", position)[0];
		const gone = () => this.#sql("DELETE FROM deliveries WHERE subscription_id = ? AND position = ?", id, position);
		if (!event) return void gone();
		const cursor = Math.max(0, Math.min(this.#safeCursor(id, position), this.#get("head")));
		const sent = await post(target, message_id, { eventId: event.event_id, name: one.name, timestamp: iso(event.at), data: JSON.parse(event.data), cursor: String(cursor) });

		if (sent.ok) {
			await sent.response.body?.cancel();
			gone();
			this.#sql("UPDATE subscriptions SET last_ok_at = ?, last_problem = NULL, failed_since = NULL WHERE id = ?", Date.now(), id);
			return this.#log("event_delivered", id, { position, attempt: attempts + 1 });
		}
		this.#sql("UPDATE subscriptions SET last_problem = ?, failed_since = coalesce(failed_since, ?) WHERE id = ?", sent.problem, Date.now(), id);
		const wait = RETRY_AFTER[attempts];
		// 410 means "I don't want this one", and 413 "too big". Trying again can't change either.
		if (wait === undefined || sent.status === 410 || sent.status === 413) {
			gone(); // it stays in the list for 7 days, so the app can still catch up with its cursor
			return this.#log("event_delivery_failed", id, { position, attempts: attempts + 1, problem: sent.problem });
		}
		this.#sql("UPDATE deliveries SET attempts = attempts + 1 WHERE subscription_id = ? AND position = ?", id, position);
		later(Math.max(Date.now() + MINUTE, first_at + wait));
		this.#log("event_delivery_retry", id, { position, attempt: attempts + 1, problem: sent.problem });
	}

	#target = (one: Subscription): Target => ({
		subscriptionId: one.id,
		url: one.url,
		secrets: [one.secret, ...(one.old_secret && one.old_secret_until > Date.now() ? [one.old_secret] : [])],
	});

	/** One alarm for everything: the next look at the outbox, or the next message to send. */
	async #plan(): Promise<void> {
		const next = this.#sql<{ at: number | null }>("SELECT min(next_at) AS at FROM deliveries")[0]?.at;
		const times = [next, this.#get("look_at")].filter((time): time is number => Boolean(time));
		if (times.length > 0) await this.ctx.storage.setAlarm(Math.max(Date.now(), Math.min(...times)));
	}

	// IDs only: no address, no secret and no event data.
	#log = (event: string, subscription: string, more: object) => console.log(JSON.stringify({ event, org: this.#orgId, subscription, ...more }));
}

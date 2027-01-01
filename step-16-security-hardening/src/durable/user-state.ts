import { DurableObject } from "cloudflare:workers";

/** At most this many write-tool calls for one person in any rolling minute. */
const WRITE_LIMIT = 20;
const MINUTE_MS = 60_000;
/** A draft nobody has touched in this long is cleared by the alarm below. */
const DRAFT_IDLE_MS = 24 * 60 * 60 * 1000;

export type DraftItem = { product: string; quantity: number };
export type Draft = { customer: string | null; items: DraftItem[]; updatedAt: number };

type StoredRow = { value: string };

/**
 * One object per signed-in person (named by tenantObjectName(), never by tool input; see
 * ../tenant/names.ts and ../tenant/user-state.ts). Every request for that name reaches this
 * same object, one call at a time, so two "submit" calls can never both read the same draft or
 * the same write count. It holds two things, both too short-lived and too exact for Neon or KV:
 * - a draft order, built over several tool calls before create_order is ever called
 * - a count of this minute's write-tool calls, to enforce the rate limit
 *
 * Methods here are public, so every one of them can be called over RPC from a tool handler
 * (see ../tenant/user-state.ts). Anything private to this class uses a real "#" field, which RPC
 * can't reach, not just TypeScript's "private" keyword.
 */
export class UserState extends DurableObject {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		// blockConcurrencyWhile holds off every incoming call (even one that arrives at the very
		// same instant as another) until this finishes, so no method below ever needs to await
		// its own readiness. That matters: an `await` on an already-settled promise still yields
		// to the event loop, and Cloudflare can start another call's method on that yield, which
		// let two calls interleave their read-then-write and silently let both past the limit.
		// Keeping every method below free of awaits before its own storage write closes that gap.
		ctx.blockConcurrencyWhile(async () => {
			this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
			this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS writes (at INTEGER NOT NULL)`);
			this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS used_confirmations (id TEXT PRIMARY KEY, until INTEGER NOT NULL)`);
		});
	}

	#get<T>(key: string): T | undefined {
		const row = [...this.ctx.storage.sql.exec<StoredRow>("SELECT value FROM kv WHERE key = ?", key)][0];
		return row ? (JSON.parse(row.value) as T) : undefined;
	}

	#set(key: string, value: unknown): void {
		this.ctx.storage.sql.exec(
			"INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
			key,
			JSON.stringify(value),
		);
	}

	// --- the draft order, built over several tool calls ---

	async viewDraft(): Promise<Draft> {
		return this.#draft();
	}

	#draft(): Draft {
		return this.#get<Draft>("draft") ?? { customer: null, items: [], updatedAt: 0 };
	}

	/** Adding the same product twice adds the quantities, it never replaces the line. */
	async addToDraft(input: { customer?: string; product?: string; quantity?: number }): Promise<Draft> {
		const draft = this.#draft();
		if (input.customer) draft.customer = input.customer;
		if (input.product && input.quantity) {
			const line = draft.items.find((item) => item.product === input.product);
			if (line) line.quantity += input.quantity;
			else draft.items.push({ product: input.product, quantity: input.quantity });
		}
		draft.updatedAt = Date.now();
		this.#set("draft", draft);
		// Resets the clean-up clock: the alarm only clears a draft that nobody has touched in a day.
		await this.ctx.storage.setAlarm(Date.now() + DRAFT_IDLE_MS);
		return draft;
	}

	async clearDraft(): Promise<Draft> {
		const empty: Draft = { customer: null, items: [], updatedAt: Date.now() };
		this.#set("draft", empty);
		return empty;
	}

	// --- the rate limit: at most WRITE_LIMIT write-tool calls in any rolling minute ---

	/**
	 * Called once at the start of every write tool. The check and the insert are one SQL
	 * statement, so SQLite itself (not our own reasoning about awaits) is what makes this
	 * atomic: there is no way for two calls to both read "19 so far" and both get through.
	 */
	async recordWrite(): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }> {
		const now = Date.now();
		this.ctx.storage.sql.exec("DELETE FROM writes WHERE at < ?", now - MINUTE_MS);
		// rowsWritten, not a second query, says whether THIS call's own insert went through: two
		// calls sharing the same millisecond can't be told apart by re-querying for that value.
		const inserted = this.ctx.storage.sql.exec(
			"INSERT INTO writes (at) SELECT ? WHERE (SELECT COUNT(*) FROM writes) < ?",
			now,
			WRITE_LIMIT,
		).rowsWritten;
		if (inserted > 0) return { ok: true };
		const oldest = [...this.ctx.storage.sql.exec<{ at: number }>("SELECT MIN(at) AS at FROM writes")][0]?.at ?? now;
		const retryAfterSeconds = Math.max(1, Math.ceil((MINUTE_MS - (now - oldest)) / 1000));
		return { ok: false, retryAfterSeconds };
	}

	// --- confirmations: one "yes" allows one action (../security/confirm.ts) ---

	/** True only the first time. Kept until the confirmation would have expired anyway. */
	async useOnce(id: string, seconds: number): Promise<boolean> {
		this.ctx.storage.sql.exec("DELETE FROM used_confirmations WHERE until < ?", Date.now());
		// A little longer than the seal itself, so there is no gap between the two.
		return this.ctx.storage.sql.exec("INSERT OR IGNORE INTO used_confirmations (id, until) VALUES (?, ?)", id, Date.now() + (seconds + 60) * 1000).rowsWritten > 0;
	}

	// --- clean-up ---

	/** Cloudflare calls this when the alarm set in addToDraft() comes due. */
	override async alarm(): Promise<void> {
		const draft = this.#draft();
		if (draft.items.length === 0 && draft.customer === null) return; // nothing to clear
		if (Date.now() - draft.updatedAt >= DRAFT_IDLE_MS) await this.clearDraft();
		// Otherwise the draft changed after this alarm was set; addToDraft() already set a new one.
	}
}

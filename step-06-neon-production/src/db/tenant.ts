import type { Client } from "pg";
import { connectNeon } from "./neon.ts";

/** Where the database is, and whose rows this request may use. Never built from tool input. */
export type TenantContext = { connectionString: string; orgId: string; userId: string };

/** A clear "no" that the model may read, such as an unknown product. Nothing is saved. */
export class Refusal extends Error {}

/**
 * The only way that a tool reaches the sales database. It runs `work` in one transaction that
 * belongs to one company: everything is saved, or nothing is.
 *
 * `true` in set_config means "for this transaction only". Connections are shared between
 * requests, so a company that stayed set would leak into somebody else's request.
 */
export async function forTenant<T>(ctx: TenantContext, work: (client: Client) => Promise<T>): Promise<T> {
	let client: Client | undefined;
	try {
		client = await connectNeon(ctx.connectionString);
		await client.query("BEGIN");
		await client.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.orgId]);
		const result = await work(client);
		await client.query("COMMIT");
		return result;
	} catch (error) {
		await client?.query("ROLLBACK").catch(() => undefined);
		if (error instanceof Refusal) throw error;
		// A database error can quote a whole row, so only its code is logged, and the model
		// gets a fixed sentence.
		console.error("Sales database error, code:", (error as { code?: string }).code ?? "unknown");
		throw new Error(
			"The sales database could not finish this request. Try again in a moment. If you were saving an order, call list_orders first to check whether it was saved.",
		);
	} finally {
		await client?.end().catch(() => undefined);
	}
}

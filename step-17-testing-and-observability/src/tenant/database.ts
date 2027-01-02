import type { TenantContext } from "./context.ts";
import { span } from "../telemetry.ts";
import { connectNeon, type Client } from "./neon.ts";

export type { Client };

/** Every database that a company can be on. A new dedicated customer adds one name here. */
const DATABASES = ["HYPERDRIVE", "HYPERDRIVE_ENTERPRISE"] as const;
export type DatabaseEnv = Pick<Env, (typeof DATABASES)[number]>;

/** One company's sales data. Tools get this, and can't see which database is behind it. */
export type SalesData = { orgId: string; userId: string; connect: () => Promise<Client> };

/** A clear "no" that the model may read, such as an unknown product. Nothing is saved. */
export class Refusal extends Error {
	override name = "Refusal";
}

/** The database failed. It has a name of its own, so the log can tell it from a bug in our code. */
export class SalesDatabaseError extends Error {
	override name = "SalesDatabaseError";
}

/**
 * The tenant router: the one place that turns a company into a database. An unknown name is an
 * error. It never falls back to the shared database, because that would put a dedicated
 * company's data among other companies, which its contract forbids.
 */
export function openSales(env: DatabaseEnv, tenant: Pick<TenantContext, "orgId" | "userId" | "tier" | "database">): SalesData {
	return {
		orgId: tenant.orgId,
		userId: tenant.userId,
		connect: () => {
			const name = DATABASES.find((one) => one === tenant.database);
			if (!name) throw new Error(`No database binding for this company.`);
			// Shows an operator where a company's queries went. IDs only: no names and no data.
			console.log(JSON.stringify({ event: "sales_query", org: tenant.orgId, tier: tenant.tier, database: name }));
			// Hyperdrive gives a connection string that only works inside this Worker.
			return connectNeon(env[name].connectionString);
		},
	};
}

/**
 * The only way that a tool reaches the sales database. It runs `work` in one transaction that
 * belongs to one company: everything is saved, or nothing is.
 *
 * `true` in set_config means "for this transaction only". Connections are shared between
 * requests, so a company that stayed set would leak into somebody else's request.
 * A dedicated database gets the same treatment: the policies there are the same.
 */
export function forTenant<T>(ctx: SalesData, work: (client: Client) => Promise<T>): Promise<T> {
	return span("neon transaction", { org: ctx.orgId }, () => inTransaction(ctx, work));
}

async function inTransaction<T>(ctx: SalesData, work: (client: Client) => Promise<T>): Promise<T> {
	let client: Client | undefined;
	try {
		client = await ctx.connect();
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
		throw new SalesDatabaseError(
			"The sales database could not finish this request. Try again in a moment. If you were saving something, check first whether it was saved.",
		);
	} finally {
		await client?.end().catch(() => undefined);
	}
}

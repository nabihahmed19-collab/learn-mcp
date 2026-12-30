import { z } from "zod";
import { type Client, forTenant, type SalesData } from "./tenant/database.ts";
import { tenantKey } from "./tenant/names.ts";

/** Null means that the company has not set it, so nobody should guess it. */
export const settingsSchema = z.object({
	currency: z.string().nullable().describe("A three-letter currency code, such as PKR."),
	fiscal_year_start: z.string().nullable().describe("The first day of the sales year, as MM-DD, such as 07-01."),
	sales_threshold: z.number().nullable().describe("The order total from which a sale counts as large, in the company's currency."),
});
export type Settings = z.infer<typeof settingsSchema>;
export type SettingsChange = { [K in keyof Settings]?: Settings[K] | undefined };

const COLUMNS = "currency, fiscal_year_start, sales_threshold::float8 AS sales_threshold";
/** If clearing the copy ever fails, an old value lives for at most this long. */
const CACHE_SECONDS = 300;

export async function loadSettings(client: Client, orgId: string): Promise<Settings> {
	const { rows } = await client.query<Settings>(`SELECT ${COLUMNS} FROM staging.company_settings WHERE org_id = $1`, [orgId]);
	return rows[0] ?? { currency: null, fiscal_year_start: null, sales_threshold: null };
}

/** Neon holds the settings. Workers KV holds a copy, under a key that starts with the company. */
export async function readSettings(kv: KVNamespace, sales: SalesData): Promise<Settings> {
	const key = tenantKey(sales, "settings");
	const cached = settingsSchema.safeParse(await kv.get(key, "json"));
	if (cached.success) return cached.data;

	const settings = await forTenant(sales, (client) => loadSettings(client, sales.orgId));
	await kv.put(key, JSON.stringify(settings), { expirationTtl: CACHE_SECONDS });
	return settings;
}

/** Changes only the settings that are given. */
export async function saveSettings(client: Client, orgId: string, userId: string, change: SettingsChange): Promise<Settings> {
	const { rows } = await client.query<Settings>(
		`INSERT INTO staging.company_settings AS s (org_id, currency, fiscal_year_start, sales_threshold, updated_by)
		 VALUES ($1, $2, $3, $4, $5)
		 ON CONFLICT (org_id) DO UPDATE SET
			currency = coalesce(excluded.currency, s.currency),
			fiscal_year_start = coalesce(excluded.fiscal_year_start, s.fiscal_year_start),
			sales_threshold = coalesce(excluded.sales_threshold, s.sales_threshold),
			updated_by = excluded.updated_by, updated_at = now()
		 RETURNING ${COLUMNS}`,
		[orgId, change.currency ?? null, change.fiscal_year_start ?? null, change.sales_threshold ?? null, userId],
	);
	return rows[0]!;
}

/** Saves the change, then clears the copy. */
export async function changeSettings(kv: KVNamespace, sales: SalesData, change: SettingsChange): Promise<Settings> {
	const settings = await forTenant(sales, (client) => saveSettings(client, sales.orgId, sales.userId, change));
	// After the save, never before it: a reader in between would copy the old value back.
	await kv.delete(tenantKey(sales, "settings"));
	return settings;
}

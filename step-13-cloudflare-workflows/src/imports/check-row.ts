import { z } from "zod";
import { COLUMNS } from "./csv.ts";

const text = (max: number) => z.string().min(1, "is empty").max(max, `is longer than ${max} characters`);
/** Tomorrow in UTC, because it is already tomorrow for some customers. */
const lastDay = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

const rowSchema = z.object({
	order_ref: text(50),
	order_date: z.iso.date("must be a real date written as YYYY-MM-DD").refine((day) => day >= "1990-01-01" && day <= lastDay(), "must be between 1990 and today"),
	customer: text(200),
	product: text(200),
	quantity: z.string().regex(/^\d{1,5}$/, "must be a whole number from 1 to 10000").transform(Number).refine((n) => n >= 1 && n <= 10_000, "must be a whole number from 1 to 10000"),
	// Kept as text: a price must not pass through a floating-point number on its way to the database.
	unit_price: z.string().regex(/^\d{1,8}(\.\d{1,4})?$/, "must be a plain number such as 900 or 900.50"),
});
export type ImportRow = z.infer<typeof rowSchema>;

/** Imported text goes back to a model, so only a short piece of it is ever quoted. */
export const clip = (value: string) => (value.length > 60 ? `${value.slice(0, 60)}...` : value);

export function checkRow(cells: string[]): { ok: true; row: ImportRow } | { ok: false; reason: string } {
	if (cells.length !== COLUMNS.length) return { ok: false, reason: `The row has ${cells.length} cells, and it needs ${COLUMNS.length}.` };
	const parsed = rowSchema.safeParse(Object.fromEntries(COLUMNS.map((name, i) => [name, cells[i]])));
	if (parsed.success) return { ok: true, row: parsed.data };
	const issue = parsed.error.issues[0]!;
	const column = String(issue.path[0]);
	const value = cells[COLUMNS.indexOf(column as (typeof COLUMNS)[number])] ?? "";
	return { ok: false, reason: value === "" ? `${column} is empty.` : `${column} "${clip(value)}" ${issue.message}.` };
}

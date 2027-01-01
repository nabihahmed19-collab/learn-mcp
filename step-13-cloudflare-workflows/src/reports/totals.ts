// The arithmetic of a report, with no database in it. Each page of orders gives partial totals,
// and adding them up in any order gives the same result.

/** Money is counted in ten-thousandths, as whole numbers, because 0.1 + 0.2 is not 0.3 in a float. */
const PER_UNIT = 10_000n;

export type Part = { name: string; orders: number; units: number; revenue: string };
/** What one "read" step saves. Order rows never leave the database, so a page stays small. */
export type Page = { lastOrderNo: string | null; fingerprint: string; months: Part[]; products: Part[]; customers: Part[] };
export type Totals = { months: Part[]; top_products: Part[]; top_customers: Part[] };
export type Draft = { orders: number; units: number; revenue: string; fingerprint: string; totals: Totals };

const TOP = 20;

export function addUp(pages: Page[]): Draft {
	const months = merge(pages.flatMap((page) => page.months)).sort((a, b) => a.name.localeCompare(b.name));
	const top = (parts: Part[]) => merge(parts).sort((a, b) => Number(b.revenue - a.revenue) || a.name.localeCompare(b.name)).slice(0, TOP).map(show);
	const sum = (pick: (part: Merged) => number) => months.reduce((total, part) => total + pick(part), 0);
	return {
		// An order has one date, so adding up the months counts each order once.
		orders: sum((part) => part.orders),
		units: sum((part) => part.units),
		revenue: money(months.reduce((total, part) => total + part.revenue, 0n)),
		fingerprint: pages.reduce((total, page) => total + BigInt(page.fingerprint), 0n).toString(),
		totals: { months: months.map(show), top_products: top(pages.flatMap((page) => page.products)), top_customers: top(pages.flatMap((page) => page.customers)) },
	};
}

type Merged = { name: string; orders: number; units: number; revenue: bigint };

function merge(parts: Part[]): Merged[] {
	const byName = new Map<string, Merged>();
	for (const { name, orders, units, revenue } of parts) {
		const one = byName.get(name) ?? { name, orders: 0, units: 0, revenue: 0n };
		byName.set(name, { name, orders: one.orders + orders, units: one.units + units, revenue: one.revenue + BigInt(revenue) });
	}
	return [...byName.values()];
}

const show = ({ revenue, ...rest }: Merged): Part => ({ ...rest, revenue: money(revenue) });

/** Ten-thousandths as text with two decimals, rounded half away from zero, as Postgres does. */
function money(amount: bigint): string {
	const size = amount < 0n ? -amount : amount;
	const cents = (size * 100n + PER_UNIT / 2n) / PER_UNIT;
	return `${amount < 0n && cents > 0n ? "-" : ""}${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

import { describe, expect, it } from "vitest";
import { addUp, type Page } from "../src/reports/totals.ts";

const part = (name: string, revenue: string, orders = 1, units = 1) => ({ name, orders, units, revenue });
const page = (fingerprint: string, month: string, revenue: string): Page => ({
	lastOrderNo: null, fingerprint, months: [part(month, revenue)], products: [part("Rice", revenue)], customers: [part("Shop", revenue)],
});

describe("adding up the pages of a report", () => {
	it("adds money without the rounding errors of a float", () => {
		// 0.1 and 0.2, in ten-thousandths, and a sum far above what a float can count in cents.
		expect(addUp([page("5", "2026-01", "1000"), page("-7", "2026-01", "2000")])).toMatchObject({ revenue: "0.30", fingerprint: "-2", orders: 2, totals: { months: [{ name: "2026-01", revenue: "0.30" }] } });
		expect(addUp([page("1", "2026-01", "900719925474099300000"), page("1", "2026-02", "1")]).revenue).toBe("90071992547409930.00");
	});

	it("rounds like Postgres, also below zero, and gives the same result in any order", () => {
		for (const [amount, text] of [["50", "0.01"], ["-50", "-0.01"], ["-49", "0.00"], ["-123456", "-12.35"]] as const) expect(addUp([page("0", "2026-01", amount)]).revenue).toBe(text);
		const pages = [page("1", "2026-02", "30000"), page("2", "2026-01", "10000"), page("3", "2026-02", "5")];
		expect(addUp(pages.toReversed())).toEqual(addUp(pages));
		expect(addUp(pages).totals.months.map((month) => month.name)).toEqual(["2026-01", "2026-02"]);
	});

	it("gives zeros for a year with no sales", () => {
		expect(addUp([])).toEqual({ orders: 0, units: 0, revenue: "0.00", fingerprint: "0", totals: { months: [], top_products: [], top_customers: [] } });
	});
});

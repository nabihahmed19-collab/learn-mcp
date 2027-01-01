import { describe, expect, it } from "vitest";
import { checkRow } from "../src/imports/check-row.ts";
import { HEADER, MAX_BYTES, readCsv } from "../src/imports/csv.ts";
import { toMessages } from "../src/imports/message.ts";

const line = (n: number) => `A-${n},2025-01-10,Shop,Rice,2,900`;

describe("reading a CSV", () => {
	it("keeps quoted commas, quotes and line breaks, and numbers rows as a spreadsheet does", () => {
		const rows = readCsv(`\uFEFF${HEADER.toUpperCase()}\r\n${line(1)}\r\n\r\nA-2,2025-01-11,"Khan, ""Best"" Shop\nLahore",Rice,1,5\r\n`);
		expect(rows).toEqual([
			{ row: 2, cells: ["A-1", "2025-01-10", "Shop", "Rice", "2", "900"] },
			{ row: 4, cells: ["A-2", "2025-01-11", 'Khan, "Best" Shop\nLahore', "Rice", "1", "5"] },
		]);
	});

	it("refuses a file that can't be an import, before anything is saved", () => {
		const many = [HEADER, ...Array.from({ length: 501 }, (_, i) => line(i))].join("\n");
		for (const [csv, says] of [
			[`ref,date\n${line(1)}`, /first line/], [HEADER, /no orders/], [many, /at most 500/], ["x".repeat(MAX_BYTES + 1), /larger than/],
			[`${HEADER}\n"A-1,2025`, /never closed/], [`${HEADER}\nA\u0000`, /not text/],
		] as const) expect(() => readCsv(csv)).toThrow(says);
	});

	it("puts 50 rows in a message, and the company only in the envelope", () => {
		const rows = readCsv([HEADER, ...Array.from({ length: 120 }, (_, i) => line(i))].join("\n"));
		const messages = toMessages({ orgId: "org-a", userId: "ali", requestId: "r" }, crypto.randomUUID(), rows);
		expect(messages.map((m) => m.rows.length)).toEqual([50, 50, 20]);
		expect(messages.every((m) => m.envelope.orgId === "org-a")).toBe(true);
	});
});

describe("checking a row", () => {
	const good = ["A-1", "2025-01-10", "Shop", "Rice", "2", "900.50"];
	const change = (at: number, value: string) => good.map((cell, i) => (i === at ? value : cell));
	it("accepts a good row, and says exactly what is wrong with a bad one", () => {
		expect(checkRow(good)).toEqual({ ok: true, row: { order_ref: "A-1", order_date: "2025-01-10", customer: "Shop", product: "Rice", quantity: 2, unit_price: "900.50" } });
		for (const [cells, says] of [
			[change(0, ""), "order_ref is empty."], [change(1, "2025-02-30"), /order_date "2025-02-30" must be a real date/], [change(1, "2999-01-01"), /between 1990 and today/],
			[change(4, "two"), /quantity "two" must be a whole number/], [change(4, "0"), /whole number/], [change(5, "Rs 900"), /unit_price "Rs 900" must be a plain number/], [change(5, "-1"), /plain number/],
			[good.slice(0, 5), "The row has 5 cells, and it needs 6."],
		] as const) expect(checkRow([...cells])).toMatchObject({ ok: false, reason: typeof says === "string" ? says : expect.stringMatching(says) });
	});
});

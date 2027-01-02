// Compares the live server's answers with the answers a person worked out in verification/oracle.md.
//   npm run oracle
// It needs a token for both test users: npm run sign-in -- a, then npm run sign-in -- b
import { readFileSync } from "node:fs";
import { mcp, tokenOf } from "./mcp.ts";

type Row = { name: string; orders: number; units: number; revenue: string };
type Summary = { rows: Row[]; total: { orders: number; revenue: string } };
type Orders = { orders: { order_no: string; total: string }[]; next_cursor?: string };
type Ask = <T>(tool: string, args: Record<string, unknown>) => Promise<T>;

const sales = (ask: Ask, group_by: string, from: string, to: string) => ask<Summary>("get_sales_summary", { group_by, from, to });
const top = (answer: Summary) => answer.rows[0]?.name ?? "nobody";

// One check for each row of the table in oracle.md, by its number.
const CHECKS: Record<string, { who: "a" | "b"; run: (ask: Ask) => Promise<string | number> }> = {
	1: { who: "a", run: async (ask) => (await sales(ask, "month", "2026-01-01", "2026-01-31")).total.revenue },
	2: { who: "a", run: async (ask) => (await sales(ask, "month", "2026-03-01", "2026-03-31")).total.revenue },
	3: { who: "a", run: async (ask) => top(await sales(ask, "customer", "2026-02-01", "2026-02-28")) },
	4: { who: "a", run: async (ask) => top(await sales(ask, "product", "2026-03-01", "2026-03-31")) },
	5: { who: "a", run: async (ask) => (await sales(ask, "month", "2026-02-15", "2026-03-01")).total.orders },
	6: { who: "a", run: async (ask) => (await sales(ask, "month", "2026-05-01", "2026-05-31")).total.orders },
	7: { who: "a", run: async (ask) => (await ask<Orders>("list_orders", { order_no: "SO-1001" })).orders[0]?.total ?? "no order" },
	8: { who: "a", run: async (ask) => (await ask<Orders>("list_orders", { customer: "Sara Stores", from: "2026-01-01", to: "2026-12-31" })).orders.length },
	9: { who: "a", run: async (ask) => (await sales(ask, "product", "2026-03-01", "2026-03-31")).rows.find((row) => row.name === "Rice 5kg")?.units ?? 0 },
	10: { who: "b", run: async (ask) => (await ask<Orders>("list_orders", { order_no: "SO-1004" })).orders.length },
	11: { who: "a", run: async (ask) => (await ask<Orders>("list_orders", { order_no: "SO-1006" })).orders[0]?.total ?? "no order" },
};
// Its answer in oracle.md is wrong on purpose. If it matches, the comparison itself is broken.
const SHOULD_FAIL = "11";

/** Money and counts must be the same to the cent. Names must be the same, in upper or lower case. */
function same(mine: string, theirs: string | number): boolean {
	const plain = (value: string) => value.replace(/[$,\s]/g, "").toLowerCase();
	const [a, b] = [plain(mine), plain(String(theirs))];
	return a !== "" && (a === b || (Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Math.round(Number(a) * 100) === Math.round(Number(b) * 100) && Number(a).toFixed(4) === Number(b).toFixed(4)));
}

const cases = readFileSync("verification/oracle.md", "utf8").split(/\r?\n/)
	.filter((line) => /^\| \d+ \|/.test(line))
	.map((line) => line.split("|").map((cell) => cell.trim()))
	.map(([, id, question, , answer]) => ({ id: id!, question: question!, answer: answer ?? "" }));

const empty = cases.filter((one) => one.answer === "");
if (cases.length === 0 || empty.length > 0) {
	console.error(cases.length === 0 ? "No cases found in verification/oracle.md." : `Work out these answers first: ${empty.map((one) => one.id).join(", ")}`);
	process.exit(1);
}

let wrong = 0;
for (const { id, question, answer } of cases) {
	const check = CHECKS[id];
	if (!check) throw new Error(`Case ${id} has no check in scripts/oracle.ts.`);
	const ask: Ask = async (name, args) => {
		const result = await mcp<{ isError?: boolean; structuredContent?: unknown }>(tokenOf(check.who), "tools/call", { name, arguments: args });
		if (result.isError || !result.structuredContent) throw new Error(`Case ${id}: ${name} gave an error.`);
		return result.structuredContent as never;
	};
	const found = await check.run(ask);
	const good = same(answer, found) !== (id === SHOULD_FAIL);
	if (!good) wrong += 1;
	console.log(`${id === SHOULD_FAIL ? (good ? "caught  " : "MISSED  ") : good ? "match   " : "MISMATCH"} ${id}. ${question}  mine: ${answer}  server: ${found}`);
}
console.log(wrong === 0 ? "Every answer matches, and the wrong one was caught." : `${wrong} case(s) went wrong.`);
process.exit(wrong === 0 ? 0 : 1);

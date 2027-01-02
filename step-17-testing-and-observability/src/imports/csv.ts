import { Refusal } from "../tenant/database.ts";

export const COLUMNS = ["order_ref", "order_date", "customer", "product", "quantity", "unit_price"] as const;
export const HEADER = COLUMNS.join(",");
export const MAX_ROWS = 500;
// Bytes, not characters. One queue message may hold 128 KB, and one sendBatch call 256 KB.
export const MAX_BYTES = 60_000;

/** One line of the file, not checked yet. `row` is its number in a spreadsheet: the header is 1. */
export type RawRow = { row: number; cells: string[] };

/** Splits CSV text into records. A cell in quotes may hold commas, line breaks and "" for a quote. */
function records(text: string): string[][] {
	const all: string[][] = [];
	let record: string[] = [];
	let cell = "";
	let quoted = false;
	const endCell = () => {
		record.push(cell.trim());
		cell = "";
	};
	const endRecord = () => {
		endCell();
		all.push(record);
		record = [];
	};
	for (let i = 0; i < text.length; i++) {
		const char = text[i]!;
		if (quoted) {
			if (char !== '"') cell += char;
			else if (text[i + 1] === '"') cell += text[++i];
			else quoted = false;
		} else if (char === '"' && cell.trim() === "") {
			cell = "";
			quoted = true;
		} else if (char === ",") endCell();
		else if (char === "\n") endRecord();
		else if (char !== "\r") cell += char;
	}
	if (quoted) throw new Refusal("The CSV has a quote mark that is never closed. Fix the file and try again. Nothing was imported.");
	if (cell !== "" || record.length > 0) endRecord();
	return all;
}

/**
 * Checks the file as a whole: its size, its header and its number of rows. A bad file is refused
 * here, while the user is still in the chat. Single rows are checked later, by the consumer.
 */
export function readCsv(text: string): RawRow[] {
	if (new TextEncoder().encode(text).length > MAX_BYTES) {
		throw new Refusal(`The CSV is larger than ${MAX_BYTES / 1000} KB. Split it into smaller files, each with the header. Nothing was imported.`);
	}
	// Postgres can't store some control characters, so one of them would fail a whole message.
	if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) throw new Refusal("The CSV holds characters that are not text. Export it again as plain CSV (UTF-8). Nothing was imported.");

	const [header, ...rest] = records(text.replace(/^\uFEFF/, ""));
	if (header?.map((name) => name.toLowerCase()).join(",") !== HEADER) {
		throw new Refusal(`The first line of the CSV must be exactly: ${HEADER}. Nothing was imported.`);
	}
	const rows = rest.map((cells, index) => ({ row: index + 2, cells })).filter(({ cells }) => cells.some((cell) => cell !== ""));
	if (rows.length === 0) throw new Refusal("The CSV has a header but no orders. Nothing was imported.");
	if (rows.length > MAX_ROWS) {
		throw new Refusal(`The CSV has ${rows.length} orders, and one import takes at most ${MAX_ROWS}. Split it into smaller files, each with the header. Nothing was imported.`);
	}
	return rows;
}

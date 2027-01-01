import { z } from "zod";
import type { TenantEnvelope } from "../tenant/names.ts";
import type { RawRow } from "./csv.ts";

/** Rows in one message. Each message is one transaction, so a retry repeats at most this many. */
export const ROWS_PER_MESSAGE = 50;

/** What travels on the queue. The company and the person are only in the envelope. */
export type ImportMessage = { envelope: TenantEnvelope; importId: string; rows: RawRow[] };

export const messageSchema = z.object({
	envelope: z.object({ orgId: z.string().min(1), userId: z.string().min(1), requestId: z.string().min(1) }),
	importId: z.uuid(),
	rows: z.array(z.object({ row: z.int().positive(), cells: z.array(z.string()) })).min(1).max(ROWS_PER_MESSAGE),
});

export function toMessages(envelope: TenantEnvelope, importId: string, rows: RawRow[]): ImportMessage[] {
	const messages: ImportMessage[] = [];
	for (let i = 0; i < rows.length; i += ROWS_PER_MESSAGE) messages.push({ envelope, importId, rows: rows.slice(i, i + ROWS_PER_MESSAGE) });
	return messages;
}

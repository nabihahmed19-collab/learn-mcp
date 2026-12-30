import { z } from "zod";
import type { TenantContext } from "./tenant/context.ts";
import { tenantKey } from "./tenant/names.ts";

// Everything about a note in one place: its shape, its limits and how it is stored.
// The tools only decide what to say to the model.

export const TITLE_MAX = 120;
export const BODY_MAX = 5_000;
export const TAG_MAX = 30;
export const TAGS_MAX = 5;
export const PAGE_DEFAULT = 20;
export const PAGE_MAX = 50;

/** What a list shows: enough to choose a note, without its body. */
export const noteSummarySchema = z.object({
	id: z.string().describe("The note's ID. Pass it to get_note or delete_note."),
	title: z.string(),
	tags: z.array(z.string()),
	createdAt: z.string().describe("When the note was saved, as an ISO 8601 timestamp in UTC."),
});

export const noteSchema = noteSummarySchema.extend({
	body: z.string().describe("The full text of the note, as a person typed it."),
});

export type NoteSummary = z.infer<typeof noteSummarySchema>;
export type Note = z.infer<typeof noteSchema>;

/**
 * One person's notes in one company. Every read and write goes through a box, and every key
 * starts with its prefix, so a tool has no way to name somebody else's note.
 */
export type NoteBox = { kv: KVNamespace; prefix: string };

export const openNoteBox = (kv: KVNamespace, tenant: Pick<TenantContext, "orgId" | "userId">): NoteBox => ({
	kv,
	prefix: `${tenantKey(tenant, "user", tenant.userId, "note")}:`,
});

const LAST_TIMESTAMP = 9_999_999_999_999;

/**
 * KV lists keys in alphabetical order. Counting the time down instead of up makes the
 * newest note sort first. The random part keeps two notes saved together apart.
 */
function newNoteId(now: Date): string {
	const countdown = String(LAST_TIMESTAMP - now.getTime()).padStart(13, "0");
	return `${countdown}-${crypto.randomUUID().slice(0, 8)}`;
}

export async function saveNote(
	{ kv, prefix }: NoteBox,
	input: { title: string; body: string; tags: string[] },
): Promise<Note> {
	const now = new Date();
	const summary: NoteSummary = {
		id: newNoteId(now),
		title: input.title,
		tags: input.tags,
		createdAt: now.toISOString(),
	};
	const note: Note = { ...summary, body: input.body };

	// The summary is also kept as KV metadata, which a list returns with each key.
	// So listing 20 notes is one read, not 21. Metadata has a limit of 1,024 bytes,
	// which the title and tag limits above stay under.
	await kv.put(prefix + note.id, JSON.stringify(note), { metadata: summary });
	return note;
}

export async function readNote({ kv, prefix }: NoteBox, id: string): Promise<Note | null> {
	return kv.get<Note>(prefix + id, "json");
}

export async function removeNote({ kv, prefix }: NoteBox, id: string): Promise<void> {
	await kv.delete(prefix + id);
}

export async function listNotePage(
	{ kv, prefix }: NoteBox,
	limit: number,
	cursor?: string,
): Promise<{ notes: NoteSummary[]; nextCursor?: string }> {
	const page = await kv.list<NoteSummary>({ prefix, limit, cursor });
	// The cursor comes from the model, so check again that each key is in this box.
	const notes = page.keys.flatMap((key) => (key.metadata && key.name.startsWith(prefix) ? [key.metadata] : []));
	return page.list_complete ? { notes } : { notes, nextCursor: page.cursor };
}

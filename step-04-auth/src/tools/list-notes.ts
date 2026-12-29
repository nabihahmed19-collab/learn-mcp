import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { toolError } from "../errors.ts";
import { listNotePage, noteSummarySchema, PAGE_DEFAULT, PAGE_MAX, type NoteBox } from "../notes.ts";
import { scopeLabel } from "../auth/scopes.ts";

const inputSchema = z.object({
	limit: z
		.number()
		.int()
		.min(1)
		.max(PAGE_MAX)
		.default(PAGE_DEFAULT)
		.describe(`How many notes to return, from 1 to ${PAGE_MAX}.`),
	cursor: z
		.string()
		.min(1)
		.max(2_000)
		.optional()
		.describe("The nextCursor from the previous page. Leave it out to start with the newest notes."),
});

const outputSchema = z.object({
	notes: z.array(noteSummarySchema),
	nextCursor: z.string().optional().describe("Present only when there are more notes to list."),
});

export function registerListNotes(server: McpServer, box: NoteBox): void {
	server.registerTool(
		"list_notes",
		{
			title: "List account notes",
			description:
				"List saved account notes about customers, newest first. Use this to see recent notes, or to find a note's ID from its title or tags. Returns each note's ID, title, tags and date, not its full text: use get_note for that. A note saved or deleted in the last minute may not show correctly yet.",
			inputSchema,
			outputSchema,
			_meta: scopeLabel("list_notes"),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async ({ limit, cursor }) => {
			let page: Awaited<ReturnType<typeof listNotePage>>;
			try {
				page = await listNotePage(box, limit, cursor);
			} catch (error) {
				console.error("list_notes failed", error);
				return toolError(
					cursor
						? "Could not read that page of notes. The cursor may be wrong or too old: call list_notes again without a cursor."
						: "Could not read the notes just now. Try list_notes again in a moment.",
				);
			}

			const lines = page.notes.map((note) => {
				const tags = note.tags.length > 0 ? ` [${note.tags.join(", ")}]` : "";
				return `- ${note.title}${tags} (${note.createdAt.slice(0, 10)}, id ${note.id})`;
			});
			const text =
				lines.length === 0
					? "There are no notes to show."
					: `${lines.length} note(s), newest first:\n${lines.join("\n")}`;
			const more = page.nextCursor ? `\nThere are more notes. Next cursor: ${page.nextCursor}` : "";

			return { content: [{ type: "text", text: text + more }], structuredContent: page };
		},
	);
}

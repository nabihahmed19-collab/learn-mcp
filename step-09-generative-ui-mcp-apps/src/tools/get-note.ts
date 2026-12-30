import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { noteNotFound } from "../errors.ts";
import { noteSchema, readNote, type NoteBox } from "../notes.ts";
import { scopeLabel } from "../auth/scopes.ts";

const inputSchema = z.object({
	id: z.string().trim().min(1).max(64).describe("The note's ID, from list_notes or create_note."),
});

export function registerGetNote(server: McpServer, box: NoteBox): void {
	server.registerTool(
		"get_note",
		{
			title: "Read an account note",
			description:
				"Read the full text of one saved account note, by its ID. Use this when the user wants the details of a note. If you only know the customer or the topic, use list_notes first to find the ID.",
			inputSchema,
			outputSchema: noteSchema,
			_meta: scopeLabel("get_note"),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async ({ id }) => {
			const note = await readNote(box, id);
			if (!note) return noteNotFound(id);

			return {
				content: [{ type: "text", text: `${note.title} (${note.createdAt.slice(0, 10)})\n\n${note.body}` }],
				structuredContent: note,
			};
		},
	);
}

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { noteNotFound } from "../errors.ts";
import { noteSchema, readNote } from "../notes.ts";

const inputSchema = z.object({
	id: z.string().trim().min(1).max(64).describe("The note's ID, from list_notes or create_note."),
});

export function registerGetNote(server: McpServer, kv: KVNamespace): void {
	server.registerTool(
		"get_note",
		{
			title: "Read an account note",
			description:
				"Read the full text of one saved account note, by its ID. Use this when the user wants the details of a note. If you only know the customer or the topic, use list_notes first to find the ID.",
			inputSchema,
			outputSchema: noteSchema,
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async ({ id }) => {
			const note = await readNote(kv, id);
			if (!note) return noteNotFound(id);

			return {
				content: [{ type: "text", text: `${note.title} (${note.createdAt.slice(0, 10)})\n\n${note.body}` }],
				structuredContent: note,
			};
		},
	);
}

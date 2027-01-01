import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { saveNote, type NoteBox } from "../notes.ts";

// A deliberately BAD version of create_note, kept only to compare with the good one in
// src/tools/create-note.ts. server.ts never registers it, so no model can call it.
// TOOL-DESIGN.md explains what goes wrong.
export function registerBadCreateNote(server: McpServer, box: NoteBox): void {
	server.registerTool(
		// Vague name: does it read, save, change or delete a note?
		"note",
		{
			// No title, no description and no annotations: nothing says when to use it,
			// when not to use it, or whether it changes anything.
			// Loose schema: nothing is required, nothing has a limit and nothing is explained.
			inputSchema: z.object({
				a: z.string().optional(),
				b: z.string().optional(),
			}),
		},
		async ({ a, b }) => {
			await saveNote(box, { title: a ?? "", body: b ?? "", tags: [] });
			// No ID, so the model can't read or delete the note it has just made.
			return { content: [{ type: "text", text: "ok" }] };
		},
	);
}

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { noteNotFound } from "../errors.ts";
import { readNote, removeNote, type NoteBox } from "../notes.ts";
import { scopeLabel } from "../auth/scopes.ts";
import { type Confirm, confirmable, confirmationToken } from "../security/confirm.ts";
import { checkWriteLimit, type UserState } from "../tenant/user-state.ts";

const inputSchema = z.object({
	id: z
		.string()
		.trim()
		.min(1)
		.max(64)
		.describe("The ID of the one note to delete, from list_notes or create_note."),
	confirmation_token: confirmationToken,
});

const outputSchema = confirmable({
	id: z.string(),
	title: z.string().describe("The title of the note that was deleted."),
	deleted: z.literal(true),
});

export function registerDeleteNote(server: McpServer, box: NoteBox, confirm: Confirm, userState: UserState): void {
	server.registerTool(
		"delete_note",
		{
			title: "Delete an account note",
			description:
				"Permanently delete one saved account note, by its ID. Use this only when the user asks to delete or remove a specific note. A deleted note can't be brought back. If you don't have the ID, use list_notes first to find it.",
			inputSchema,
			outputSchema,
			// destructiveHint lets Claude or ChatGPT ask the user first. It is a hint to the
			// app, not a lock. The lock is confirm() below.
			_meta: scopeLabel("delete_note"),
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ id, confirmation_token }, ctx) => {
			// KV's delete succeeds even when the key was never there, so check first.
			const note = await readNote(box, id);
			if (!note) return noteNotFound(id);

			const answer = await confirm(ctx, confirmation_token, {
				tool: "delete_note",
				args: { id },
				question: `Delete your note "${note.title}", saved on ${note.createdAt.slice(0, 10)}? It can't be brought back.`,
				word: "delete",
			});
			if (answer) return answer;
			const limited = await checkWriteLimit(userState);
			if (limited) return limited;

			await removeNote(box, id);
			return {
				content: [{ type: "text", text: `Deleted the note "${note.title}".` }],
				structuredContent: { id, title: note.title, deleted: true as const },
			};
		},
	);
}

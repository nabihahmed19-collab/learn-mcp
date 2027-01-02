import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { BODY_MAX, noteSummarySchema, saveNote, TAG_MAX, TAGS_MAX, TITLE_MAX, type NoteBox } from "../notes.ts";
import { scopeLabel } from "../auth/scopes.ts";
import { checkWriteLimit, type UserState } from "../tenant/user-state.ts";

// Titles and tags are single-line labels, so line breaks and other control characters
// are refused. That also keeps them inside KV's metadata limit.
const isPlainLine = (text: string) => !/[\p{Cc}\p{Cs}]/u.test(text);

const inputSchema = z.object({
	title: z
		.string()
		.trim()
		.min(1)
		.max(TITLE_MAX)
		.refine(isPlainLine, "Use a single line of plain text.")
		.describe(
			"A short label that is easy to find later, with the customer's name, such as 'Karachi Foods: Ali wants a price list on Friday'.",
		),
	body: z
		.string()
		.trim()
		.min(1)
		.max(BODY_MAX)
		.describe("The full note: who was contacted, what was said and what happens next."),
	tags: z
		.array(z.string().trim().min(1).max(TAG_MAX).refine(isPlainLine, "Use a single line of plain text."))
		.max(TAGS_MAX)
		.default([])
		.describe(`Up to ${TAGS_MAX} short labels, such as 'price list' or 'follow-up'.`),
});

export function registerCreateNote(server: McpServer, box: NoteBox, userState: UserState): void {
	server.registerTool(
		"create_note",
		{
			title: "Save an account note",
			description:
				"Save a new account note about a customer, such as a call, a visit or a request. Use this when the user asks to note, save, record or remember something. Each call adds a new note: it never changes or replaces an old one. Returns the new note's ID.",
			inputSchema,
			outputSchema: noteSummarySchema,
			// It writes, but only adds. Calling it twice saves two notes, so it isn't idempotent.
			_meta: scopeLabel("create_note"),
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async (input) => {
			const limited = await checkWriteLimit(userState);
			if (limited) return limited;
			// The caller already has the body, so only the summary goes back.
			const { body: _body, ...summary } = await saveNote(box, input);
			return {
				content: [{ type: "text", text: `Saved the note "${summary.title}" (id ${summary.id}).` }],
				structuredContent: summary,
			};
		},
	);
}

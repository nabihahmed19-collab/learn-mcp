import { UNTRUSTED } from "../security/text.ts";
import { type McpServer, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import { listNotePage, readNote, type NoteBox } from "../notes.ts";

/** How many notes an app's attach menu shows. A menu of 500 would be hard to use. */
export const MENU_SIZE = 20;

const noteUri = (id: string) => `note://${id}`;

/**
 * Each note is a resource, so a person can attach one exact note to a chat.
 * The list holds only the newest notes, but the template opens any note by its address.
 */
export function registerNoteResource(server: McpServer, box: NoteBox): void {
	server.registerResource(
		"note",
		new ResourceTemplate("note://{id}", {
			list: async () => {
				const { notes } = await listNotePage(box, MENU_SIZE);
				return {
					resources: notes.map((note) => ({
						uri: noteUri(note.id),
						name: note.title,
						title: note.title,
						description: `Saved on ${note.createdAt.slice(0, 10)}${note.tags.length > 0 ? `. Tags: ${note.tags.join(", ")}` : ""}`,
						mimeType: "text/plain",
					})),
				};
			},
		}),
		{
			title: "Account note",
			description: "One saved account note about a customer, by its ID.",
			mimeType: "text/plain",
			// No cacheHint, so the SDK's safe default applies: ttlMs 0 and cacheScope "private".
			// An app then asks again each time, and a deleted note doesn't live on in a saved copy.
		},
		async (uri, { id }) => {
			const note = typeof id === "string" && id.length <= 64 ? await readNote(box, id) : null;
			if (!note) {
				// A resource has no isError result like a tool has, so this is a protocol error.
				// Never return an empty note: it would look like a real one with nothing in it.
				throw new ResourceNotFoundError(
					uri.href,
					`Note '${id}' was deleted or does not exist. Check the attach menu or call list_notes to see available notes.`,
				);
			}
			return {
				contents: [
					{
						uri: uri.href,
						mimeType: "text/plain",
						text: `${note.title} (${note.createdAt.slice(0, 10)})\n\n${note.body}\n\n(${UNTRUSTED})`,
					},
				],
			};
		},
	);
}

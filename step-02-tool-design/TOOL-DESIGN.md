# A bad tool and a good one: `note` and `create_note`

Both tools save the same kind of note. The bad one is in `src/examples/bad-create-note.ts` and is never registered. The good one is in `src/tools/create-note.ts`.

A model never sees the code. It chooses a tool from the name, the description and the input schema, so those three decide whether the call is right.

| | Bad: `note` | Good: `create_note` | What goes wrong with the bad one |
| --- | --- | --- | --- |
| **Name** | `note` | `create_note` | It doesn't say whether it creates, reads, edits or deletes. The model may call it when the user only wanted to read a note, and leave a junk note behind. |
| **Description** | None | Says what it does, when to use it, and that it "never changes or replaces an old one" | The model may use it to update a note, which makes a second note, or save things the user never asked to keep. |
| **Input names** | `a`, `b` | `title`, `body`, `tags`, each explained | The model has to guess, so it may swap the title and the body. |
| **Limits** | None, and nothing is required | Title and body required; at most 120 and 5,000 characters; up to 5 tags | It accepts an empty note, or a whole document as the title. A very long title also breaks the save, because KV keeps at most 1,024 bytes of metadata. |
| **Annotations** | None | `readOnlyHint: false`, `destructiveHint: false` | The app can't tell a safe tool from a risky one, so it has to assume the worst. |
| **Result** | `ok` | The new note's ID, title, tags and date | The model can't read or delete the note it has just made. |

## Hints are not locks

`destructiveHint` on `delete_note` only helps the app decide to ask the user first. If an app ignores it, the note is still deleted. Real safety has to be in the server's code: sign-in and permissions (step 04), and the server's own confirmation (step 16).

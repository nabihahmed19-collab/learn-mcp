# Step 03 notes: Resources and Prompts

Live server: https://learn-mcp-step-03.nabihahmed19.workers.dev/mcp
Route: FDE Hackathon
Hours: total 2

## What I built and how to run it

A new server, learn-mcp-step-03, with its own notes store.

A rep or a manager can now start a ready-made "summarize notes" request.

```powershell
npm ci
npm run dev        # local server
npm run typecheck
npm test
npm run deploy
```

## My decisions

- **Attach menu:** Only some. Show a small slice of the most recent notes, not all 500 at once.
- **A deleted note:** Return a clear "not found" error that says what happened and what to do next. Never return an empty note.
- **Prompt choices:** Optional arguments, such as a filter and the output length.
- **Tools:** Keep all four tools (list_notes, get_note, create_note, delete_note). Without tools, the AI could only read what you hand it. It couldn't search, create, update or delete anything on its own.
- **Dates in notes:** A rep should write the date, month and year.

## Tool, resource or prompt? (reviewed with Claude)

| Feature | What it is | Who decides | Why |
| --- | --- | --- | --- |
| `list_notes`, `get_note` | Tools | The AI | It finds and reads notes when a question needs them. They also work in apps that show only tools. |
| `create_note`, `delete_note` | Tools | The AI, and the app may ask the person first | They change data. A resource is only for reading. |
| `note://{id}` | Resource | The person or the app | A rep attaches one exact note, without a search. |
| `summarize_notes` | Prompt | The person | A ready-made request that a manager picks. |

Nothing needs to move now. In step 10, a skill could take over the job of `summarize_notes`.

## Why MCP prompts are rarely used, and how a skill differs (explained by Claude)

A person must find a prompt in a menu and pick it, and not every app shows prompts. My own words on this: in real life reps are in a rush, and a prompt forces them to stop and click through a menu, so a busy person might ignore it or waste time looking for it.

| | Prompt | Skill served over MCP (step 10) |
| --- | --- | --- |
| Who picks it | The person, from a menu | The AI, from the skill's description |
| When it loads | When the person picks it | When the task needs it |
| Across apps | Only where the app has a menu for prompts | Where the app loads skills. The person asks in their own words, so no menu is needed. |

## How the apps show resources and prompts

- **ChatGPT (29 December 2026):** I selected the connector and typed "Summarize my notes". ChatGPT read both notes and summarized them, so it used the tools, not the `summarize_notes` prompt (`chatgpt.png`, `chatgpt-2.png`).
- **Claude (29 December 2026):** I typed the same questions. Claude listed and read the notes with the tools (`claude.png`).
- **MCP Inspector 2.21.0 (run by Claude on my computer, 29 December 2026):** It showed both notes as resources and the `note://{id}` template, and opened the Karachi Foods note by its address (`inspector-resource.jpg`). It also ran `summarize_notes` (`inspector-prompt.jpg`). So the server offers both correctly.
- **The + menu (29 December 2026):** I did not see my notes or "Summarize my notes" there, in Claude or in ChatGPT.

## Practice

Practice:

## Reflection

- What I learned: A resource is something a person attaches, a tool is chosen by the AI, and a prompt is a ready-made request. An app may not show resources or prompts even if the server offers them.
- What was hard, and how I got past it: Finding the attach and prompt menus in the apps. Since I couldn't find them, I tested using typed requests instead, and Claude verified both inside the MCP Inspector.
- What I will learn next on my own: How to protect the server by adding sign-in (step 04).

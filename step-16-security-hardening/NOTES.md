# Step 16 notes: Security hardening

Live server: https://learn-mcp-step-16.safiyahmed838.workers.dev/mcp

## What I built and how to run it

* `SECURITY.md` holds the threat model: 13 risks, the fix for each one, and the test that proves it.
* Seven tools ask before they act: delete a note, remove a person, change a role, approve a report, cancel a report, import orders, and replace a policy.
* An app that can show a form asks the user to type a word. Any other app needs a second call with a sealed token.
* The seal is tied to the company, the person, the tool, its input and the question. It lives 5 minutes and works once.
* Text typed by people is marked as data, and hidden characters are refused.
* Each person can make 120 requests, 20 changes and 20 AI searches a minute.
* An audit log in Neon records who called which tool that can change something, and how it ended. It holds no names, emails or texts.
* How to run: `npm install`, `npm run dev` to test locally, `npm test` for the tests, `npm run deploy` to put it live.

## What I saw in the apps

* Claude showed the server's question as a form. When nobody answered, the form closed and the note stayed.
* ChatGPT asked in the chat, and then sent the sealed token in a second call.
* Claude was refused when it tried to write with permission only to read. After I allowed it, the same message worked.

Screenshots: `claude-refused.png`, `claude-confirmation.png`, `claude.png`, `chatgpt-confirmation.png`, `chatgpt.png`, `injection-test.png`.

## My decision

Should `create_order` ask "are you sure?" No. If the server asks for confirmation on every routine order, people stop reading the warning and blindly click yes, so it is better to save "Are you sure?" for dangerous or irreversible actions like deleting notes or removing members.

## Reflection

What I learned: I learned that text coming from data (like a shop name) can try to trick the AI, so the server must always enforce security itself checking who each token is for, forcing a human to confirm destructive actions, and tying every approval to one exact item.

What was hard, and how I got past it: At first, typing the word "delete" felt pointless since the form already showed me the word, and the terminal attack test was confusing. Once I understood that the form keeps the AI out (and slows humans down) and that the terminal just pretends to be a thief testing the locks, the whole step made sense.

What I will learn next on my own: How companies write automated security tests (like prompt-injection and token-scoping checks) to attack their own MCP servers before going live.

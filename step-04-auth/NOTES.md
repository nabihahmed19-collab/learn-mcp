# Step 04 notes: Sign-in with Better Auth and D1

Live server: https://learn-mcp-step-04.nabihahmed19.workers.dev/mcp
Route: FDE Hackathon
Hours: total 3
Defence video: pending, I will record it later and add the link here

## What I built and how to run it

Step 04 added OAuth sign-in, an auth database, and live role/ownership checks so only authorized users can access their own data.

```powershell
npm ci
npm run db:local   # makes the sign-in tables on this computer
npm run dev        # local server (first copy .dev.vars.example to .dev.vars and put a long random secret in it)
npm run typecheck
npm test
npm run deploy
```

## My decisions

- **How people sign in:** Email and password is simpler because it needs no outside account or app setup.
- **Permissions:** At first sign-in, ask only for read notes (the minimum needed to start). Only later, when actually needed, ask for write/delete notes, and list company members (admin-only).
- **Checking the role:** The server should check Sara's current role in the database on every sensitive call, not just trust the role stamped inside her old token.
- **When a member asks for the member list:** "Permission denied: only admins can view the company member list. Your current role is member. Ask a company admin if you need this list." It says what was blocked, why, and what to do next, without leaking any member data.
- **A permission is not a role:** Approving a permission (a scope) only tells the server what the app is allowed to ask for on Omar's behalf. It does not give Omar a higher role. The server must check both the token's permission and his live role in the database.

## How the server knows it is me

I sign in via my browser at the sign-in server (so Claude never sees my password) and approve access. The server gives Claude a token, which Claude sends when asking for my notes; my server verifies the token, checks my live role in the database, and returns only my notes.

## Why nobody else can read my note

Each note is locked inside its own key path (`org:<company>:user:<person>:note:<note ID>`). Even if Bilal knows my note's ID, he can never reach my path because the server always puts his own company and user ID into the key when looking it up.

It gets the company (org) and person (user) directly from Bilal's verified sign-in token. It looks under `org:<Bilal's company>:user:<Bilal's id>:note:<my note ID>`, which doesn't exist, so it returns a "not found" error and Bilal sees nothing.

## What we found while testing (written by Claude)

- **ChatGPT could not ask for a second permission.** It said "Your step 4 connection has expired". The server asked with the standard HTTP 403, which Claude understands. ChatGPT needs the question inside a tool result, and each tool's permissions in the tool list. `src/auth/ask-for-more.ts` now does that for ChatGPT only, and every other app gets the standard 403.
- **Claude lost an earlier permission.** Approving the member list gave Claude a new token without the permission to save notes. The server now asks for the new permission together with the ones already approved.
- **The step 03 "notes changed" signal was removed.** It would have reached people in every company.

## Security review (done by Claude, 30 December 2026)

| Checked | Result |
| --- | --- |
| Token | A missing or made-up token gets a 401. A token must be made for this exact server, and the app can't ask for one for another server. |
| Return address | An address that is not in the app's own document is refused. |
| PKCE | Required, and only the safe S256 form is accepted. |
| App documents | Fetched only from claude.ai and chatgpt.com. Redirects (301, 302, 303, 307, 308) are refused, and 304 is let through. Each case has a test. |
| Company | Comes only from the token. Membership and role are read from the database on every request. Note keys start with `org:<orgId>:user:<userId>:note:`. |
| Other websites (CORS) | The sign-in pages and the token address send no CORS permission, and forms from another site are refused. |
| Secrets | `.dev.vars` is ignored by Git, and its secret is in no file that can be committed. |

Known limits: email addresses are not verified, a forgotten password can't be reset, and ChatGPT may need to reconnect after about an hour.

## How the apps worked

- **ChatGPT (30 December 2026):** I listed my notes, opened one, saved a new one and listed my company (`chatgpt.png`, `chatgpt-2.png`, `chatgpt-3.png`). It asked a second time when I tried to view the company list.
- **Claude (30 December 2026):** I saved a note and listed my notes. The member list was refused at first, because it needed one more permission (`claude.png`). The sign-in records show that I approved it afterwards.

## Practice

Practice:

## Reflection

- What I learned: I learned how OAuth uses tokens instead of passwords and why servers must check live roles in the database.
- What was hard, and how I got past it: The hardest part was understanding scopes vs. actual roles, which clicked once I traced the server blocking a normal member.
- What I will learn next on my own: Next, I want to learn multi-company data separation and safer deployment.

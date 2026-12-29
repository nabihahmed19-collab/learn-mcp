# Step 02 notes: Designing Good Tools

Live server: https://learn-mcp-step-02.nabihahmed19.workers.dev/mcp
Route: FDE Hackathon
Hours: total 3

## What I built and how to run it

I built and deployed a four-tool MCP notes server (step-02-tool-design) on Cloudflare Workers with shared KV storage, clear tool descriptions, input limits, and actionable error messages.

```powershell
npm ci
npm run dev        # local server
npm run typecheck
npm test
npm run deploy
```

## My decisions

I chose to store the notes in Cloudflare Workers KV instead of the server's in-memory storage. Because Cloudflare may run multiple separate copies of the Worker that don't share memory, keeping notes in KV ensures they don't vanish between requests or server restarts.

## Practice

Practice:

## Reflection

- What I learned: The model can't see my code, so a tool's name, description, input schema, and error messages are how it decides what to do, and hints like destructiveHint: true are only polite labels, not real security locks.
- What was hard, and how I got past it: Understanding why Cloudflare runs multiple separate copies of a Worker (so in-memory notes disappear and you need shared storage like KV), and writing descriptions clear enough to tell the model when NOT to use a tool.
- What I will learn next on my own: Adding proper authentication/sign-in (step 04) so my MCP server and notes are protected instead of open to anyone with the URL.

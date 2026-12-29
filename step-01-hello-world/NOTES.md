# Step 01 notes: Hello World MCP server

**Live MCP URL:** https://learn-mcp-step-01.nabihahmed19.workers.dev/mcp
Route: FDE Hackathon
Hours: total 3 to 4

## What it is

A stateless remote MCP server on Cloudflare Workers (`learn-mcp-step-01`), serving Streamable HTTP at `/mcp` with Cloudflare's `createMcpHandler` (`agents/mcp/server`) and MCP SDK v2 (`@modelcontextprotocol/server` 2.4.0, the exact version `agents` 0.36.0 lists as its peer). No auth yet.

| Tool | Input | Returns |
| --- | --- | --- |
| `greet` | `name` (required, 1 to 100 chars) | `{ greeting }` |
| `get_time` | `timezone` (optional IANA name; UTC when left out) | `{ timezone, localTime, utcIso }`, or a recoverable error for an unknown zone |

## Files

- `src/index.ts`: creates the handler once at module level and exports `{ fetch }`. The handler only holds the factory, no request data.
- `src/server.ts`: `createServer()`, the per-request factory. It builds a new `McpServer` and registers the tools every time.
- `src/tools/greet.ts`, `src/tools/get-time.ts`: one tool per file, each with Zod 4 `z.object` input and output schemas and `readOnlyHint`.
- `test/mcp.test.ts`: tests that run inside the Workers runtime.
- `cloudflare.config.ts`: Worker name and `compatibilityDate` (2026-12-12, the UTC date this step was made).
- `vite.config.ts`, `vitest.config.ts`, `tsconfig.json`: build with Cloudflare's Vite plugin, test with `@cloudflare/vitest-plugin`, type-check only with TypeScript 7.

## Run, test, deploy

```powershell
npm install
npm run dev        # http://localhost:8787/mcp
npm run typecheck  # cf workers types && tsc
npm test           # vitest in the Workers runtime
npm run deploy     # cf deploy (after npx cf auth login)
```

Inspect it locally with the MCP Inspector (web UI by default, or `--cli`):

```powershell
npx @modelcontextprotocol/inspector@2.19.0 --cli http://localhost:8787/mcp --transport http --method tools/list
```

## What I learned about statelessness

- The 2026-07-28 protocol has no `initialize` handshake. Every request carries the protocol version and client details in headers (`MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name`) and in `params._meta`.
- Older clients still work because the handler's `legacy: "stateless"` mode answers each of their POSTs with a fresh server too.
- **What breaks if the McpServer is created once at module level:** the SDK writes per-request details onto the server (the negotiated protocol version and the caller's client identity), and the legacy path connects the server to a transport for the life of the request. A shared server is therefore busy with one request while another arrives: the SDK refuses it ("still serving another request"), and one caller's details could end up in another caller's request. Once auth arrives in step 4, a factory that captures the signed-in user would leak one user's identity to another.
- I checked that the tests catch it: with a shared server, 2 of the 6 tests fail (the legacy concurrent greets and "new McpServer on every call"). The modern-path concurrent test alone did *not* fail, because these tools are fast enough that requests didn't overlap, which is why the test suite checks both paths and the factory directly.

## Practice

Practice: 1 C, 2 C, 3 D, 4 B, 5 D, 6 A, 7 D, 8 B, 9 B, 10 D, 11 A, 12 C, 13 B, 14 B, 15 D

## Reflection

- What I learned: We learnt how to actually get a response from MCP and how to set that up.
- What was hard and how I got past it: Well, I didn't get stuck anywhere.
- What I will learn next on my own: How we can utilize it in a better way.

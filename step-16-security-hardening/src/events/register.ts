import type { Audit } from "../security/audit.ts";
import { type McpServer, ProtocolError, ProtocolErrorCode, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { isChatGPT } from "../auth/ask-for-more.ts";
import type { TenantContext } from "../tenant/context.ts";
import { checkWriteLimit, type UserState } from "../tenant/user-state.ts";
import type { CompanyEvents } from "./company.ts";
import { EVENT_NAMES, type EventName, EVENTS, type Filter, isEventName, mayHear } from "./definitions.ts";
import { isSecret, refuseUrl } from "./webhook.ts";

// The MCP Events extension (beta): https://modelcontextprotocol.io/extensions/events/overview
// The SDK has no helper for the server's side yet, so its methods are written out here. Two of
// its three ways to deliver are built: poll (the app asks) and webhook (we send). Push would keep
// one connection open for each subscription, and no app that we test with needs it.

const EXTENSION = "io.modelcontextprotocol/events";
/** How often an app should ask. */
const POLL_MS = 30_000;
const MOST = 100;

const NOT_FOUND = -32_023;
const FORBIDDEN = -32_024;
const TOO_MANY = -32_025;
const UNSUPPORTED = -32_026;
const HEADER_MISMATCH = -32_020;
/** The standard's number for "your address did not answer well", and the older one that ChatGPT documents. */
const CALLBACK = { standard: -32_027, chatgpt: -32_015 };

const invalid = (message: string) => new ProtocolError(ProtocolErrorCode.InvalidParams, message);

const which = { name: z.string().min(1).max(100), arguments: z.record(z.string(), z.unknown()).nullish() };
// A cursor is a number that we gave out ourselves. Apps must treat it as a word without meaning.
const from = { cursor: z.string().regex(/^\d{1,15}$/).nullish(), maxAgeMs: z.int().positive().nullish() };
const pollParams = z.object({ ...which, ...from, maxEvents: z.int().min(1).nullish() });
const subscribeParams = z.object({ ...which, ...from, delivery: z.object({ mode: z.string(), url: z.string(), secret: z.string() }), ttlMs: z.int().positive().nullish() });
const unsubscribeParams = z.object({ ...which, delivery: z.object({ url: z.string() }) });

export function registerEvents(server: McpServer, tenant: TenantContext, list: CompanyEvents, userState: UserState, audit: Audit): void {
	// The standard puts the extension under "extensions". ChatGPT looks for "events" beside "tools".
	server.server.registerCapabilities({ extensions: { [EXTENSION]: {} }, events: {} } as Parameters<typeof server.server.registerCapabilities>[0]);
	const { userId, role } = tenant;

	/** Every method starts here: does this event exist, may this person hear it, and are the choices good? */
	function open(params: { name: string; arguments?: Record<string, unknown> | null | undefined }, ctx: ServerContext): { name: EventName; filter: Filter } {
		const { name } = params;
		// A proxy may have routed this request by its header, so the two must say the same.
		const header = ctx.http?.req?.headers.get("mcp-name");
		if (header && header.trim() !== name) throw new ProtocolError(HEADER_MISMATCH, "The Mcp-Name header doesn't match the event name.");
		if (!isEventName(name)) throw new ProtocolError(NOT_FOUND, "There is no such event. See events/list.", { kind: "event" });
		if (!mayHear(name, role)) throw new ProtocolError(FORBIDDEN, "Only a company admin can hear this event.");
		const { data, error } = EVENTS[name].input.safeParse(params.arguments ?? {});
		if (error) throw invalid(z.prettifyError(error));
		return { name, filter: data };
	}

	server.server.setRequestHandler("events/list", { params: z.object({ cursor: z.string().nullish() }).optional() }, async () => ({
		events: EVENT_NAMES.filter((name) => mayHear(name, role)).map((name) => {
			const { title, description, input, data, next } = EVENTS[name];
			return {
				name,
				title,
				description: `${description} A good next step: ${next}`,
				delivery: ["webhook", "poll"],
				inputSchema: z.toJSONSchema(input, { io: "input" }),
				payloadSchema: z.toJSONSchema(data),
			};
		}),
	}));

	server.server.setRequestHandler("events/poll", { params: pollParams }, async (params, ctx) => {
		const { name, filter } = open(params, ctx);
		const limit = Math.min(params.maxEvents ?? MOST, MOST);
		const { events, ...rest } = await list.recent({ names: [name], filter, userId, cursor: params.cursor ?? null, maxAgeMs: params.maxAgeMs ?? undefined, limit });
		return { events: events.map(({ position: _, ...event }) => event), ...rest, nextPollMs: POLL_MS };
	});

	server.server.setRequestHandler("events/subscribe", { params: subscribeParams }, async (params, ctx) => {
		const { name, filter } = open(params, ctx);
		const { mode, url, secret } = params.delivery;
		if (mode !== "webhook") throw new ProtocolError(UNSUPPORTED, "Only webhook delivery needs a subscription.", { feature: "deliveryMode", value: mode.slice(0, 40) });
		const refused = refuseUrl(url);
		if (refused) throw invalid(refused);
		if (!isSecret(secret)) throw invalid('The secret must be "whsec_" and the base64 form of 24 to 64 random bytes.');
		// It can make this server call an address, so it counts like a write.
		if (await checkWriteLimit(userState)) throw new ProtocolError(TOO_MANY, "Too many changes in the last minute. Try again in a minute.", { limit: "requests" });

		const chatgpt = isChatGPT(ctx.http?.authInfo?.clientId ?? "");
		const answer = await list.subscribe({ name, filter, userId, url, secret, cursor: params.cursor ?? null, maxAgeMs: params.maxAgeMs ?? undefined, ttlMs: params.ttlMs, chatgpt });
		audit({ tool: "events/subscribe", outcome: answer.ok ? "done" : "refused", ms: 0, writes: true });
		if (answer.ok) return answer.granted;
		if ("limit" in answer) throw new ProtocolError(TOO_MANY, "There are too many subscriptions. Stop one first.", { limit: "subscriptions", max: answer.limit });
		throw new ProtocolError(chatgpt ? CALLBACK.chatgpt : CALLBACK.standard, "CallbackEndpointError", { reason: answer.problem });
	});

	server.server.setRequestHandler("events/unsubscribe", { params: unsubscribeParams }, async (params, ctx) => {
		// No check of the role here: somebody who was demoted may still stop what they started.
		if (!isEventName(params.name)) throw new ProtocolError(NOT_FOUND, "There is no such event. See events/list.", { kind: "event" });
		const { data, error } = EVENTS[params.name].input.safeParse(params.arguments ?? {});
		if (error) throw invalid(z.prettifyError(error));
		const found = await list.unsubscribe({ userId, name: params.name, filter: data, url: params.delivery.url });
		// ChatGPT asks for "stop twice is fine". The standard has an error for it.
		if (!found && !isChatGPT(ctx.http?.authInfo?.clientId ?? "")) throw new ProtocolError(NOT_FOUND, "There is no such subscription.", { kind: "subscription" });
		return {};
	});
}

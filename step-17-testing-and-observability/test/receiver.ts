import { runInDurableObject } from "cloudflare:test";
import { vi } from "vitest";
import type { CompanyEvents } from "../src/durable/company-events.ts";
import { openCompanyEvents } from "../src/events/company.ts";
import { sign } from "../src/events/webhook.ts";

// Stands in for the internet: a name server, and an app's address that receives our messages.

export const SECRET = `whsec_${btoa("k".repeat(32))}`;
export type Received = { url: string; id: string; subscription: string; signed: boolean; body: any };

export function openReceiver() {
	const inbox: Received[] = [];
	const state = {
		secret: SECRET,
		/** What the name server says. */
		address: "104.18.0.1",
		/** The answer to an event. Change it to make the app fail. */
		answer: (): Response => new Response(null, { status: 204 }),
		challenge: (word: string) => Response.json({ challenge: word }),
		verifications: 0,
	};
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = String(input instanceof Request ? input.url : input);
		if (url.startsWith("https://cloudflare-dns.com/")) return Response.json({ Answer: url.endsWith("type=A") ? [{ type: 1, data: state.address }] : [] });
		if (!url.startsWith("https://hooks.")) throw new Error(`Unexpected request to ${url}`);
		if (init?.redirect !== "manual") throw new Error("Redirects must not be followed.");
		const headers = new Headers(init.headers);
		const text = String(init.body);
		const body = JSON.parse(text);
		const right = await sign([state.secret], headers.get("webhook-id")!, Number(headers.get("webhook-timestamp")), text);
		const signed = headers.get("webhook-signature")!.split(" ").includes(right);
		if (body.type === "verification") {
			state.verifications++;
			return state.challenge(body.challenge);
		}
		inbox.push({ url, id: headers.get("webhook-id")!, subscription: headers.get("X-MCP-Subscription-Id")!, signed, body });
		return state.answer();
	});
	const events = () => inbox.filter((one) => one.body.eventId);
	return { inbox, state, events };
}

/** Runs everything that is due in a company's object now. `pass` first moves its clock forward. */
export async function runDue(orgId: string, pass = 0) {
	const list = openCompanyEvents({ orgId });
	await runInDurableObject(list, async (object: CompanyEvents, state) => {
		if (pass) state.storage.sql.exec("UPDATE deliveries SET next_at = next_at - ?, first_at = first_at - ?", pass, pass);
		await object.alarm();
	});
}

export const waiting = (orgId: string) =>
	runInDurableObject(openCompanyEvents({ orgId }), (_object: CompanyEvents, state) =>
		[...state.storage.sql.exec<{ attempts: number; first_at: number; next_at: number }>("SELECT attempts, first_at, next_at FROM deliveries ORDER BY position")]);

// Sending to an address that a stranger's app chose. Everything here assumes that the address may
// be hostile: it must be public, it must ask for our messages, and it learns nothing from errors.

/** Fixed words only. An app never sees what an address really answered. */
export type Problem = "connection_refused" | "timeout" | "tls_error" | "http_4xx" | "http_5xx" | "challenge_failed";
type Sent = { ok: true; response: Response } | { ok: false; problem: Problem; status?: number };

const TIMEOUT_MS = 10_000;

/** The checks that need no network. Returns why the address is refused, or undefined when it may be used. */
export function refuseUrl(address: string): string | undefined {
	if (address.length > 2048) return "The callback URL is too long.";
	const url = URL.canParse(address) ? new URL(address) : undefined;
	if (!url || url.protocol !== "https:") return "The callback URL must start with https://.";
	if (url.username || url.password) return "The callback URL can't hold a user name or a password.";
	if (url.port) return "The callback URL must use the normal https port.";
	const host = url.hostname.toLowerCase().replace(/\.$/, "");
	// URL has already turned tricks such as 0x7f.1 into 127.0.0.1. A real service has a name.
	if (host.startsWith("[") || /^[\d.]+$/.test(host)) return "The callback URL must use a host name, not an IP address.";
	if (!host.includes(".") || /\.(localhost|local|internal|lan|home|corp|arpa|test|invalid|onion)$/.test(host)) return "The callback URL must be a public address.";
	return undefined;
}

const V4_PRIVATE = ["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3"];
const v4 = (ip: string) => ip.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);

export function isPublicAddress(ip: string): boolean {
	if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
		return !V4_PRIVATE.some((range) => {
			const [start = "", bits = "0"] = range.split("/");
			const size = 2 ** (32 - Number(bits));
			return Math.floor(v4(ip) / size) === Math.floor(v4(start) / size);
		});
	}
	// IPv6: public addresses start with 2 or 3. A few ranges inside that are not, such as the ones
	// that hide an IPv4 address (2002:, 2001:0:) and the ones for examples.
	const [first = "", second = "0"] = ip.toLowerCase().split(":");
	const [a, b] = [Number.parseInt(first || "0", 16), Number.parseInt(second || "0", 16)];
	if (!(a >= 0x2000 && a <= 0x3fff)) return false;
	return !(a === 0x2002 || (a === 0x2001 && (b < 0x200 || b === 0xdb8)) || (a === 0x3fff && b < 0x1000));
}

/** Asks where a name leads right now. Every answer must be public, or the name is refused. */
async function leadsToPublic(host: string): Promise<boolean> {
	const ask = async (type: "A" | "AAAA", code: number) => {
		const response = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, { headers: { Accept: "application/dns-json" }, signal: AbortSignal.timeout(5_000) });
		if (!response.ok) throw new Error("The name could not be looked up.");
		const { Answer = [] } = (await response.json()) as { Answer?: { type: number; data: string }[] };
		return Answer.filter((answer) => answer.type === code).map((answer) => answer.data);
	};
	const addresses = (await Promise.all([ask("A", 1), ask("AAAA", 28)])).flat();
	return addresses.length > 0 && addresses.every(isPublicAddress);
}

export const isSecret = (secret: string) => {
	const text = /^whsec_([A-Za-z0-9+/]+={0,2})$/.exec(secret)?.[1];
	if (!text) return false;
	try {
		const { length } = atob(text);
		return length >= 24 && length <= 64;
	} catch {
		return false;
	}
};

/** The Standard Webhooks signature: HMAC-SHA256 over "id.time.body", one for each secret. */
export async function sign(secrets: string[], id: string, seconds: number, body: string): Promise<string> {
	const signatures = secrets.map(async (secret) => {
		const bytes = Uint8Array.from(atob(secret.slice("whsec_".length)), (letter) => letter.charCodeAt(0));
		const key = await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
		const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${seconds}.${body}`));
		return `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`;
	});
	return (await Promise.all(signatures)).join(" ");
}

export type Target = { subscriptionId: string; url: string; secrets: string[] };

/** Sends one signed message. The address is checked again each time, because a name can move. */
export async function post(target: Target, messageId: string, body: object): Promise<Sent> {
	if (refuseUrl(target.url)) return { ok: false, problem: "connection_refused" };
	const text = JSON.stringify(body);
	const seconds = Math.floor(Date.now() / 1000);
	const signature = await sign(target.secrets, messageId, seconds, text);
	try {
		// A Worker can't connect to an address that it picked itself, so a name that moves in the
		// moment between this check and the next line is not caught here. See "Known limits" in
		// TENANCY.md for what still protects us then.
		if (!(await leadsToPublic(new URL(target.url).hostname))) return { ok: false, problem: "connection_refused" };
		const response = await fetch(target.url, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"webhook-id": messageId,
				"webhook-timestamp": String(seconds),
				"webhook-signature": signature,
				"X-MCP-Subscription-Id": target.subscriptionId,
			},
			body: text,
			redirect: "manual", // a redirect could lead to a private address, so it counts as a failure
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		if (response.ok) return { ok: true, response };
		await response.body?.cancel();
		return { ok: false, problem: response.status >= 500 ? "http_5xx" : "http_4xx", status: response.status };
	} catch (error) {
		return { ok: false, problem: (error as Error).name === "TimeoutError" ? "timeout" : "connection_refused" };
	}
}

const random = () => crypto.randomUUID().replaceAll("-", "");
export const messageId = (kind = "") => `msg_${kind && `${kind}_`}${random()}`;

/**
 * Asks the address "do you want these messages?". It must send our random word back. Without this,
 * anybody could point our events at somebody else's server.
 */
export async function verifyCallback(target: Target): Promise<Problem | undefined> {
	const challenge = random() + random();
	const sent = await post(target, messageId("verification"), { type: "verification", challenge });
	if (!sent.ok) return sent.problem;
	try {
		const answer = JSON.parse(await readStart(sent.response)) as { challenge?: unknown };
		return typeof answer.challenge === "string" && (await sameText(answer.challenge, challenge)) ? undefined : "challenge_failed";
	} catch {
		return "challenge_failed";
	}
}

/** At most 4 KB, so that a hostile address can't fill our memory. */
async function readStart(response: Response): Promise<string> {
	const reader = response.body?.getReader();
	const decoder = new TextDecoder();
	let text = "";
	while (reader) {
		const { done, value } = await reader.read();
		if (done) return text;
		text += decoder.decode(value, { stream: true });
		if (text.length > 4096) {
			await reader.cancel();
			throw new Error("Too long.");
		}
	}
	return text;
}

/** Compares in the same time whatever the difference is, so the time tells nothing. */
async function sameText(a: string, b: string): Promise<boolean> {
	const [x, y] = await Promise.all([a, b].map((text) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
	return crypto.subtle.timingSafeEqual(x!, y!);
}

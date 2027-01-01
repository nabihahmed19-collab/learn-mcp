// An app such as Claude tells us who it is with a web address that holds a small
// document about itself (a Client ID Metadata Document). Our server has to fetch that
// address, and a stranger could send any address. So we fetch only from the makers we know.

/** Claude (web, desktop, Claude Code) and ChatGPT publish their documents here. */
const TRUSTED_HOSTS = new Set(["claude.ai", "chatgpt.com"]);

export function isTrustedMetadataUrl(address: string): boolean {
	const url = URL.parse(address);
	return url !== null && url.protocol === "https:" && url.port === "" && TRUSTED_HOSTS.has(url.hostname);
}

/**
 * Better Auth uses this to fetch the document, and the app's public keys.
 * Better Auth adds its own time limit, size limit and checks of the content.
 */
export async function fetchClientMetadata(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const address = input instanceof Request ? input.url : String(input);
	if (!isTrustedMetadataUrl(address)) throw new Error("This app's address is not on our list.");

	// Workers has no redirect: "error", so "manual" stops at a redirect and we refuse it here.
	// Following one could lead to an address that is not on the list.
	const response = await fetch(input, { ...init, redirect: "manual" });
	// 304 means "not changed since last time". It is in the 300s, but it is not a redirect.
	if (response.status >= 300 && response.status < 400 && response.status !== 304) {
		throw new Error(`Refused a redirect (HTTP ${response.status}) from an app's address.`);
	}
	return response;
}

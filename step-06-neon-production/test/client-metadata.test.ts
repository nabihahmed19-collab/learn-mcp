import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchClientMetadata, isTrustedMetadataUrl } from "../src/auth/client-metadata.ts";

const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata";

afterEach(() => vi.restoreAllMocks());

const answerWith = (response: Response) => vi.spyOn(globalThis, "fetch").mockResolvedValue(response);

describe("fetching an app's document", () => {
	it.each([301, 302, 303, 307, 308])("refuses a redirect (%i)", async (status) => {
		const fetched = answerWith(new Response(null, { status, headers: { Location: "http://10.0.0.1/" } }));
		await expect(fetchClientMetadata(CLAUDE)).rejects.toThrow("Refused a redirect");
		expect(fetched).toHaveBeenCalledTimes(1);
	});

	it("lets 304 Not Modified through, and passes on If-None-Match", async () => {
		const fetched = answerWith(new Response(null, { status: 304 }));
		expect((await fetchClientMetadata(CLAUDE, { headers: { "If-None-Match": '"1"' }, redirect: "error" })).status).toBe(304);
		expect(fetched.mock.calls[0]?.[1]).toMatchObject({ redirect: "manual", headers: { "If-None-Match": '"1"' } });
	});

	it.each([
		"http://claude.ai/x", "https://claude.ai.evil.example/x", "https://evil.example/x", "https://claude.ai:8443/x",
		"https://127.0.0.1/x", "https://localhost/x", "not an address",
	])("never contacts %s", async (address) => {
		const fetched = answerWith(new Response("{}"));
		expect(isTrustedMetadataUrl(address)).toBe(false);
		await expect(fetchClientMetadata(address)).rejects.toThrow("not on our list");
		expect(fetched).not.toHaveBeenCalled();
	});
});

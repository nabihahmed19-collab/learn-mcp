import { tracing } from "cloudflare:workers";

/**
 * Times one piece of work as a named span, so a trace shows where a slow or failed call spent its
 * time. Cloudflare adds its own spans for KV, D1 and fetch. Ours say what the work was for.
 *
 * Give it IDs, names of tools and counts only. An error's message can hold a customer's data, so
 * just its type is kept.
 */
export function span<T>(name: string, attributes: Record<string, string | number | boolean>, work: () => Promise<T>): Promise<T> {
	return tracing.enterSpan(name, async (one) => {
		one.setAttributes(attributes);
		try {
			return await work();
		} catch (error) {
			one.setAttribute("error.type", errorType(error));
			throw error;
		}
	});
}

export const errorType = (error: unknown) => (error instanceof Error ? error.name : "unknown");

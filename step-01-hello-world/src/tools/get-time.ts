import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const DEFAULT_TIMEZONE = "UTC";

const inputSchema = z.object({
	timezone: z
		.string()
		.trim()
		.min(1)
		.max(64)
		.optional()
		.describe(
			"An IANA time zone name such as 'Asia/Karachi', 'Europe/London' or 'America/New_York'. Leave it out to get UTC.",
		),
});

const outputSchema = z.object({
	timezone: z.string().describe("The IANA time zone the time is given in."),
	localTime: z.string().describe("The current date and time in that zone, written for people."),
	utcIso: z.string().describe("The same instant as an ISO 8601 timestamp in UTC."),
});

/** Returns the canonical zone name, or undefined if the runtime doesn't know it. */
function resolveTimezone(timezone: string): string | undefined {
	try {
		return new Intl.DateTimeFormat("en-US", { timeZone: timezone }).resolvedOptions().timeZone;
	} catch {
		return undefined;
	}
}

export function registerGetTime(server: McpServer): void {
	server.registerTool(
		"get_time",
		{
			title: "Get the current time",
			description:
				"Get the current date and time, in UTC or in a given IANA time zone. Use this when the user asks what time or date it is, anywhere. For a city, pass its IANA zone (Lahore and Karachi are 'Asia/Karachi').",
			inputSchema,
			outputSchema,
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ timezone }) => {
			const requested = timezone ?? DEFAULT_TIMEZONE;
			const resolved = resolveTimezone(requested);

			// A recoverable error the model can read and retry with a valid zone.
			if (!resolved) {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `"${requested}" is not a known IANA time zone. Use a name like "Asia/Karachi" or "Europe/London", or leave timezone out for UTC.`,
						},
					],
				};
			}

			const now = new Date();
			const localTime = new Intl.DateTimeFormat("en-US", {
				timeZone: resolved,
				dateStyle: "full",
				timeStyle: "medium",
			}).format(now);
			const output = { timezone: resolved, localTime, utcIso: now.toISOString() };

			return {
				content: [{ type: "text", text: `It is ${localTime} in ${resolved}.` }],
				structuredContent: output,
			};
		},
	);
}

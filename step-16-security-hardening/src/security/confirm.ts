import { type CallToolResult, createRequestStateCodec, inputRequired, type InputRequiredResult, inputResponse, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { toolError } from "../errors.ts";
import { canShowForm } from "../tasks/register.ts";
import type { TenantContext } from "../tenant/context.ts";
import type { UserState } from "../tenant/user-state.ts";

// The server's own "are you sure?". A destructiveHint only asks the app to ask. This is a lock:
// without a good answer, the tool does nothing.

/** Long enough to read the question, short enough that an old "yes" is worth nothing. */
export const CONFIRM_SECONDS = 300;
const ANSWER = "confirm";

export type Question = {
	tool: string;
	/** What the tool was called with, without the confirmation token. */
	args: Record<string, unknown>;
	/** What will happen, in one or two sentences. The person reads exactly this. */
	question: string;
	/** What the person types to agree. */
	word: string;
};
/** null means: confirmed, go on. Anything else is the answer to send back now. */
export type Confirm = (ctx: ServerContext, token: string | undefined, question: Question) => Promise<CallToolResult | InputRequiredResult | null>;

/** The extra input of every tool that asks, for apps that can't show a form. */
export const confirmationToken = z
	.string()
	.max(2_000)
	.optional()
	.describe("Leave this out on the first call. Only if the answer holds a confirmation_token: show the user the question, and after their clear yes call again with the same input and that token. Never send it without asking the user.");

/** The output of a tool that asks: its normal result, or the question for apps that can't show a form. */
export const confirmable = <T extends z.ZodRawShape>(shape: T) =>
	z.object(shape).partial().extend({
		confirmation: z.object({ needed: z.literal(true), question: z.string(), confirmation_token: z.string(), expires_in_seconds: z.number() }).optional(),
	});

/**
 * What a confirmation is tied to. The SDK's codec seals this with the secret key and checks it
 * again on the way back, but it knows only what we put in here:
 * - how it was asked, so the state of an unanswered form can't be sent as a token
 * - the company and the person, from the verified token
 * - the tool and its whole input, so "delete note 5" can't delete note 9
 * - the question itself, so a "yes" doesn't count when the facts have changed since
 * The expiry is the codec's own part.
 */
export const boundTo = (how: "form" | "token", { orgId, userId }: Pick<TenantContext, "orgId" | "userId">, { tool, args, question }: Question) =>
	JSON.stringify([how, orgId, userId, tool, args, question]);

export function openConfirmations(key: string, tenant: TenantContext, userState: UserState): Confirm {
	const codec = (how: "form" | "token", question: Question) =>
		createRequestStateCodec({ key, ttlSeconds: CONFIRM_SECONDS, bind: () => boundTo(how, tenant, question) });

	/** One message for every reason, so nobody learns which part was wrong. The log has the reason. */
	const refuse = (tool: string, reason: string) => {
		console.warn(JSON.stringify({ event: "confirmation_refused", org: tenant.orgId, user: tenant.userId, tool, reason }));
		return toolError("This confirmation is not valid: it is missing, too old, already used, or made for something else. Nothing was changed. Call the tool again without a confirmation, and ask the user again.");
	};

	/** Checks the seal, then marks it as used, so that one "yes" allows one action. */
	async function accept(how: "form" | "token", state: string, ctx: ServerContext, question: Question) {
		let id: unknown;
		try {
			({ id } = (await codec(how, question).verify(state, ctx)) as { id?: unknown });
		} catch (error) {
			return refuse(question.tool, error instanceof Error ? error.message : "unknown");
		}
		if (typeof id !== "string" || !(await userState.useOnce(id, CONFIRM_SECONDS))) return refuse(question.tool, "used");
		return null;
	}

	return async (ctx, token, question) => {
		const { tool, word } = question;
		const mint = (how: "form" | "token") => codec(how, question).mint({ id: crypto.randomUUID() }, ctx);

		const state = ctx.mcpReq.requestState<unknown>();
		const answer = inputResponse(ctx.mcpReq.inputResponses, ANSWER);
		if (state !== undefined || answer.kind !== "missing") {
			if (typeof state !== "string" || answer.kind !== "elicit") return refuse(tool, "incomplete");
			const refused = await accept("form", state, ctx, question);
			if (refused) return refused;
			if (answer.action !== "accept") return toolError("The user did not confirm, so nothing was changed. Don't try again unless they ask.");
			const typed = answer.content?.[ANSWER];
			if (typeof typed !== "string" || typed.trim().toLowerCase() !== word.toLowerCase()) return toolError(`The user did not type "${word}", so nothing was changed. Ask them whether they still want this.`);
			return null;
		}
		if (token !== undefined) return accept("token", token, ctx, question);

		if (canShowForm(ctx)) {
			return inputRequired({
				inputRequests: {
					[ANSWER]: inputRequired.elicit({
						message: question.question,
						requestedSchema: { type: "object", properties: { [ANSWER]: { type: "string", title: `Type "${word}" to confirm`, maxLength: 254 } }, required: [ANSWER] },
					}),
				},
				requestState: await mint("form"),
			});
		}
		// Two calls, for apps that can't show a form.
		const confirmation = { needed: true as const, question: question.question, confirmation_token: await mint("token"), expires_in_seconds: CONFIRM_SECONDS };
		const text = `NOT DONE YET. Show the user this question and wait for their answer in the chat:\n${question.question}\nOnly after a clear yes, call ${tool} again with the same input and this confirmation_token, within ${CONFIRM_SECONDS / 60} minutes:\n${confirmation.confirmation_token}`;
		return { content: [{ type: "text", text }], structuredContent: { confirmation } };
	};
}

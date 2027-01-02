/**
 * An error the model can act on: what failed, and what to try next.
 * It is a normal tool result with isError set, so the model reads it. A thrown
 * exception would tell the model nothing useful.
 */
export function toolError(text: string) {
	return { isError: true as const, content: [{ type: "text" as const, text }] };
}

export function noteNotFound(id: string) {
	return toolError(
		`No note found with id '${id}'. Check the ID or call list_notes to see available note IDs.`,
	);
}

/** The 403 of a tool. It says who may do it, so the model doesn't try again. */
export function adminOnly(action: string, role: string) {
	return toolError(`Permission denied (403): only a company admin can ${action}. Your current role is ${role}. Nothing was changed. Ask a company admin.`);
}

/** Every write tool calls recordWrite() first (see tenant/user-state.ts); this is its "no". */
export function writeLimited(retryAfterSeconds: number) {
	return toolError(
		`You've made 20 changes in the last minute, the most this server allows for one person at a time. Wait ${retryAfterSeconds} second(s) and try again. Nothing was saved.`,
	);
}

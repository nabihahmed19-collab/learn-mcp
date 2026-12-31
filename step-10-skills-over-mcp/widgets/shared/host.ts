import { App, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps";

/** Toggles the `dark` class and hands the host's own CSS variables to the page, in both clients. */
export function applyHostContext(ctx: ReturnType<App["getHostContext"]> | undefined): void {
	document.documentElement.classList.toggle("dark", ctx?.theme === "dark");
	if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

/** One App, connected and theme-aware, with onhostcontextchanged wired up. Call before rendering. */
export function connectApp(name: string): App {
	const app = new App({ name, version: "1.0.0" }, {}, { autoResize: true });
	app.onhostcontextchanged = applyHostContext;
	return app;
}

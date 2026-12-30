// Every database that a company can be on. A new dedicated customer adds one line here, and
// then the migrations reach it too.
export type Target = { name: string; dev: string; production: string; connector: string; hyperdrive: string; file: string };
export const TARGETS: Target[] = [
	{ name: "shared", dev: "DATABASE_URL", production: "PRODUCTION_DATABASE_URL", connector: "CONNECTOR_DATABASE_URL", hyperdrive: "learn-mcp-step-09", file: "hyperdrive.json" },
	{ name: "enterprise", dev: "ENTERPRISE_DATABASE_URL", production: "ENTERPRISE_PRODUCTION_DATABASE_URL", connector: "ENTERPRISE_CONNECTOR_DATABASE_URL", hyperdrive: "learn-mcp-step-09-enterprise", file: "hyperdrive-enterprise.json" },
];

// Scripts work on the dev branches, unless you add the word `production`.
export const production = process.argv.includes("production");

export function ownerUrl(target: Target): string {
	const name = production ? target.production : target.dev;
	const url = process.env[name];
	if (!url || url.startsWith("PASTE") || url === "replace-me") {
		console.error(`${name} is missing. Add it to .dev.vars first.`);
		process.exit(1);
	}
	console.log(`\nDatabase: ${target.name}, ${production ? "production" : "dev"}`);
	return url;
}

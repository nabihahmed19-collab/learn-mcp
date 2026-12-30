// Scripts work on the dev branch, unless you add the word `production`.
export const production = process.argv.includes("production");
const name = production ? "PRODUCTION_DATABASE_URL" : "DATABASE_URL";

export function ownerUrl(): string {
	const url = process.env[name];
	if (!url || url.startsWith("PASTE") || url === "replace-me") {
		console.error(`${name} is missing. Add it to .dev.vars first.`);
		process.exit(1);
	}
	console.log(`Branch: ${production ? "step-06 (production)" : "step-06-dev"}`);
	return url;
}

// Gives the connector role a new random password, and never shows it.
//   npm run db:connector                 the dev branch: saves the string in .dev.vars
//   npm run db:connector -- production   the production branch: writes hyperdrive.json
// Git ignores both files. Delete hyperdrive.json once the Hyperdrive config is made.
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { connectNeon } from "../src/db/neon.ts";
import { ownerUrl, production } from "./target.ts";

const ROLE = "stockroom_connector";
const owner = ownerUrl();
const password = randomBytes(32).toString("hex"); // only 0-9 and a-f, so it needs no escaping

const client = await connectNeon(owner);
try {
	await client.query(`ALTER ROLE ${ROLE} PASSWORD '${password}'`);
} finally {
	await client.end();
}

const url = new URL(owner);
url.username = ROLE;
url.password = password;

if (production) {
	const request = {
		name: "learn-mcp-step-06",
		origin: { scheme: "postgres", host: url.hostname, port: Number(url.port || 5432), database: url.pathname.slice(1), user: ROLE, password },
		// Off: this cache doesn't see which company is set, so it could give one company another's rows.
		caching: { disabled: true },
	};
	// On one line, because Windows cuts a command off at a line break.
	await writeFile("hyperdrive.json", JSON.stringify(request));
	console.log("Wrote hyperdrive.json. Make the Hyperdrive config from it, then delete it.");
} else {
	const file = await readFile(".dev.vars", "utf8");
	const others = file.split(/\r?\n/).filter((line) => line !== "" && !line.startsWith("CONNECTOR_DATABASE_URL="));
	await writeFile(".dev.vars", [...others, `CONNECTOR_DATABASE_URL="${url.href}"`, ""].join("\n"));
	console.log("Saved CONNECTOR_DATABASE_URL in .dev.vars.");
}

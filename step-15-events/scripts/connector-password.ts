// Gives the connector role a new random password in every tenant database, and never shows it.
//   npm run db:connector                 the dev branches: saves the strings in .dev.vars
//   npm run db:connector -- production   the production branches: writes hyperdrive*.json
// Git ignores all these files. Delete the hyperdrive files once the Hyperdrive configs are made.
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { connectNeon } from "../src/tenant/neon.ts";
import { ownerUrl, production, TARGETS } from "./target.ts";

const ROLE = "stockroom_connector";

for (const target of TARGETS) {
	const owner = ownerUrl(target);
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
			name: target.hyperdrive,
			origin: { scheme: "postgres", host: url.hostname, port: Number(url.port || 5432), database: url.pathname.slice(1), user: ROLE, password },
			// Off: this cache doesn't see which company is set, so it could give one company another's rows.
			caching: { disabled: true },
		};
		// On one line, because Windows cuts a command off at a line break.
		await writeFile(target.file, JSON.stringify(request));
		console.log(`Wrote ${target.file}. Make the Hyperdrive config from it, then delete it.`);
	} else {
		const file = await readFile(".dev.vars", "utf8");
		const others = file.split(/\r?\n/).filter((line) => !line.startsWith(`${target.connector}=`));
		await writeFile(".dev.vars", [...others.join("\n").trimEnd().split("\n"), `${target.connector}="${url.href}"`, ""].join("\n"));
		console.log(`Saved ${target.connector} in .dev.vars.`);
	}
}

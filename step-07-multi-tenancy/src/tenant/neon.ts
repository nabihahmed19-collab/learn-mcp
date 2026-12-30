import { Client } from "pg";

export type { Client };

// Opens one connection to Neon for one request or one script run.
// In the Worker the string comes from Hyperdrive, and in a script from .dev.vars. Never from code.
export async function connectNeon(connectionString: string): Promise<Client> {
	const client = new Client({ connectionString });
	// A dropped connection is logged here. Without this listener, Node would
	// treat it as an unhandled error and the whole request would fail.
	client.on("error", (error) => {
		console.error("Neon connection error, code:", (error as { code?: string }).code ?? "unknown");
	});
	await client.connect();
	return client;
}

import { Client } from "pg";

// Opens one connection to Neon for one request or one script run.
// The string comes from DATABASE_URL (a secret), and is never written in code.
export async function connectNeon(connectionString: string): Promise<Client> {
	const client = new Client({ connectionString });
	// A dropped connection is logged here. Without this listener, Node would
	// treat it as an unhandled error and the whole request would fail.
	client.on("error", (error) => {
		console.error("Neon connection error:", error.message);
	});
	await client.connect();
	return client;
}

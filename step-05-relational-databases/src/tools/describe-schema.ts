import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { connectNeon } from "../db/neon.ts";
import { scopeLabel } from "../auth/scopes.ts";

// Read-only: the tables and columns of the sales schema, so the model can explain the design.
// It takes no input from the model. The schema name is fixed in the SQL below.
const inputSchema = z.object({}).strict();

const outputSchema = z.object({
	tables: z.array(
		z.object({
			name: z.string(),
			columns: z.array(z.object({ name: z.string(), type: z.string(), nullable: z.boolean() })),
			primaryKey: z.array(z.string()),
		}),
	),
});

type Output = z.infer<typeof outputSchema>;

export function registerDescribeSchema(server: McpServer, databaseUrl: string | undefined): void {
	server.registerTool(
		"describe_schema",
		{
			title: "Describe the sales tables",
			description:
				"List the sales tables, their columns, types and primary keys. Use this when the user asks how the data is organised, or before answering a question about where a fact is stored. It never changes data.",
			inputSchema,
			outputSchema,
			_meta: scopeLabel("describe_schema"),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async () => {
			if (!databaseUrl) {
				return {
					content: [{ type: "text", text: "The database is not connected yet. Ask the owner to set DATABASE_URL." }],
					isError: true,
					structuredContent: undefined,
				};
			}
			const client = await connectNeon(databaseUrl);
			try {
				const columns = await client.query<{ table_name: string; column_name: string; data_type: string; is_nullable: string }>(
					`SELECT table_name, column_name, data_type, is_nullable
					 FROM information_schema.columns
					 WHERE table_schema = 'staging'
					 ORDER BY table_name, ordinal_position`,
				);
				const keys = await client.query<{ table_name: string; column_name: string }>(
					`SELECT kcu.table_name, kcu.column_name
					 FROM information_schema.table_constraints tc
					 JOIN information_schema.key_column_usage kcu
					   ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
					 WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = 'staging'
					 ORDER BY kcu.table_name, kcu.ordinal_position`,
				);

				const byName = new Map<string, Output["tables"][number]>();
				for (const row of columns.rows) {
					let table = byName.get(row.table_name);
					if (!table) {
						table = { name: `staging.${row.table_name}`, columns: [], primaryKey: [] };
						byName.set(row.table_name, table);
					}
					table.columns.push({ name: row.column_name, type: row.data_type, nullable: row.is_nullable === "YES" });
				}
				for (const key of keys.rows) {
					byName.get(key.table_name)?.primaryKey.push(key.column_name);
				}

				const structuredContent: Output = { tables: [...byName.values()] };
				const text = structuredContent.tables
					.map((t) => `${t.name} (key: ${t.primaryKey.join(", ") || "none"}): ${t.columns.map((c) => c.name).join(", ")}`)
					.join("\n");
				return { content: [{ type: "text", text }], structuredContent };
			} finally {
				await client.end();
			}
		},
	);
}

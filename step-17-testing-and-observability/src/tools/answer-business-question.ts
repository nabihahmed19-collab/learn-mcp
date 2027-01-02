import type { McpServer } from "@modelcontextprotocol/server";
import type { Client } from "../tenant/database.ts";
import { z } from "zod";
import { forTenant, type SalesData } from "../tenant/database.ts";
import { scopeLabel } from "../auth/scopes.ts";

// The model chooses one of ten named questions. It never writes SQL. Each question has a fixed
// query below, and every query is limited to the caller's company through $1.
const QUESTIONS = {
	monthly_revenue: {
		label: "Revenue by month",
		sql: `SELECT to_char(o.order_date, 'YYYY-MM') AS period, round(sum(i.unit_price * i.quantity), 2)::text AS revenue
			FROM staging.order_items i JOIN staging.orders o ON o.org_id = i.org_id AND o.order_no = i.order_no
			WHERE i.org_id = $1 GROUP BY 1 ORDER BY 1`,
	},
	top_products: {
		label: "Top products by revenue",
		sql: `SELECT i.product_name, sum(i.quantity)::int AS units, round(sum(i.unit_price * i.quantity), 2)::text AS revenue
			FROM staging.order_items i WHERE i.org_id = $1
			GROUP BY i.product_name ORDER BY sum(i.unit_price * i.quantity) DESC LIMIT 10`,
	},
	top_customers: {
		label: "Top customers by revenue",
		sql: `SELECT o.customer_name, round(sum(i.unit_price * i.quantity), 2)::text AS revenue
			FROM staging.order_items i JOIN staging.orders o ON o.org_id = i.org_id AND o.order_no = i.order_no
			WHERE i.org_id = $1 GROUP BY o.customer_name ORDER BY sum(i.unit_price * i.quantity) DESC LIMIT 10`,
	},
	orders_per_customer: {
		label: "Number of orders per customer",
		sql: `SELECT customer_name, count(*)::int AS orders FROM staging.orders
			WHERE org_id = $1 GROUP BY customer_name ORDER BY orders DESC, customer_name`,
	},
	revenue_by_city: {
		label: "Revenue by shipping city",
		sql: `SELECT o.ship_to_city AS city, round(sum(i.unit_price * i.quantity), 2)::text AS revenue
			FROM staging.order_items i JOIN staging.orders o ON o.org_id = i.org_id AND o.order_no = i.order_no
			WHERE i.org_id = $1 GROUP BY o.ship_to_city ORDER BY sum(i.unit_price * i.quantity) DESC`,
	},
	revenue_by_category: {
		label: "Revenue by product category",
		sql: `SELECT p.category, round(sum(i.unit_price * i.quantity), 2)::text AS revenue
			FROM staging.order_items i JOIN staging.products p ON p.org_id = i.org_id AND p.product_name = i.product_name
			WHERE i.org_id = $1 GROUP BY p.category ORDER BY sum(i.unit_price * i.quantity) DESC`,
	},
	average_order_value: {
		label: "Average order value",
		sql: `SELECT round(avg(t.total), 2)::text AS average_order_value FROM (
			SELECT i.order_no, sum(i.unit_price * i.quantity) AS total FROM staging.order_items i
			WHERE i.org_id = $1 GROUP BY i.order_no) t`,
	},
	customers_without_orders: {
		label: "Customers with no orders",
		sql: `SELECT c.customer_name, c.city FROM staging.customers c
			LEFT JOIN staging.orders o ON o.org_id = c.org_id AND o.customer_name = c.customer_name
			WHERE c.org_id = $1 AND o.order_no IS NULL ORDER BY c.customer_name`,
	},
	returns_total: {
		label: "Returns (negative quantities)",
		sql: `SELECT count(*)::int AS return_lines, round(sum(i.unit_price * i.quantity), 2)::text AS value
			FROM staging.order_items i WHERE i.org_id = $1 AND i.quantity < 0`,
	},
	largest_single_order: {
		label: "Largest single order",
		sql: `SELECT i.order_no, round(sum(i.unit_price * i.quantity), 2)::text AS total
			FROM staging.order_items i WHERE i.org_id = $1
			GROUP BY i.order_no ORDER BY sum(i.unit_price * i.quantity) DESC LIMIT 1`,
	},
} as const;

export async function answerQuestion(client: Client, orgId: string, question: keyof typeof QUESTIONS) {
	return (await client.query<Record<string, unknown>>(QUESTIONS[question].sql, [orgId])).rows;
}

export const questionNames = Object.keys(QUESTIONS) as [keyof typeof QUESTIONS, ...(keyof typeof QUESTIONS)[]];

const inputSchema = z.object({
	question: z.enum(questionNames).describe(
		"Which named question to answer: " +
			questionNames.map((name) => `${name} (${QUESTIONS[name].label})`).join("; ") +
			".",
	),
});

const outputSchema = z.object({
	question: z.enum(questionNames),
	label: z.string(),
	rows: z.array(z.record(z.string(), z.unknown())),
});

export function registerAnswerBusinessQuestion(server: McpServer, ctx: SalesData): void {
	server.registerTool(
		"answer_business_question",
		{
			title: "Answer a sales question",
			description:
				"Answer one of ten ready-made sales questions for this company. Use it for the average order value, customers who have never ordered, the largest single order, returns, the number of orders per customer, and revenue by city or category. It also gives monthly revenue, top products and top customers. Pick the question that matches the user's wording. Results are fixed queries, so you cannot ask for anything else. Use describe_schema first if you need to explain where a number comes from.",
			inputSchema,
			outputSchema,
			_meta: scopeLabel("answer_business_question"),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async ({ question }) => {
			const { label } = QUESTIONS[question];
			const rows = await forTenant(ctx, (client) => answerQuestion(client, ctx.orgId, question));
			const text =
				rows.length === 0
					? `${label}: no rows found for this company.`
					: `${label}:\n` + rows.map((row) => JSON.stringify(row)).join("\n");
			return { content: [{ type: "text", text }], structuredContent: { question, label, rows } };
		},
	);
}

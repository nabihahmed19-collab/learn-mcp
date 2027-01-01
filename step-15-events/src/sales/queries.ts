import type { Client } from "../tenant/database.ts";
import { Refusal } from "../tenant/database.ts";
import { addOrderEvents } from "../events/outbox.ts";

// Every query filters on org_id itself. Row-level security is the second guard, not the only one:
// test/tenancy/data-matrix.test.ts runs these with that guard off to prove the filter is there.

const LINES = `staging.order_items i JOIN staging.orders o ON o.org_id = i.org_id AND o.order_no = i.order_no`;
const REVENUE = "sum(i.unit_price * i.quantity)";

export const GROUPS = ["month", "product", "customer"] as const;
export type Group = (typeof GROUPS)[number];
const GROUP_COLUMN: Record<Group, string> = {
	month: "to_char(o.order_date, 'YYYY-MM')",
	product: "i.product_name",
	customer: "o.customer_name",
};

/** Totals by month, product or customer. $1 company, $2 first day, $3 last day, $4 most rows. */
export const totalsSql = (group: Group) => `
	SELECT ${GROUP_COLUMN[group]} AS name, count(DISTINCT i.order_no)::int AS orders,
		sum(i.quantity)::int AS units, round(${REVENUE}, 2)::text AS revenue
	FROM ${LINES}
	WHERE i.org_id = $1 AND ($2::date IS NULL OR o.order_date >= $2::date) AND ($3::date IS NULL OR o.order_date <= $3::date)
	GROUP BY 1 ORDER BY ${group === "month" ? "1 DESC" : `${REVENUE} DESC, 1`} LIMIT $4`;

export type Total = { name: string; orders: number; units: number; revenue: string };
export type DateRange = { from?: string | undefined; to?: string | undefined };

export async function salesTotals(client: Client, orgId: string, group: Group, { from, to }: DateRange, limit: number) {
	const range = [orgId, from ?? null, to ?? null];
	// One extra row shows whether there is more than fits.
	const { rows } = await client.query<Total>(totalsSql(group), [...range, limit + 1]);
	const all = await client.query<{ orders: number; revenue: string }>(
		`SELECT count(DISTINCT i.order_no)::int AS orders, round(coalesce(${REVENUE}, 0), 2)::text AS revenue FROM ${LINES}
		 WHERE i.org_id = $1 AND ($2::date IS NULL OR o.order_date >= $2::date) AND ($3::date IS NULL OR o.order_date <= $3::date)`,
		range,
	);
	return { rows: rows.slice(0, limit), more: rows.length > limit, total: all.rows[0]! };
}

export type OrderFilters = DateRange & { order_no?: string | undefined; customer?: string | undefined; product?: string | undefined };
export type OrderRow = { order_no: string; order_date: string; customer_name: string; ship_to_city: string; lines: number; total: string };
/** The last order of the page before. The next page starts right after it. */
export type After = { date: string; orderNo: string };

export async function listOrders(client: Client, orgId: string, filters: OrderFilters, after: After | undefined, limit: number) {
	const { rows } = await client.query<OrderRow>(
		`SELECT o.order_no, to_char(o.order_date, 'YYYY-MM-DD') AS order_date, o.customer_name, o.ship_to_city,
			count(i.line_no)::int AS lines, round(coalesce(${REVENUE}, 0), 2)::text AS total
		 FROM staging.orders o LEFT JOIN staging.order_items i ON i.org_id = o.org_id AND i.order_no = o.order_no
		 WHERE o.org_id = $1
			AND ($2::date IS NULL OR o.order_date >= $2::date) AND ($3::date IS NULL OR o.order_date <= $3::date)
			AND ($4::text IS NULL OR lower(o.customer_name) = lower($4))
			AND ($5::text IS NULL OR EXISTS (SELECT 1 FROM staging.order_items p
				WHERE p.org_id = o.org_id AND p.order_no = o.order_no AND lower(p.product_name) = lower($5)))
			AND ($6::date IS NULL OR (o.order_date, o.order_no) < ($6::date, $7::text))
			AND ($9::text IS NULL OR o.order_no = upper($9))
		 GROUP BY o.org_id, o.order_no
		 ORDER BY o.order_date DESC, o.order_no DESC LIMIT $8`,
		[orgId, filters.from ?? null, filters.to ?? null, filters.customer ?? null, filters.product ?? null, after?.date ?? null, after?.orderNo ?? null, limit + 1, filters.order_no ?? null],
	);
	const orders = rows.slice(0, limit);
	const last = orders.at(-1);
	return { orders, next: rows.length > limit && last ? { date: last.order_date, orderNo: last.order_no } : undefined };
}

export type NewOrder = { customer: string; items: { product: string; quantity: number }[] };

/**
 * Saves one order, its lines and its events. Runs inside forTenant, so a failure anywhere saves
 * nothing. Call it through withEvents(), so the events go out at once.
 */
export async function createOrder(client: Client, orgId: string, userId: string, input: NewOrder) {
	const customer = (
		await client.query<{ city: string }>("SELECT city FROM staging.customers WHERE org_id = $1 AND customer_name = $2", [orgId, input.customer])
	).rows[0];
	if (!customer) {
		const known = await client.query<{ name: string }>(
			"SELECT customer_name AS name FROM staging.customers WHERE org_id = $1 ORDER BY 1 LIMIT 20", [orgId]);
		throw new Refusal(`Customer "${input.customer}" not found. ${choices("Customers", known.rows)}`);
	}

	const products = await client.query<{ name: string; price: string | null }>(
		"SELECT product_name AS name, current_price::text AS price FROM staging.products WHERE org_id = $1 AND product_name = ANY($2) ORDER BY 1",
		[orgId, input.items.map((item) => item.product)],
	);
	const price = new Map(products.rows.map((row) => [row.name, row.price]));
	const unknown = input.items.filter((item) => !price.has(item.product)).map((item) => `"${item.product}"`);
	if (unknown.length > 0) {
		const known = await client.query<{ name: string }>(
			"SELECT product_name AS name FROM staging.products WHERE org_id = $1 ORDER BY 1 LIMIT 20", [orgId]);
		throw new Refusal(`Product ${unknown.join(", ")} not found. ${choices("Products", known.rows)}`);
	}
	const unpriced = input.items.filter((item) => price.get(item.product) === null).map((item) => `"${item.product}"`);
	if (unpriced.length > 0) {
		throw new Refusal(`No current price is set for ${unpriced.join(", ")}. Don't guess one: the business must set it first. The order was not saved.`);
	}

	const number = await client.query<{ order_no: string }>(
		`INSERT INTO staging.order_counters AS c (org_id, last_no) VALUES ($1, 1001)
		 ON CONFLICT (org_id) DO UPDATE SET last_no = c.last_no + 1 RETURNING 'SO-' || last_no AS order_no`, [orgId]);
	const orderNo = number.rows[0]!.order_no;
	const order = await client.query<{ order_date: string }>(
		`INSERT INTO staging.orders (org_id, order_no, order_date, customer_name, ship_to_city, created_by)
		 VALUES ($1, $2, current_date, $3, $4, $5) RETURNING to_char(order_date, 'YYYY-MM-DD') AS order_date`,
		[orgId, orderNo, input.customer, customer.city, userId],
	);
	// The price is copied from the product now, so a later price change leaves this order alone.
	const lines = await client.query<{ product: string; quantity: number; unit_price: string; amount: string }>(
		`INSERT INTO staging.order_items (org_id, order_no, line_no, product_name, unit_price, quantity)
		 SELECT $1, $2, n.line_no, p.product_name, p.current_price, n.quantity
		 FROM unnest($3::text[], $4::int[]) WITH ORDINALITY AS n(product_name, quantity, line_no)
		 JOIN staging.products p ON p.org_id = $1 AND p.product_name = n.product_name
		 RETURNING product_name AS product, quantity, unit_price::text, round(unit_price * quantity, 2)::text AS amount`,
		[orgId, orderNo, input.items.map((item) => item.product), input.items.map((item) => item.quantity)],
	);
	const total = await client.query<{ total: string }>(
		"SELECT round(sum(unit_price * quantity), 2)::text AS total FROM staging.order_items WHERE org_id = $1 AND order_no = $2", [orgId, orderNo]);
	const saved = {
		order_no: orderNo,
		order_date: order.rows[0]!.order_date,
		customer_name: input.customer,
		ship_to_city: customer.city,
		items: lines.rows,
		total: total.rows[0]!.total,
	};
	await addOrderEvents(client, orgId, userId, saved);
	return saved;
}

const choices = (label: string, rows: { name: string }[]) =>
	rows.length > 0 ? `${label} you can use: ${rows.map((row) => row.name).join(", ")}. The order was not saved.` : `This company has no ${label.toLowerCase()} yet. The order was not saved.`;

export type Customer = { name: string; city: string };
export type ProductChoice = { name: string; price: string | null };

/** The customers and priced products the order-entry widget's dropdowns need. Up to 200 each. */
export async function listCustomersAndProducts(client: Client, orgId: string): Promise<{ customers: Customer[]; products: ProductChoice[] }> {
	const customers = await client.query<Customer>(
		"SELECT customer_name AS name, city FROM staging.customers WHERE org_id = $1 ORDER BY 1 LIMIT 200", [orgId]);
	const products = await client.query<ProductChoice>(
		"SELECT product_name AS name, current_price::text AS price FROM staging.products WHERE org_id = $1 ORDER BY 1 LIMIT 200", [orgId]);
	return { customers: customers.rows, products: products.rows };
}

import type { Client } from "../tenant/database.ts";
import { EVENTS, type EventData, type EventName, type StoredEvent } from "./definitions.ts";

// Every function here runs inside forTenant, and also filters on org_id itself.

/**
 * Writes one event, in the transaction of the change that caused it. The row in
 * company_event_state stays locked until that transaction ends. So events get their numbers in the
 * order in which they are saved, and nobody can see number 6 before number 5.
 */
export async function addEvent<N extends EventName>(client: Client, orgId: string, causedBy: string, name: N, data: EventData<N>): Promise<void> {
	EVENTS[name].data.parse(data); // a field too many stops here, before it can leave the company
	await client.query(
		`WITH next AS (
			INSERT INTO staging.company_event_state AS s (org_id, last_position) VALUES ($1, 1)
			ON CONFLICT (org_id) DO UPDATE SET last_position = s.last_position + 1 RETURNING last_position
		 )
		 INSERT INTO staging.company_events (org_id, position, name, caused_by, data) SELECT $1, last_position, $2, $3, $4::jsonb FROM next`,
		[orgId, name, causedBy, JSON.stringify(data)],
	);
}

/** Called by createOrder for every new order, so no tool can save an order and forget its events. */
export async function addOrderEvents(client: Client, orgId: string, causedBy: string, order: { order_no: string; order_date: string; customer_name: string; total: string }): Promise<void> {
	await addEvent(client, orgId, causedBy, "order.created", { order_no: order.order_no, total: order.total, customer_name: order.customer_name });

	// The target alert. addEvent just locked this company's state row, so two orders at the same
	// moment can't both ring. One statement asks "are we there?" and "did it ring already?".
	const month = order.order_date.slice(0, 7);
	const { rows } = await client.query<EventData<"sales.threshold_reached">>(
		`UPDATE staging.company_event_state s SET rung_month = $2, rung_target = t.target
		 FROM (
			SELECT p.monthly_sales_target AS target, (
				SELECT coalesce(sum(i.unit_price * i.quantity), 0) FROM staging.orders o
				JOIN staging.order_items i ON i.org_id = o.org_id AND i.order_no = o.order_no
				WHERE o.org_id = $1 AND o.order_date >= ($2 || '-01')::date AND o.order_date < ($2 || '-01')::date + interval '1 month'
			) AS total
			FROM staging.company_playbooks p WHERE p.org_id = $1 AND p.monthly_sales_target > 0
		 ) t
		 WHERE s.org_id = $1 AND t.total >= t.target AND (s.rung_month IS DISTINCT FROM $2 OR t.target > s.rung_target)
		 RETURNING $2::text AS month, round(t.total, 2)::text AS total, t.target::text AS threshold`,
		[orgId, month],
	);
	if (rows[0]) await addEvent(client, orgId, causedBy, "sales.threshold_reached", rows[0]);
}

/** The oldest events that were not handed on yet. */
export async function waitingEvents(client: Client, orgId: string, limit: number): Promise<StoredEvent[]> {
	const { rows } = await client.query<StoredEvent>(
		`SELECT position::int, event_id AS "eventId", name, caused_by AS "causedBy", data,
			to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS timestamp
		 FROM staging.company_events WHERE org_id = $1 AND published_at IS NULL ORDER BY position LIMIT $2`, [orgId, limit]);
	return rows;
}

/** Marks events as handed on, and clears out the ones from more than 7 days ago. */
export async function markPublished(client: Client, orgId: string, positions: number[]): Promise<void> {
	await client.query("UPDATE staging.company_events SET published_at = now() WHERE org_id = $1 AND position = ANY($2::bigint[]) AND published_at IS NULL", [orgId, positions]);
	await client.query("DELETE FROM staging.company_events WHERE org_id = $1 AND published_at < now() - interval '7 days'", [orgId]);
}

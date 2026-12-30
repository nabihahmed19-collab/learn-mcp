import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { connectApp } from "./shared/host.ts";

type Order = { order_no: string; order_date: string; customer_name: string; ship_to_city: string; lines: number; total: string };
type Result = { orders: Order[]; next_cursor?: string };

function OrdersTable() {
	const [result, setResult] = useState<Result | null>(null);

	useEffect(() => {
		const app = connectApp("OrdersTable");
		app.ontoolresult = (params) => setResult((params.structuredContent as Result) ?? null);
		void app.connect();
	}, []);

	if (!result) return <div className="empty">Loading…</div>;
	if (result.orders.length === 0) return <div className="empty">No orders match.</div>;

	return (
		<div>
			<table>
				<thead>
					<tr>
						<th>Order</th>
						<th>Date</th>
						<th>Customer</th>
						<th>City</th>
						<th>Lines</th>
						<th className="total">Total</th>
					</tr>
				</thead>
				<tbody>
					{result.orders.map((o) => (
						<tr key={o.order_no}>
							<td>{o.order_no}</td>
							<td>{o.order_date}</td>
							<td>{o.customer_name}</td>
							<td>{o.ship_to_city}</td>
							<td>{o.lines}</td>
							<td className="total">{o.total}</td>
						</tr>
					))}
				</tbody>
			</table>
			{result.next_cursor && <div className="more">More orders follow. Ask for the next page.</div>}
		</div>
	);
}

createRoot(document.getElementById("root")!).render(<OrdersTable />);

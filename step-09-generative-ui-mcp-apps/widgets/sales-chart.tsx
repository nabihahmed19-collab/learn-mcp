import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { connectApp } from "./shared/host.ts";

type Row = { name: string; orders: number; units: number; revenue: string };
type Result = { group_by: "month" | "product" | "customer"; rows: Row[]; total: { orders: number; revenue: string } };

function SalesChart() {
	const [result, setResult] = useState<Result | null>(null);

	useEffect(() => {
		const app = connectApp("SalesChart");
		app.ontoolresult = (params) => setResult((params.structuredContent as Result) ?? null);
		void app.connect();
	}, []);

	if (!result) return <div className="empty">Loading…</div>;
	if (result.rows.length === 0) return <div className="empty">No sales in this range.</div>;

	const max = Math.max(...result.rows.map((r) => Number(r.revenue)));
	return (
		<div>
			<div className="heading">
				Sales by {result.group_by} — total {result.total.revenue} from {result.total.orders} order(s)
			</div>
			{result.rows.map((row) => (
				<div className="row" key={row.name}>
					<div className="name" title={row.name}>
						{row.name}
					</div>
					<div className="track">
						<div className="fill" style={{ width: `${max > 0 ? (Number(row.revenue) / max) * 100 : 0}%` }} />
					</div>
					<div className="value">{row.revenue}</div>
				</div>
			))}
		</div>
	);
}

createRoot(document.getElementById("root")!).render(<SalesChart />);

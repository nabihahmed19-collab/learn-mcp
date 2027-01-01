import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { connectApp } from "./shared/host.ts";

type Part = { name: string; orders: number; units: number; revenue: string };
type Status = {
	run_id: string; year: number; to_year?: number; status: string; label?: string; finished?: boolean; current_step?: string; reason?: string;
	progress?: { done: number; total: number }; outdated?: boolean;
	report?: { orders: number; units: number; revenue: string; months: Part[]; top_products: Part[]; top_customers: Part[] };
};

// A running report changes every few seconds, a waiting one may take days. The widget stops
// asking after a while, so a chat that stays open doesn't call the server for ever.
const FAST = 5_000;
const SLOW = 30_000;
const MOST_CHECKS = 60;

function TaskStatus() {
	const [status, setStatus] = useState<Status | null>(null);
	const [note, setNote] = useState("");

	useEffect(() => {
		const app = connectApp("TaskStatus");
		let timer: ReturnType<typeof setTimeout> | undefined;
		let checks = 0;

		const show = (next: Status) => {
			setStatus(next);
			clearTimeout(timer);
			if (next.finished) return setNote("");
			if (checks >= MOST_CHECKS) return setNote("Not checking any more. Ask in the chat to see the latest status.");
			timer = setTimeout(() => void check(next), next.status === "running" ? FAST : SLOW);
		};
		// The same tool that the model uses, so the same checks decide what this person may see.
		const check = async (last: Status) => {
			checks += 1;
			try {
				const result = await app.callServerTool({ name: "get_report_status", arguments: { run_id: last.run_id } });
				if (result.isError) return setNote("The status can't be read at the moment.");
				setNote("");
				show(result.structuredContent as Status);
			} catch {
				setNote("The status can't be read at the moment.");
				if (checks < MOST_CHECKS) timer = setTimeout(() => void check(last), SLOW);
			}
		};

		app.ontoolresult = (params) => {
			const first = params.structuredContent as Status | undefined;
			if (first?.run_id) show(first);
			else setNote(params.isError ? "The report was not started." : "The report is being built. Its result will appear in the chat.");
		};
		void app.connect();
		return () => clearTimeout(timer);
	}, []);

	if (!status) return <div className="empty">{note || "Waiting for the report…"}</div>;
	const { progress, report } = status;
	const years = status.to_year && status.to_year !== status.year ? `${status.year} to ${status.to_year}` : status.year;
	const percent = progress ? Math.round((progress.done / progress.total) * 100) : 0;
	return (
		<div>
			<div className="top">
				<div className="title">Sales report {years}</div>
				<div className="label">{status.label ?? "In progress"}</div>
			</div>
			{!status.finished && (
				<div className="track" role="progressbar" aria-label="Report progress" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
					<div className="fill" style={{ width: `${percent}%` }} />
				</div>
			)}
			{!status.finished && <div className="step">{status.current_step ?? "Starting"}</div>}
			{status.reason && <div className="step">{status.reason}</div>}
			{report && (
				<>
					<div className="total">{report.revenue}</div>
					<div className="step">
						{report.orders} order(s), {report.units} units
						{status.outdated ? ". Sales have changed since these numbers were taken." : ""}
					</div>
					<Parts title="By month" parts={report.months} />
					<Parts title="Top products" parts={report.top_products} />
					<Parts title="Top customers" parts={report.top_customers} />
				</>
			)}
			{note && <div className="note">{note}</div>}
		</div>
	);
}

const Parts = ({ title, parts }: { title: string; parts: Part[] }) =>
	parts.length === 0 ? null : (
		<table>
			<caption>{title}</caption>
			<tbody>
				{parts.map((part) => (
					<tr key={part.name}>
						<td>{part.name}</td>
						<td>{part.revenue}</td>
					</tr>
				))}
			</tbody>
		</table>
	);

createRoot(document.getElementById("root")!).render(<TaskStatus />);

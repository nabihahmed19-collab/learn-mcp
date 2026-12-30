import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { App } from "@modelcontextprotocol/ext-apps";
import { connectApp } from "./shared/host.ts";

type Customer = { name: string; city: string };
type ProductChoice = { name: string; price: string | null };
type Result = { customers: Customer[]; products: ProductChoice[] };
type Line = { product: string; quantity: number };

function OrderForm() {
	const [app, setApp] = useState<App | null>(null);
	const [data, setData] = useState<Result | null>(null);
	const [customer, setCustomer] = useState("");
	const [lines, setLines] = useState<Line[]>([{ product: "", quantity: 1 }]);
	const [reviewing, setReviewing] = useState(false);
	const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		const a = connectApp("OrderForm");
		a.ontoolresult = (params) => {
			const result = params.structuredContent as Result | undefined;
			if (result) {
				setData(result);
				setCustomer((prev) => prev || result.customers[0]?.name || "");
			}
		};
		setApp(a);
		void a.connect();
	}, []);

	if (!data) return <div className="empty">Loading…</div>;
	if (data.customers.length === 0 || data.products.length === 0) return <div className="empty">No customers or priced products yet.</div>;

	const setLine = (index: number, change: Partial<Line>) =>
		setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...change } : line)));
	const priceOf = (name: string) => data.products.find((p) => p.name === name)?.price;
	const items = lines.filter((line) => line.product && line.quantity > 0);

	async function save() {
		if (!app) return;
		setSaving(true);
		setStatus(null);
		try {
			// Saved by this server's own create_order tool: the usual checks (customer, prices,
			// company isolation) run exactly as they do when a person types the order in chat.
			const result = await app.callServerTool({ name: "create_order", arguments: { customer, items } });
			if (result.isError) {
				setStatus({ text: textOf(result), error: true });
				setReviewing(false);
			} else {
				setStatus({ text: textOf(result) });
				void app.sendMessage({ role: "user", content: [{ type: "text", text: `Order saved from the form: ${textOf(result)}` }] });
				setLines([{ product: "", quantity: 1 }]);
				setReviewing(false);
			}
		} catch (error) {
			setStatus({ text: error instanceof Error ? error.message : "Could not save the order.", error: true });
			setReviewing(false);
		} finally {
			setSaving(false);
		}
	}

	// A quick look, not the real total: create_order always re-reads today's price itself before saving.
	const roughTotal = items.reduce((sum, line) => {
		const price = priceOf(line.product);
		return price ? sum + Number(price) * line.quantity : sum;
	}, 0);
	const everyLineHasPrice = items.every((line) => priceOf(line.product));

	if (reviewing) {
		return (
			<div className="review">
				<div className="review-title">Confirm this order</div>
				<div className="review-customer">{customer}</div>
				<ul className="review-lines">
					{items.map((line, i) => (
						<li key={i}>
							{line.quantity} × {line.product}
							{priceOf(line.product) ? ` — ${(Number(priceOf(line.product)) * line.quantity).toFixed(2)}` : ""}
						</li>
					))}
				</ul>
				<div className="review-total">{everyLineHasPrice ? `Total: ${roughTotal.toFixed(2)}` : "Total: shown once saved"}</div>
				<div className="review-buttons">
					<button type="button" className="back" onClick={() => setReviewing(false)} disabled={saving}>
						Back
					</button>
					<button type="button" className="save" onClick={() => void save()} disabled={saving}>
						{saving ? "Saving…" : "Confirm & save"}
					</button>
				</div>
				{status && <div className={`status${status.error ? " error" : ""}`}>{status.text}</div>}
			</div>
		);
	}

	return (
		<form onSubmit={(e) => { e.preventDefault(); if (items.length > 0) setReviewing(true); }}>
			<div>
				<label htmlFor="customer">Customer</label>
				<select id="customer" value={customer} onChange={(e) => setCustomer(e.target.value)}>
					{data.customers.map((c) => (
						<option key={c.name} value={c.name}>
							{c.name} ({c.city})
						</option>
					))}
				</select>
			</div>

			{lines.map((line, i) => (
				<div className="line" key={i}>
					<div className="product">
						<label htmlFor={`product-${i}`}>Product</label>
						<select id={`product-${i}`} value={line.product} onChange={(e) => setLine(i, { product: e.target.value })}>
							<option value="">Choose…</option>
							{data.products.map((p) => (
								<option key={p.name} value={p.name}>
									{p.name}
									{p.price ? ` (${p.price})` : ""}
								</option>
							))}
						</select>
					</div>
					<div className="qty">
						<label htmlFor={`qty-${i}`}>Qty</label>
						<input
							id={`qty-${i}`}
							type="number"
							min={1}
							value={line.quantity}
							onChange={(e) => setLine(i, { quantity: Math.max(1, Number(e.target.value)) })}
						/>
					</div>
					{lines.length > 1 && (
						<button type="button" className="remove" aria-label="Remove line" onClick={() => setLines((prev) => prev.filter((_, j) => j !== i))}>
							✕
						</button>
					)}
				</div>
			))}

			<button type="button" className="add" onClick={() => setLines((prev) => [...prev, { product: "", quantity: 1 }])}>
				+ Add product
			</button>

			<button type="submit" className="save" disabled={!customer || items.length === 0}>
				Review order
			</button>

			{status && <div className={`status${status.error ? " error" : ""}`}>{status.text}</div>}
		</form>
	);
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
	return result.content.find((c) => c.type === "text")?.text ?? "Done.";
}

createRoot(document.getElementById("root")!).render(<OrderForm />);

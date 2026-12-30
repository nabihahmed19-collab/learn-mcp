import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, approve, as, authorizeUrl, connect, goesTo, mcpRequest, type Person, send } from "./helpers.ts";
import { hasDatabase, OWNER_URL, removeCompanies, seedCompany, withClient } from "./sales-db.ts";

// The sales tools from the outside: a signed-in person, the real server, and the dev branch.
const MARK = "Tools test city";
const SCOPES = "notes:read sales:write offline_access";
const order = (product = "Rice", quantity = 3) => ({ customer: "Shared Shop", items: [{ product, quantity }] });

describe.skipIf(!hasDatabase)("the sales tools", () => {
	let sana: Person;
	let bilal: Person;
	let call: ReturnType<typeof as>["call"];
	let callAsBilal: ReturnType<typeof as>["call"];

	beforeAll(async () => {
		[sana, bilal] = await Promise.all([connect("Sana", SCOPES), connect("Bilal", SCOPES)]);
		call = as(sana.tokens.access_token).call;
		callAsBilal = as(bilal.tokens.access_token).call;
		await withClient(OWNER_URL, async (owner) => {
			await removeCompanies(owner, MARK);
			await seedCompany(owner, sana.orgId, MARK, 10);
			await seedCompany(owner, bilal.orgId, MARK, 777);
		});
	});
	afterAll(() => withClient(OWNER_URL, (owner) => removeCompanies(owner, MARK)));

	it("page through orders without a gap or a repeat, and refuse a broken cursor", async () => {
		const first = await call("list_orders", { limit: 1 });
		expect(first.structuredContent.orders).toMatchObject([{ order_no: "SO-1002", total: "-10.00" }]);
		const second = await call("list_orders", { limit: 1, cursor: first.structuredContent.next_cursor });
		expect(second.structuredContent.orders).toMatchObject([{ order_no: "SO-1001", total: "31.00", lines: 2 }]);
		expect(second.structuredContent.next_cursor).toBeUndefined();
		expect((await call("list_orders", { cursor: "nonsense" })).isError).toBe(true);
		// Sana's cursor in Bilal's hands still shows only Bilal's orders.
		const his = await callAsBilal("list_orders", { cursor: first.structuredContent.next_cursor });
		expect(his.structuredContent.orders).toMatchObject([{ order_no: "SO-1001", total: "2332.00" }]);
	});

	it("filter orders, sum them up, and describe the tables with their keys", async () => {
		expect((await call("list_orders", { product: "tea" })).structuredContent.orders).toHaveLength(1);
		expect((await call("list_orders", { from: "2026-02-01" })).structuredContent.orders).toHaveLength(1);
		const summary = await call("get_sales_summary", { group_by: "product", to: "2026-01-31" });
		expect(summary.structuredContent).toEqual({
			group_by: "product",
			rows: [{ name: "Rice", orders: 1, units: 2, revenue: "20.00" }, { name: "Tea", orders: 1, units: 1, revenue: "11.00" }],
			total: { orders: 1, revenue: "31.00" },
			more: false,
		});
		const schema = (await call("describe_schema")).structuredContent.tables;
		expect(schema.find((t: { name: string }) => t.name === "staging.flat_sales").primaryKey).toEqual(["org_id", "row_no"]);
	});

	it("save an order at today's price, which a later price change leaves alone", async () => {
		const saved = (await call("create_order", order())).structuredContent;
		expect(saved).toMatchObject({ customer_name: "Shared Shop", ship_to_city: MARK, total: "30.00", items: [{ product: "Rice", quantity: 3, unit_price: "10.0000" }] });
		await withClient(OWNER_URL, (owner) => owner.query("UPDATE staging.products SET current_price = 12 WHERE org_id = $1 AND product_name = 'Rice'", [sana.orgId]));
		const later = (await call("create_order", order())).structuredContent;
		expect(later.total).toBe("36.00");
		const listed = (await call("list_orders", { limit: 5 })).structuredContent.orders;
		expect(listed.find((o: { order_no: string }) => o.order_no === saved.order_no).total).toBe("30.00");
		expect((await callAsBilal("list_orders")).structuredContent.orders).toHaveLength(2);
	});

	it("give two orders saved at the same moment different numbers", async () => {
		const [one, two] = await Promise.all([call("create_order", order()), call("create_order", order())]);
		expect(one!.structuredContent.order_no).not.toBe(two!.structuredContent.order_no);
	});

	it("save nothing when an order fails halfway", async () => {
		const before = (await call("get_sales_summary", { group_by: "month" })).structuredContent.total;
		// 10,000 fits the tool's limit, but the planted rule below makes the second line fail in the database.
		await withClient(OWNER_URL, async (owner) => {
			await owner.query(`ALTER TABLE staging.order_items ADD CONSTRAINT test_halfway CHECK (org_id <> '${sana.orgId}' OR quantity <> 9999) NOT VALID`);
			try {
				const failed = await call("create_order", { customer: "Shared Shop", items: [{ product: "Rice", quantity: 1 }, { product: "Tea", quantity: 9999 }] });
				expect(failed.isError).toBe(true);
				// The answer quotes no row and no database message.
				expect(failed.content[0]!.text).toContain("could not finish this request");
				expect(failed.content[0]!.text).not.toMatch(/Tea|9999|constraint/);
			} finally {
				await owner.query("ALTER TABLE staging.order_items DROP CONSTRAINT test_halfway");
			}
		});
		expect((await call("get_sales_summary", { group_by: "month" })).structuredContent.total).toEqual(before);
	});

	it("explain a refused order, the same way for a missing name and another company's name", async () => {
		await withClient(OWNER_URL, (owner) => owner.query("INSERT INTO staging.customers VALUES ($1, 'Only Bilal', $2)", [bilal.orgId, MARK]));
		const text = async (customer: string) => {
			const reply = await call("create_order", { ...order(), customer });
			expect(reply.isError).toBe(true);
			return reply.content[0]!.text.replace(customer, "X");
		};
		expect(await text("Only Bilal")).toBe(await text("Nobody at all"));
		expect((await call("create_order", order("Unpriced"))).content[0]!.text).toContain("No current price is set");
		for (const bad of [order("Rice", 0), order("Rice", 1.5), { customer: "Shared Shop", items: [] }, { customer: "Shared Shop", items: [...order().items, ...order().items] }]) {
			expect((await call("create_order", bad)).isError).toBe(true);
		}
	});

	it("let a normal member record an order, but only with the permission", async () => {
		// Bilal joins Sana's company as a member, and connects again to choose it.
		await addMember(sana.orgId, bilal.userId, "member");
		const { url, verifier } = await authorizeUrl(bilal.clientId, SCOPES);
		const choose = goesTo(await bilal.browser.open(url));
		const consent = goesTo(await bilal.browser.open(choose.href, { company: sana.orgId }));
		const member = await approve(bilal.browser, bilal.clientId, verifier, consent);
		const saved = await as(member.access_token).call("create_order", order());
		expect(saved.structuredContent.ship_to_city).toBe(MARK);
		const listed = await call("list_orders", { limit: 50 });
		expect(listed.structuredContent.orders.map((o: { order_no: string }) => o.order_no)).toContain(saved.structuredContent.order_no);

		const reader = await connect("Reader", "notes:read");
		const refused = await send(mcpRequest(reader.tokens.access_token, "tools/call", { name: "create_order", arguments: order() }));
		expect(refused.status).toBe(403);
		expect(refused.headers.get("WWW-Authenticate")).toContain('scope="notes:read sales:write"');
	});
});

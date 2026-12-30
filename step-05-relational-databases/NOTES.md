# Step 05 notes: Relational databases and normal forms with Neon

Live server: https://learn-mcp-step-05.nabihahmed19.workers.dev/mcp
Neon project: my-neon-project, branch `dev` (child of `step-05`, child of `production`)
Hours: total 5

## What I built and how to run it

Step 5 added a real sales database on Neon Postgres. The server keeps sign-in in D1,
and the old KV notes tools are replaced by three read-only tools over the sales data.

```powershell
npm ci
npm run dev          # local Worker
npm run db:migrate   # applies migrations-neon/*.sql to DATABASE_URL, in order
npm run typecheck
npm test
npm run deploy
```

## 1NF, 2NF and 3NF walkthrough

**Starting point:** `staging.flat_sales`, one row per order line, with the customer's name
and city, and the product's name, category and price, repeated on every row.

**First normal form (1NF):** one cell (`SO-1006`) held two products in one string,
`"Olive oil 1L; Vinegar 500ml"`. 1NF says each cell holds one value. Migration
`002_split_multi_product_rows.sql` splits that row into two order lines in a new table,
`staging.sales_1nf`.

**Second and third normal form (2NF/3NF):** in `sales_1nf`, `category` depends only on
`product_name` (Rice 5kg is always Grains), not on the whole row, so it moves into its own
`staging.products` table, keyed on `(org_id, product_name)`. `customer_city` depends on
`customer_name`, not on the order, so it moves into `staging.customers`, keyed on
`(org_id, customer_name)`. `staging.orders` and `staging.order_items` hold what is left:
one row per order and one row per product on an order.

**A copy kept on purpose:** `order_items.unit_price` stays on the order line even though
`products` has no price column at all (price was never fixed per product; it only ever
belonged to the sale). An old order must keep the price the customer paid, even if prices
change later. The same reasoning applies to `orders.ship_to_city`: it is a copy of the
customer's city on the day of the sale, so an old order still shows where it was really
shipped after the customer moves.

**Anomaly found in flat_sales:** Omar Mart's city is Lahore on three order lines and
Rawalpindi on one (an old order). Storing the city once, in `customers`, means moving
house only ever means changing one row.

## Mermaid ER diagram

```mermaid
erDiagram
    customers {
        text org_id PK
        text customer_name PK
        text city
    }
    orders {
        text org_id PK
        text order_no PK
        date order_date
        text customer_name FK
        text ship_to_city
    }
    order_items {
        text org_id PK
        text order_no PK
        int line_no PK
        text product_name FK
        numeric unit_price
        int quantity
    }
    products {
        text org_id PK
        text product_name PK
        text category
    }
    customers ||--o{ orders : places
    orders ||--|{ order_items : contains
    products ||--o{ order_items : "sold as"
```

## Read-only tools

- `describe_schema`: lists the `staging` tables, columns and primary keys.
- `answer_business_question`: one of ten named questions (`monthly_revenue`, `top_products`,
  `top_customers`, `orders_per_customer`, `revenue_by_city`, `revenue_by_category`,
  `average_order_value`, `customers_without_orders`, `returns_total`, `largest_single_order`),
  each a fixed, parameterized SQL query scoped to the caller's own company (`org_id`).
  The model never writes SQL.
- `compare_designs`: runs the same fixed check (`customer_count`, `cities_per_customer`,
  `total_revenue`) against `flat_sales` and against the normalized tables, and reports both.

## A real bug the `compare_designs` tool caught

When I split the two-product row for 1NF, I copied the cell's single price and quantity onto
*both* new lines (Olive oil and Vinegar), so the money was counted twice: 548.10 instead of
527.10. `compare_designs`'s `total_revenue` check showed the mismatch straight away. Since the
sheet only ever gave one price for the whole cell, the vinegar line's price is set to 0 until
the owner confirms what it should be (migration `006_vinegar_price_unknown.sql`); the totals
now match in both designs.

## Tenant isolation

Every `staging` table carries `org_id` in its primary key, and every foreign key includes
`org_id`, so an order can only point at a product or customer of the same company. The caller's
`org_id` comes from their verified sign-in, never from tool input, and every one of the three
tools' queries is parameterized on that `org_id`.

## How the apps worked

- **ChatGPT:** `describe_schema`, `answer_business_question` (`top_customers`, `total_revenue`
  via `compare_designs`, `cities_per_customer` via `compare_designs`, `customer_count` via
  `compare_designs`) all ran correctly against my own company's data
  (`chatgpt.png`, `chatgpt-1-schema-b.png` to `-e.png`, `chatgpt-2-top-customers.png`,
  `chatgpt-3-total-revenue.png`, `chatgpt-4-cities-per-customer.png`,
  `chatgpt-5-customer-count.png`).
- **Claude:** `describe_schema` and `answer_business_question` (`top_customers`) in one chat
  (`claude.png`), then `compare_designs` for `total_revenue`, `cities_per_customer` and
  `customer_count` (`claude-2-total-revenue.png`, `claude-3-cities-per-customer.png`,
  `claude-4-customer-count.png`).

Claude and ChatGPT returned identical results across every check:

- Schema: Matched.
- `top_customers` ranking: Sara Stores (`221.10`), Ali Traders (`204.20`), and Omar Mart (`101.80`).
- `compare_designs` checks:
  - Total revenue: `527.10` in both designs.
  - Customers with two cities: `1` in the flat table vs. `0` in the clean tables.
  - Total customers: `3` in both designs.

## Reflection

- What I learned: In step 5 I learned that splitting data into clean, normalized tables
  prevents inconsistencies like a single customer (Omar Mart) having two different
  cities keeping one city per customer in the customers table keeps totals accurate
  without duplicating facts.
- What was hard, and how I got past it: The hard part was understanding 2NF and 3NF and
  how to split a flat table into clean related tables without losing any revenue or
  customer data.
- What I will learn next on my own: Next I want to learn how to build and connect more
  advanced MCP apps and deploy secure, production ready databases on my own.

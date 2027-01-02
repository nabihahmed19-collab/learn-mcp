-- Third normal form, part 2: customers, orders and order lines, each fact stored once.
-- Every table has org_id in its key, and foreign keys include org_id, so a row can only
-- point at a row of the same company.

CREATE TABLE staging.customers (
	org_id        text NOT NULL,
	customer_name text NOT NULL,
	city          text NOT NULL,
	PRIMARY KEY (org_id, customer_name)
);

-- Omar Mart appears with two cities in the sheet. This keeps the city from his LATEST order
-- (22 April, Lahore). That is a decision, not a fact from the sheet: check it with the owner.
INSERT INTO staging.customers (org_id, customer_name, city)
SELECT DISTINCT ON (org_id, customer_name) org_id, customer_name, customer_city
FROM staging.sales_1nf
ORDER BY org_id, customer_name, order_date DESC, row_no DESC;

CREATE TABLE staging.orders (
	org_id        text NOT NULL,
	order_no      text NOT NULL,
	order_date    date NOT NULL,
	customer_name text NOT NULL,
	PRIMARY KEY (org_id, order_no),
	FOREIGN KEY (org_id, customer_name) REFERENCES staging.customers (org_id, customer_name)
);

INSERT INTO staging.orders (org_id, order_no, order_date, customer_name)
SELECT DISTINCT org_id, order_no, order_date, customer_name
FROM staging.sales_1nf;

-- One row per product on an order. The price is copied on purpose: it is what the customer paid.
CREATE TABLE staging.order_items (
	org_id       text NOT NULL,
	order_no     text NOT NULL,
	line_no      integer NOT NULL,
	product_name text NOT NULL,
	unit_price   numeric(12,4) NOT NULL CHECK (unit_price >= 0),
	quantity     integer NOT NULL CHECK (quantity <> 0),
	PRIMARY KEY (org_id, order_no, line_no),
	FOREIGN KEY (org_id, order_no) REFERENCES staging.orders (org_id, order_no),
	FOREIGN KEY (org_id, product_name) REFERENCES staging.products (org_id, product_name)
);

INSERT INTO staging.order_items (org_id, order_no, line_no, product_name, unit_price, quantity)
SELECT org_id, order_no, row_no, product_name, unit_price, quantity
FROM staging.sales_1nf;

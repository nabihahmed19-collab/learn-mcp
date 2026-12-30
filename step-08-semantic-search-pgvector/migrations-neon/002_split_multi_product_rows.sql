-- First normal form: one value per cell.
-- Row 7 held two products in one cell ("Olive oil 1L; Vinegar 500ml"). This file makes a
-- copy of the flat table in which that row is split into two order lines.
-- The original staging.flat_sales table is left as it was, so the anomalies can still be shown.

CREATE TABLE staging.sales_1nf (LIKE staging.flat_sales INCLUDING ALL);

-- Every row that is already one product goes across unchanged.
INSERT INTO staging.sales_1nf
SELECT * FROM staging.flat_sales WHERE row_no <> 7;

-- Row 7 becomes two order lines. The sheet gives one price and one quantity for the whole
-- cell, so both lines copy them. CHECK WITH THE BOOKKEEPER: the true price of each product may differ.
INSERT INTO staging.sales_1nf (row_no, org_id, order_no, order_date, customer_name, customer_city,
	product_name, category, unit_price, quantity)
VALUES
(7,  'demo-company', 'SO-1006', '2026-02-15', 'Omar Mart', 'Lahore', 'Olive oil 1L', 'Oils', 4.2000, 5),
(13, 'demo-company', 'SO-1006', '2026-02-15', 'Omar Mart', 'Lahore', 'Vinegar 500ml', 'Oils', 4.2000, 5);

-- A copy on purpose: the city an order was shipped to, as it was on the day of the sale.
-- It is not read from customers, because customers.city changes when the customer moves.
-- Filled from the sheet for each order. SO-1008 keeps Rawalpindi, even though the customer now lives in Lahore.

ALTER TABLE staging.orders ADD COLUMN ship_to_city text;

UPDATE staging.orders o
SET ship_to_city = s.customer_city
FROM (SELECT DISTINCT ON (org_id, order_no) org_id, order_no, customer_city
	FROM staging.sales_1nf
	ORDER BY org_id, order_no, row_no) s
WHERE o.org_id = s.org_id AND o.order_no = s.order_no;

ALTER TABLE staging.orders ALTER COLUMN ship_to_city SET NOT NULL;

-- Today's price of each product. Only the business sets it. An order copies it into
-- order_items.unit_price when it is saved, so a later price change never touches old orders.
-- NULL means "not set yet": create_order refuses the product instead of guessing.
ALTER TABLE staging.products ADD COLUMN current_price numeric(12,4) CHECK (current_price >= 0);

-- A product that was only ever sold at one price starts with that price. Tea was sold at two
-- prices and the vinegar's price is unknown, so both stay NULL until the business decides.
UPDATE staging.products p
SET current_price = s.price
FROM (SELECT org_id, product_name, min(unit_price) AS price FROM staging.order_items
	GROUP BY org_id, product_name HAVING count(DISTINCT unit_price) = 1 AND min(unit_price) > 0) s
WHERE p.org_id = s.org_id AND p.product_name = s.product_name;

-- Who recorded the order. Empty for the orders that came from the spreadsheet.
ALTER TABLE staging.orders ADD COLUMN created_by text;

-- The last order number of each company. One row per company, so two orders saved at the
-- same moment wait for each other and never get the same number.
CREATE TABLE staging.order_counters (
	org_id  text PRIMARY KEY,
	last_no integer NOT NULL
);
INSERT INTO staging.order_counters (org_id, last_no)
SELECT org_id, max(substring(order_no FROM '^SO-([0-9]+)$')::int) FROM staging.orders
GROUP BY org_id HAVING max(substring(order_no FROM '^SO-([0-9]+)$')::int) IS NOT NULL;

-- list_orders reads one company's newest orders first. This index gives them in that order.
CREATE INDEX orders_newest_first ON staging.orders (org_id, order_date DESC, order_no DESC);

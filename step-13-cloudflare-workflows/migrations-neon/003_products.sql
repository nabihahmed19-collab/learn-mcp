-- Third normal form, part 1: a product's category belongs to the product, not to each sale.
-- The product table holds each product once. Order lines will point at it in a later migration.
-- The key includes org_id, so one company can never point at another company's product.

CREATE TABLE staging.products (
	org_id       text NOT NULL,
	product_name text NOT NULL CHECK (length(product_name) > 0),
	category     text NOT NULL CHECK (length(category) > 0),
	PRIMARY KEY (org_id, product_name)
);

-- Copy each product once. DISTINCT stops "Rice 5kg" from being stored on every sale.
-- If a product were ever in two categories, this insert would fail and we would have to decide which is right.
INSERT INTO staging.products (org_id, product_name, category)
SELECT DISTINCT org_id, product_name, category
FROM staging.sales_1nf;

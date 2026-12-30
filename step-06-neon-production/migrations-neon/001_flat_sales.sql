-- The messy spreadsheet, loaded as it is: one row per order line.
-- Each row repeats the customer's name and city, and the product's name, category and price.
-- Stockroom will fix this design in later migrations. This table is kept on purpose, so
-- the anomalies can be shown with real queries.

CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE staging.flat_sales (
	row_no        integer PRIMARY KEY,
	org_id        text NOT NULL,
	order_no      text NOT NULL,
	order_date    date NOT NULL,
	customer_name text NOT NULL,
	customer_city text NOT NULL,
	product_name  text NOT NULL,
	category      text NOT NULL,
	unit_price    numeric(12,4) NOT NULL,
	quantity      integer NOT NULL
);

-- Demo company sample. Note row 7: two products were typed into one cell (a 1NF problem),
-- and Omar's city differs between rows 4 and 9 (an update anomaly waiting to happen).
INSERT INTO staging.flat_sales VALUES
(1,  'demo-company', 'SO-1001', '2026-01-05', 'Ali Traders',  'Lahore',   'Olive oil 1L',  'Oils',    4.2000, 10),
(2,  'demo-company', 'SO-1001', '2026-01-05', 'Ali Traders',  'Lahore',   'Rice 5kg',      'Grains',  12.5000, 4),
(3,  'demo-company', 'SO-1002', '2026-01-12', 'Sara Stores',  'Karachi',  'Tea 250g',      'Beverages', 3.1000, 20),
(4,  'demo-company', 'SO-1003', '2026-01-20', 'Omar Mart',    'Lahore',   'Olive oil 1L',  'Oils',    4.2000, 6),
(5,  'demo-company', 'SO-1004', '2026-02-02', 'Sara Stores',  'Karachi',  'Rice 5kg',      'Grains',  12.5000, 8),
(6,  'demo-company', 'SO-1005', '2026-02-09', 'Ali Traders',  'Lahore',   'Tea 250g',      'Beverages', 3.1000, 12),
(7,  'demo-company', 'SO-1006', '2026-02-15', 'Omar Mart',    'Lahore',   'Olive oil 1L; Vinegar 500ml', 'Oils', 4.2000, 5),
(8,  'demo-company', 'SO-1007', '2026-03-01', 'Sara Stores',  'Karachi',  'Olive oil 1L',  'Oils',    4.2000, 3),
(9,  'demo-company', 'SO-1008', '2026-03-10', 'Omar Mart',    'Rawalpindi', 'Rice 5kg',    'Grains',  12.5000, 2),
(10, 'demo-company', 'SO-1009', '2026-03-18', 'Ali Traders',  'Lahore',   'Rice 5kg',      'Grains',  12.5000, 6),
(11, 'demo-company', 'SO-1010', '2026-04-04', 'Sara Stores',  'Karachi',  'Tea 250g',      'Beverages', 3.1000, 15),
(12, 'demo-company', 'SO-1011', '2026-04-22', 'Omar Mart',    'Lahore',   'Tea 250g',      'Beverages', 3.4000, 9);

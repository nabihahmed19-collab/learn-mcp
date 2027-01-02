-- The role that the Worker uses. It is made here, in SQL, and not in the Neon console: a role
-- made in the console gets BYPASSRLS, which skips every row-level security policy.
-- It has no password yet, so nobody can sign in with it. `npm run db:connector` sets one.
CREATE ROLE stockroom_connector LOGIN
	NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- Lets the owner act as this role in the tests (SET ROLE), which try to break the rules.
GRANT stockroom_connector TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;

GRANT USAGE ON SCHEMA staging TO stockroom_connector;
-- The two spreadsheet tables are history, so the server only reads them.
GRANT SELECT ON staging.flat_sales, staging.sales_1nf TO stockroom_connector;
-- No DELETE: no tool deletes sales data. No CREATE, ALTER or TRUNCATE either.
GRANT SELECT, INSERT, UPDATE ON
	staging.products, staging.customers, staging.orders, staging.order_items, staging.order_counters
	TO stockroom_connector;

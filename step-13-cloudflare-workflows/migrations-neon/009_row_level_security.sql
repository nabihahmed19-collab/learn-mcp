-- The database itself keeps each company's rows apart, even when a query forgets its filter.

-- These two keys had no company in them, so an error about a duplicate key could tell one
-- company that another company's row exists. Every key now starts with the company.
ALTER TABLE staging.flat_sales DROP CONSTRAINT flat_sales_pkey, ADD PRIMARY KEY (org_id, row_no);
ALTER TABLE staging.sales_1nf DROP CONSTRAINT sales_1nf_pkey, ADD PRIMARY KEY (org_id, row_no);

DO $$
DECLARE t text;
BEGIN
	FOREACH t IN ARRAY ARRAY['flat_sales', 'sales_1nf', 'products', 'customers', 'orders', 'order_items', 'order_counters']
	LOOP
		EXECUTE format('ALTER TABLE staging.%I ENABLE ROW LEVEL SECURITY', t);
		-- FORCE holds the table's owner to the policy too.
		EXECUTE format('ALTER TABLE staging.%I FORCE ROW LEVEL SECURITY', t);
		-- For every role. USING hides other companies' rows. WITH CHECK refuses to write one.
		-- With no company set, current_setting gives NULL or '', which matches no row.
		EXECUTE format('CREATE POLICY one_company ON staging.%I FOR ALL TO PUBLIC
			USING (org_id = current_setting(''app.tenant_id'', true))
			WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', t);
		-- After a transaction ends, the setting is '' and not NULL, so no row may have '' as its company.
		EXECUTE format('ALTER TABLE staging.%I ADD CHECK (org_id <> '''')', t);
		-- Row-level security doesn't apply to TRUNCATE, so nobody may use it.
		EXECUTE format('REVOKE TRUNCATE ON staging.%I FROM PUBLIC, CURRENT_USER, stockroom_connector', t);
	END LOOP;
END $$;

-- Bulk imports: one row for each import, and one row for the outcome of each CSV row.

-- The order's number in the customer's old system. It is unique in a company, so the same file
-- sent twice can't make the same order twice. Orders made in Stockroom have none.
ALTER TABLE staging.orders ADD COLUMN external_ref text CHECK (char_length(external_ref) BETWEEN 1 AND 50);
CREATE UNIQUE INDEX orders_external_ref ON staging.orders (org_id, external_ref) WHERE external_ref IS NOT NULL;

CREATE TABLE staging.imports (
	org_id      text NOT NULL CHECK (org_id <> ''),
	import_id   uuid NOT NULL,
	created_by  text NOT NULL,
	status      text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'finished', 'refused', 'failed')),
	reason      text,
	total_rows  integer NOT NULL CHECK (total_rows > 0),
	created_at  timestamptz NOT NULL DEFAULT now(),
	finished_at timestamptz,
	PRIMARY KEY (org_id, import_id)
);
CREATE INDEX imports_by_person ON staging.imports (org_id, created_by, created_at DESC);

-- The import ID and the row number are the key: a message that arrives twice finds its rows
-- here already, and saves nothing. There are no counters that a repeat could add to twice.
CREATE TABLE staging.import_rows (
	org_id       text NOT NULL CHECK (org_id <> ''),
	import_id    uuid NOT NULL,
	row_no       integer NOT NULL,
	outcome      text NOT NULL CHECK (outcome IN ('done', 'skipped', 'failed')),
	external_ref text,
	code         text,
	reason       text,
	order_no     text,
	PRIMARY KEY (org_id, import_id, row_no),
	FOREIGN KEY (org_id, import_id) REFERENCES staging.imports (org_id, import_id),
	FOREIGN KEY (org_id, order_no) REFERENCES staging.orders (org_id, order_no),
	CHECK ((outcome = 'done') = (order_no IS NOT NULL)),
	CHECK ((outcome = 'failed') = (reason IS NOT NULL))
);

DO $$
DECLARE t text;
BEGIN
	FOREACH t IN ARRAY ARRAY['imports', 'import_rows']
	LOOP
		EXECUTE format('ALTER TABLE staging.%I ENABLE ROW LEVEL SECURITY', t);
		EXECUTE format('ALTER TABLE staging.%I FORCE ROW LEVEL SECURITY', t);
		EXECUTE format('CREATE POLICY one_company ON staging.%I FOR ALL TO PUBLIC
			USING (org_id = current_setting(''app.tenant_id'', true))
			WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', t);
		EXECUTE format('REVOKE TRUNCATE ON staging.%I FROM PUBLIC, CURRENT_USER', t);
	END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON staging.imports TO stockroom_connector;
-- An outcome is written once and never changed.
GRANT SELECT, INSERT ON staging.import_rows TO stockroom_connector;

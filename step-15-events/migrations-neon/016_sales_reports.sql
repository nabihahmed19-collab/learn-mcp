-- Year-end sales reports: one row for each run of the generate_sales_report Workflow. The run ID
-- is the key, so a step that runs twice finds the same row and can't make a second report.
CREATE TABLE staging.sales_reports (
	org_id            text NOT NULL CHECK (org_id <> ''),
	run_id            uuid NOT NULL,
	report_year       integer NOT NULL CHECK (report_year BETWEEN 2000 AND 2100),
	created_by        text NOT NULL,
	status            text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'awaiting_approval', 'published', 'refused', 'expired', 'failed')),
	current_step      text NOT NULL DEFAULT 'Waiting to start',
	reason            text,
	-- The snapshot. It is written once, and an approval is for exactly these numbers.
	orders            integer,
	units             bigint,
	revenue           numeric(18,2),
	totals            jsonb,
	-- A checksum of every order line that was read. Another checksum later means that sales changed.
	fingerprint       numeric,
	created_at        timestamptz NOT NULL DEFAULT now(),
	approve_by        timestamptz,
	approved_by       text,
	self_approved     boolean,
	approved_outdated boolean,
	finished_at       timestamptz,
	PRIMARY KEY (org_id, run_id),
	CHECK (status NOT IN ('awaiting_approval', 'published') OR (totals IS NOT NULL AND fingerprint IS NOT NULL AND approve_by IS NOT NULL)),
	CHECK ((status = 'published') = (approved_by IS NOT NULL))
);
CREATE INDEX sales_reports_newest ON staging.sales_reports (org_id, created_at DESC);

ALTER TABLE staging.sales_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.sales_reports FORCE ROW LEVEL SECURITY;
CREATE POLICY one_company ON staging.sales_reports FOR ALL TO PUBLIC
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));
REVOKE TRUNCATE ON staging.sales_reports FROM PUBLIC, CURRENT_USER;
GRANT SELECT, INSERT, UPDATE ON staging.sales_reports TO stockroom_connector;

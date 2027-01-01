-- Step 14: a report is also an MCP task. It can cover more than one year, ask for a yes before a
-- large one is built, show its progress, and be cancelled.
ALTER TABLE staging.sales_reports
	ADD COLUMN report_to_year  integer,
	ADD COLUMN progress_done   integer NOT NULL DEFAULT 0,
	ADD COLUMN progress_total  integer,
	ADD COLUMN orders_expected integer,
	ADD COLUMN confirm_by      timestamptz,
	ADD COLUMN cancelled_by    text,
	ADD COLUMN updated_at      timestamptz NOT NULL DEFAULT now();

-- The reports of step 13 all covered one year.
UPDATE staging.sales_reports SET report_to_year = report_year, updated_at = coalesce(finished_at, created_at);

ALTER TABLE staging.sales_reports
	ALTER COLUMN report_to_year SET NOT NULL,
	ADD CHECK (report_to_year BETWEEN report_year AND 2100),
	DROP CONSTRAINT sales_reports_status_check,
	ADD CONSTRAINT sales_reports_status_check CHECK (status IN ('running', 'awaiting_confirmation', 'awaiting_approval', 'published', 'refused', 'expired', 'failed', 'cancelled')),
	ADD CHECK (status <> 'awaiting_confirmation' OR (orders_expected IS NOT NULL AND confirm_by IS NOT NULL)),
	-- A cancelled report keeps its record, but never its numbers.
	ADD CHECK (status <> 'cancelled' OR (reason IS NOT NULL AND totals IS NULL AND revenue IS NULL));

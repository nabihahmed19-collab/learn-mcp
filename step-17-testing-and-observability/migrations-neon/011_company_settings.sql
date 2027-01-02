-- Each company's own settings: one row per company, under the same policy as the sales tables.
-- NULL means "not set yet", so a tool can say so instead of guessing.
CREATE TABLE staging.company_settings (
	org_id            text PRIMARY KEY CHECK (org_id <> ''),
	currency          text CHECK (currency ~ '^[A-Z]{3}$'),
	fiscal_year_start text CHECK (fiscal_year_start ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
	sales_threshold   numeric(14,2) CHECK (sales_threshold >= 0),
	updated_by        text NOT NULL,
	updated_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE staging.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.company_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY one_company ON staging.company_settings FOR ALL TO PUBLIC
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));
REVOKE TRUNCATE ON staging.company_settings FROM PUBLIC, CURRENT_USER;
GRANT SELECT, INSERT, UPDATE ON staging.company_settings TO stockroom_connector;

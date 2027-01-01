-- Each company's playbook: one row per company, under the same policy as the other tables.
-- It holds plain data. The server turns it into the company-playbook skill as quoted text.
CREATE TABLE staging.company_playbooks (
	org_id               text PRIMARY KEY CHECK (org_id <> ''),
	monthly_sales_target numeric(14,2) CHECK (monthly_sales_target >= 0),
	product_terms        text CHECK (char_length(product_terms) BETWEEN 1 AND 300),
	sign_off_steps       text[] NOT NULL DEFAULT '{}' CHECK (cardinality(sign_off_steps) <= 6),
	updated_by           text NOT NULL,
	updated_at           timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE staging.company_playbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.company_playbooks FORCE ROW LEVEL SECURITY;
CREATE POLICY one_company ON staging.company_playbooks FOR ALL TO PUBLIC
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));
REVOKE TRUNCATE ON staging.company_playbooks FROM PUBLIC, CURRENT_USER;
GRANT SELECT, INSERT, UPDATE ON staging.company_playbooks TO stockroom_connector;

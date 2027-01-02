-- Who called which tool, when, and how it ended. IDs only: no names, no emails, no texts.
-- One row for every call that could change something, also the refused ones.
CREATE TABLE staging.audit_log (
	org_id   text NOT NULL CHECK (org_id <> ''),
	audit_id uuid NOT NULL DEFAULT gen_random_uuid(),
	at       timestamptz NOT NULL DEFAULT now(),
	user_id  text NOT NULL,
	tool     text NOT NULL CHECK (char_length(tool) BETWEEN 1 AND 100),
	outcome  text NOT NULL CHECK (outcome IN ('done', 'asked', 'refused', 'limited', 'failed')),
	-- The note, order, report, import or person that the call was about.
	target   text CHECK (char_length(target) <= 64),
	PRIMARY KEY (org_id, audit_id)
);
CREATE INDEX audit_log_newest ON staging.audit_log (org_id, at DESC);

ALTER TABLE staging.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY one_company ON staging.audit_log FOR ALL TO PUBLIC
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));
REVOKE TRUNCATE ON staging.audit_log FROM PUBLIC, CURRENT_USER;
-- The server can add a line and read it. It can never change or delete one.
GRANT SELECT, INSERT ON staging.audit_log TO stockroom_connector;

-- The transactional outbox. An event is written here in the same transaction as the change that
-- caused it, so an order that is rolled back leaves no event, and an order that is saved never
-- loses one. The queue reads it later. Rows that were published more than 7 days ago are deleted.
CREATE TABLE staging.company_events (
	org_id       text NOT NULL CHECK (org_id <> ''),
	-- 1, 2, 3 and so on inside one company. Apps use it to say "I have everything up to here".
	position     bigint NOT NULL CHECK (position > 0),
	event_id     uuid NOT NULL DEFAULT gen_random_uuid(),
	name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
	-- Who caused it. It is never sent to an app: it only answers "was this my own order?".
	caused_by    text NOT NULL,
	data         jsonb NOT NULL CHECK (octet_length(data::text) <= 4000),
	occurred_at  timestamptz NOT NULL DEFAULT now(),
	published_at timestamptz,
	PRIMARY KEY (org_id, position),
	UNIQUE (org_id, event_id)
);
CREATE INDEX company_events_waiting ON staging.company_events (org_id, position) WHERE published_at IS NULL;

-- One row per company. Locking it gives events their order. It also remembers the last month and
-- the last target that the target alert rang for, so it rings once for each target.
CREATE TABLE staging.company_event_state (
	org_id        text PRIMARY KEY CHECK (org_id <> ''),
	last_position bigint NOT NULL DEFAULT 0,
	rung_month    text CHECK (rung_month ~ '^\d{4}-\d{2}$'),
	rung_target   numeric(14,2)
);

ALTER TABLE staging.company_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.company_events FORCE ROW LEVEL SECURITY;
ALTER TABLE staging.company_event_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.company_event_state FORCE ROW LEVEL SECURITY;
CREATE POLICY one_company ON staging.company_events FOR ALL TO PUBLIC
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));
CREATE POLICY one_company ON staging.company_event_state FOR ALL TO PUBLIC
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));
REVOKE TRUNCATE ON staging.company_events, staging.company_event_state FROM PUBLIC, CURRENT_USER;
-- An event never changes after it is written. Only its "published" mark does.
GRANT SELECT, INSERT, DELETE ON staging.company_events TO stockroom_connector;
GRANT UPDATE (published_at) ON staging.company_events TO stockroom_connector;
GRANT SELECT, INSERT, UPDATE ON staging.company_event_state TO stockroom_connector;

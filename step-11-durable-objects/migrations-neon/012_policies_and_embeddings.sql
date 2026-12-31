-- Search by meaning. Embeddings live beside the business data, under the same rules.
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

CREATE TABLE staging.policy_documents (
	org_id      text NOT NULL CHECK (org_id <> ''),
	document_id text NOT NULL CHECK (document_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	title       text NOT NULL CHECK (length(title) > 0),
	updated_by  text NOT NULL,
	updated_at  timestamptz NOT NULL DEFAULT now(),
	PRIMARY KEY (org_id, document_id)
);

-- One row per rule. `line` is the rule's line in the document, so an answer can cite it.
-- vector(1024) must match the model, bge-m3: a vector of another length is refused.
CREATE TABLE staging.policy_passages (
	org_id      text NOT NULL CHECK (org_id <> ''),
	document_id text NOT NULL,
	line        integer NOT NULL CHECK (line > 0),
	content     text NOT NULL CHECK (length(content) > 0),
	embedding   public.vector(1024) NOT NULL,
	PRIMARY KEY (org_id, document_id, line),
	-- The company is in this key too, so a passage can't belong to another company's document.
	FOREIGN KEY (org_id, document_id) REFERENCES staging.policy_documents (org_id, document_id)
);

ALTER TABLE staging.products ADD COLUMN description text, ADD COLUMN description_embedding public.vector(1024);

DO $$
DECLARE t text;
BEGIN
	FOREACH t IN ARRAY ARRAY['policy_documents', 'policy_passages']
	LOOP
		EXECUTE format('ALTER TABLE staging.%I ENABLE ROW LEVEL SECURITY', t);
		EXECUTE format('ALTER TABLE staging.%I FORCE ROW LEVEL SECURITY', t);
		EXECUTE format('CREATE POLICY one_company ON staging.%I FOR ALL TO PUBLIC
			USING (org_id = current_setting(''app.tenant_id'', true))
			WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', t);
		EXECUTE format('REVOKE TRUNCATE ON staging.%I FROM PUBLIC, CURRENT_USER, stockroom_connector', t);
	END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON staging.policy_documents, staging.policy_passages TO stockroom_connector;
-- The first DELETE that the server gets: a new version of a document replaces its old rules.
GRANT DELETE ON staging.policy_passages TO stockroom_connector;

-- One plain sentence per sample product. `npm run embed` makes their embeddings.
-- No company filter on purpose: this runs as the owner, for every company with the sample products.
UPDATE staging.products p SET description = d.description
FROM (VALUES
	('Olive oil 1L', 'A one-litre bottle of olive oil for frying, cooking and salad dressing.'),
	('Rice 5kg', 'A five-kilogram bag of dry white rice, a filling side dish that feeds a large family.'),
	('Tea 250g', 'A 250-gram pack of black tea leaves for making a hot drink in the morning.'),
	('Vinegar 500ml', 'A half-litre bottle of sour vinegar for pickling vegetables and cleaning kitchen surfaces.')
) AS d(product_name, description)
WHERE p.product_name = d.product_name;

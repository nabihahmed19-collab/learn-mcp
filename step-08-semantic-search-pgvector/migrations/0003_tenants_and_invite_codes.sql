-- Where each company's business data lives. A company with no row here is on the shared database.
-- It sits beside the sign-in tables because every request already reads those to check the
-- membership. So a dedicated company never depends on the shared database, not even to be found.
-- Only an operator changes this table. No tool and no page does.
CREATE TABLE "tenants" (
	"org_id" text NOT NULL PRIMARY KEY REFERENCES "organization" ("id") ON DELETE CASCADE,
	"tier" text NOT NULL CHECK ("tier" IN ('shared', 'enterprise')),
	-- The name of a Hyperdrive binding. It is a name, not an address, and it holds no password.
	"database" text NOT NULL,
	CHECK (("tier" = 'shared') = ("database" = 'HYPERDRIVE'))
);
-- Two companies can never point at the same dedicated database.
CREATE UNIQUE INDEX "tenants_one_company_per_dedicated_database" ON "tenants" ("database") WHERE "tier" = 'enterprise';

-- The SHA-256 hash of the one-time code that an admin gives to the invited person.
-- The code itself is never stored.
ALTER TABLE "invitation" ADD COLUMN "codeHash" text;

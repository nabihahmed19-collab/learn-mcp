#!/usr/bin/env bash
# Checks the four rules of ARCHITECTURE.md. CI runs it on every push. Run it with: npm run check:architecture
#
# It searches the text of src/, line by line, so it can't catch:
#   - a forbidden thing reached in a roundabout way: a re-export, a renamed import, env["BETTER_" + "AUTH_SECRET"]
#   - an input split over two lines, or a company ID hidden under another name, such as "shop: z.string()"
#   - a storage name that leaves the company out when it is first put in a variable
#   - wrong logic inside an allowed file, such as database.ts setting the wrong company
# The cross-tenant tests and a person's review are there for those.

set -u
cd "$(dirname "$0")/.." || exit 2
failed=0

# rule <number and name> <what to do instead> <pattern> <allowed files, separated by spaces> <folders...>
rule() {
	local name=$1 instead=$2 pattern=$3 allowed=$4
	shift 4
	local folder file found status
	for folder in "$@"; do
		# A renamed folder must not turn a rule off without anybody noticing.
		[ -d "$folder" ] || { echo "ERROR: rule $name: the folder $folder is missing, so nothing was checked."; exit 2; }
	done
	for file in $allowed; do
		[ -f "$file" ] || { echo "ERROR: rule $name: the allowed file $file is missing. Was it renamed?"; exit 2; }
	done

	found=$(grep -rnE --include='*.ts' --include='*.tsx' -- "$pattern" "$@")
	status=$?
	# grep gives 1 for "nothing found", and 2 or more when the search itself failed.
	[ "$status" -le 1 ] || { echo "ERROR: rule $name: the search failed."; exit 2; }
	for file in $allowed; do found=$(printf '%s\n' "$found" | grep -v "^$file:"); done

	if [ -n "$found" ]; then
		echo "BROKEN: rule $name"
		printf '%s\n' "$found" | sed 's/^/  /'
		echo "  Instead: $instead"
		failed=1
	else
		echo "ok: rule $name"
	fi
}

Q="[\"'\`]"

rule "1a (only the tenant module loads the database driver)" \
	"use sales.run(...) from src/tenant/database.ts." \
	"(from|import|import\(|require\()[[:space:]]*$Q(pg|postgres|@neondatabase/serverless)[/\"'\`]" \
	"src/tenant/neon.ts" src

rule "1b (only database.ts opens the database and sets the company)" \
	"use sales.run(...) from src/tenant/database.ts." \
	"connectNeon|app\.tenant_id|$Q(BEGIN|COMMIT|ROLLBACK)" \
	"src/tenant/database.ts src/tenant/neon.ts" src

rule "2 (only names.ts makes the names of stored things)" \
	"use tenantKey, tenantObjectName or tenantRunId from src/tenant/names.ts." \
	"${Q}org[:-]|(idFromName|getByName)\([[:space:]]*$Q|(NOTES|kv)\.(get|put|delete|list)\([[:space:]]*$Q" \
	"src/tenant/names.ts" src

rule "3 (only two files read a secret)" \
	"let src/server.ts read it and pass on what it makes, not the secret." \
	"BETTER_AUTH_SECRET|CONFIRMATION_KEY|process\.env" \
	"src/auth/auth.ts src/server.ts" src

rule "4 (no tool, prompt or resource asks for a company or user ID)" \
	"take the company and the user from the verified sign-in (TenantContext)." \
	"\b(org|organi[sz]ation|company|tenant|user|member)_?[iI][dD]$Q?[[:space:]]*:[[:space:]]*z\." \
	"" src/tools src/prompts src/resources src/tasks

[ "$failed" -eq 0 ] && echo "All architecture rules hold."
exit "$failed"

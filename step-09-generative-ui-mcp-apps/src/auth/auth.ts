import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { jwt, organization } from "better-auth/plugins";
import { fetchClientMetadata, isTrustedMetadataUrl } from "./client-metadata.ts";
import { ensureCompany, findMembership, listMemberships } from "./companies.ts";
import { ALL_SCOPES, COMPANY_WRITE, FIRST_SCOPES, MEMBERS_READ, NOTES_WRITE, SALES_WRITE } from "./scopes.ts";

export type AuthEnv = Pick<Env, "AUTH_DB" | "BETTER_AUTH_SECRET" | "BETTER_AUTH_URL">;

/** The claim in our tokens that names the company the person chose. */
export const COMPANY_CLAIM = "org_id";

/** The exact address a token must be made for. A token for any other server is refused. */
export const mcpResource = (env: Pick<Env, "BETTER_AUTH_URL">) => `${env.BETTER_AUTH_URL}/mcp`;

/**
 * The settings of the sign-in server. auth.cli.ts uses them too, to write the database tables.
 * `database` is separate because that tool can't open a D1 database.
 */
export function authOptions(env: AuthEnv) {
	const db = env.AUTH_DB;
	return {
		appName: "Stockroom Notes",
		baseURL: env.BETTER_AUTH_URL,
		secret: env.BETTER_AUTH_SECRET,

		// People prove who they are with an email and a password. Better Auth stores only a
		// scrypt hash. There is no email service yet, so an address is not verified and a
		// forgotten password can't be reset.
		emailAndPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 },

		// Slows down password guessing. The counts are in the database, because each request
		// may run in a different copy of the Worker.
		rateLimit: { enabled: true, storage: "database" as const },
		advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },

		// The jwt plugin's own /token would hand out a session token signed with the same key.
		disabledPaths: ["/token"],

		databaseHooks: {
			session: {
				create: {
					// Runs at each sign-in, so a new person has a company before anything else happens.
					before: async (session: { userId: string }) => {
						const user = await db
							.prepare(`SELECT id, name FROM "user" WHERE id = ?`)
							.bind(session.userId)
							.first<{ id: string; name: string }>();
						if (!user) return false;
						return { data: { ...session, activeOrganizationId: await ensureCompany(db, user) } };
					},
				},
			},
		},

		plugins: [
			// Signs the tokens, and publishes the public keys that prove the signature.
			jwt({ disableSettingJwtHeader: true }),

			// Companies, members and roles. We make the first company ourselves, in ensureCompany.
			organization({
				creatorRole: "admin",
				allowUserToCreateOrganization: false,
				// The hash of an invitation's one-time code. See members.ts.
				schema: { invitation: { additionalFields: { codeHash: { type: "string", required: false, input: false, returned: false } } } },
			}),

			// The OAuth server for MCP, so there is no oauthProvider() beside it.
			mcp({
				loginPage: "/sign-in",
				consentPage: "/consent",
				// Tokens are made for this address only (the "audience").
				resource: mcpResource(env),
				scopes: ALL_SCOPES,
				// Only people sign in here. No tokens for programs without a person.
				grantTypes: ["authorization_code", "refresh_token"],
				// We build this object on each request, so remember that the address is saved.
				resourceSeedScope: "process",

				postLogin: {
					// Somebody in two or more companies picks one each time they connect an app.
					page: "/choose-company",
					shouldRedirect: async ({ user, session, isContinuation }) => {
						const companies = await listMemberships(db, user.id);
						const chosen = companies.some((company) => company.orgId === session.activeOrganizationId);
						return !chosen || (!isContinuation && companies.length > 1);
					},
					// The company is saved with the approval, and from there it goes into the token.
					consentReferenceId: async ({ user, session }) => {
						const orgId = session.activeOrganizationId;
						if (typeof orgId !== "string" || !(await findMembership(db, user.id, orgId))) {
							throw new APIError("FORBIDDEN", { message: "Choose a company you belong to." });
						}
						return orgId;
					},
				},

				// Runs for every token, also when an app renews one. So a person who was removed
				// from the company gets no new token. The role is NOT written here, because it can
				// change while a token is still good: tenant/context.ts reads it on every request.
				customAccessTokenClaims: async ({ user, referenceId }) => {
					if (!user || !referenceId || !(await findMembership(db, user.id, referenceId))) {
						throw new APIError("BAD_REQUEST", {
							error: "invalid_grant",
							error_description: "You are not a member of this company.",
						});
					}
					return { [COMPANY_CLAIM]: referenceId };
				},

				// The older way for an app to register itself. Claude and ChatGPT don't need it: they
				// use cimd() below. It stays for tools such as the MCP Inspector. Anybody can call it,
				// so it gives an app nothing by itself: a person must still sign in and approve.
				allowDynamicClientRegistration: true,
				allowUnauthenticatedClientRegistration: true,
				clientRegistrationDefaultApplicationType: "infer",
				clientRegistrationDefaultScopes: [...FIRST_SCOPES, "offline_access"],
				clientRegistrationAllowedScopes: [NOTES_WRITE, SALES_WRITE, MEMBERS_READ, COMPANY_WRITE],
			}),

			// The way that the MCP spec prefers: the app's ID is the address of its own document.
			cimd({
				metadataProfile: "mcp-2026-07-28",
				fetchClientMetadataResource: fetchClientMetadata,
				isMetadataDocumentUrlAllowed: isTrustedMetadataUrl,
			}),
		],
	};
}

/** Call this inside a request, never once for the whole Worker: a database link belongs to one request. */
export const createAuth = (env: AuthEnv) => betterAuth({ ...authOptions(env), database: env.AUTH_DB });

export type Auth = ReturnType<typeof createAuth>;

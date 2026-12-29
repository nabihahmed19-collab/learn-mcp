import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { Auth } from "../auth/auth.ts";
import { type Membership, listMemberships } from "../auth/companies.ts";
import { MEMBERS_READ, SCOPE_LABELS } from "../auth/scopes.ts";
import { errorBox, escapeHtml, page } from "./html.ts";

// The three pages a person sees when they connect an app: sign in, choose a company, approve.
// Better Auth sends the browser to each page with the app's request in the address, signed,
// so that nobody can change it on the way. Each form posts back to the same address.

type PageContext = { request: Request; auth: Auth; db: D1Database; baseURL: string };

const NOT_FROM_AN_APP = "Start from the app that you want to connect, such as Claude or ChatGPT. This link is not complete, or it is too old.";

export async function handlePage(context: PageContext): Promise<Response> {
	const { request, baseURL } = context;
	const { pathname, search } = new URL(request.url);

	if (request.method === "POST") {
		// A form on another site must not be able to sign somebody in, or approve an app for them.
		if (request.headers.get("Origin") !== new URL(baseURL).origin) return page("Not allowed", errorBox("This form came from another site."), 403);
	} else if (request.method !== "GET") {
		return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
	}

	const { secret } = await context.auth.$context;
	const query = search.slice(1);
	if (!query || !(await verifyOAuthQueryParams(query, secret))) return page("Stockroom Notes", errorBox(NOT_FROM_AN_APP), 400);

	const form = request.method === "POST" ? await request.formData() : null;
	const field = (name: string) => {
		const value = form?.get(name);
		return typeof value === "string" ? value : "";
	};

	if (pathname === "/sign-in" || pathname === "/sign-up") return signIn(context, pathname, search, form !== null, field);

	const session = await context.auth.api.getSession({ headers: request.headers });
	if (!session) return redirect(`/sign-in${search}`);

	if (pathname === "/sign-out") return form ? signOut(context, search) : redirect(`/consent${search}`);

	const companies = await listMemberships(context.db, session.user.id);
	if (pathname === "/choose-company") return chooseCompany(context, search, companies, form !== null, field("company"));

	const company = companies.find((one) => one.orgId === (session.session as { activeOrganizationId?: string | null }).activeOrganizationId);
	if (!company) return page("Stockroom Notes", errorBox("You don't belong to that company any more. Connect the app again."), 403);
	return consent(context, search, session.user.email, company, form !== null, field("answer"));
}

const redirect = (location: string, headers = new Headers()) => {
	headers.set("Location", location);
	headers.set("Cache-Control", "no-store");
	return new Response(null, { status: 303, headers });
};

/** Sends a form's answer to Better Auth, with the person's cookie and the signed request. */
async function callAuth({ request, auth, baseURL }: PageContext, path: string, body: Record<string, unknown>) {
	const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json" });
	for (const name of ["Cookie", "Origin", "User-Agent", "CF-Connecting-IP"]) {
		const value = request.headers.get(name);
		if (value) headers.set(name, value);
	}
	const response = await auth.handler(
		new Request(`${baseURL}/api/auth${path}`, { method: "POST", headers, body: JSON.stringify(body) }),
	);
	const reply = (await response.json().catch(() => null)) as { url?: string; code?: string; message?: string } | null;
	return { response, reply };
}

/** Goes to the next page that Better Auth names, and passes on the cookies it set. */
function goOn({ response, reply }: Awaited<ReturnType<typeof callAuth>>): Response | null {
	if (!response.ok || !reply?.url) return null;
	const headers = new Headers();
	for (const cookie of response.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
	return redirect(reply.url, headers);
}

async function signIn(
	context: PageContext,
	pathname: string,
	search: string,
	posted: boolean,
	field: (name: string) => string,
): Promise<Response> {
	const creating = pathname === "/sign-up";
	let problem: string | undefined;
	let status = 200;

	if (posted) {
		const email = field("email").trim();
		const password = field("password");
		const name = field("name").replace(/[\p{Cc}\p{Cs}]/gu, " ").trim().slice(0, 80);
		if (creating && !name) {
			[problem, status] = ["Please type your name.", 400];
		} else {
			const answer = await callAuth(context, creating ? "/sign-up/email" : "/sign-in/email", {
				...(creating && { name }),
				email,
				password,
				oauth_query: search.slice(1),
			});
			const next = goOn(answer);
			if (next) return next;
			status = answer.response.ok ? 500 : answer.response.status;
			problem =
				status === 429
					? "Too many tries. Wait a minute, then try again."
					: status >= 500
						? "Something went wrong on our side. Please try again."
						: creating
							? "We could not make this account. Use a real email address that has no account here yet, and a password of 12 to 128 characters."
							: "The email or the password is not right.";
			if (status >= 500) console.error("sign-in failed", answer.reply?.code);
		}
	}

	const query = escapeHtml(search);
	const value = posted ? ` value="${escapeHtml(field("email"))}"` : "";
	const email = `<label>Email <input name="email" type="email" autocomplete="email" required${value}></label>`;
	if (creating) {
		return page(
			"Create an account",
			`${errorBox(problem)}
<form method="post" action="/sign-up${query}">
<label>Your name <input name="name" autocomplete="name" maxlength="80" required></label>${email}
<label>Password, at least 12 characters <input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></label>
<button>Create account</button></form>
<p><a href="/sign-in${query}">I already have an account</a></p>
<p class="small">There is no way to reset a forgotten password yet, so keep it in a password manager.</p>`,
			status,
		);
	}
	return page(
		"Sign in to Stockroom Notes",
		`${errorBox(problem)}
<form method="post" action="/sign-in${query}">${email}
<label>Password <input name="password" type="password" autocomplete="current-password" required></label>
<button>Sign in</button></form>
<p><a href="/sign-up${query}">Create an account</a></p>`,
		status,
	);
}

async function signOut(context: PageContext, search: string): Promise<Response> {
	const { response } = await callAuth(context, "/sign-out", {});
	const headers = new Headers();
	for (const cookie of response.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
	return redirect(`/sign-in${search}`, headers);
}

async function chooseCompany(
	context: PageContext,
	search: string,
	companies: Membership[],
	posted: boolean,
	chosen: string,
): Promise<Response> {
	let problem: string | undefined;
	if (posted) {
		// The list on the page is only a help. The choice is checked again here.
		if (companies.some((company) => company.orgId === chosen)) {
			const saved = await callAuth(context, "/organization/set-active", { organizationId: chosen });
			if (saved.response.ok) {
				const next = goOn(await callAuth(context, "/oauth2/continue", { postLogin: true, oauth_query: search.slice(1) }));
				if (next) return next;
			}
			problem = "Something went wrong. Please connect the app again.";
		} else {
			problem = "Choose one of your companies.";
		}
	}
	const choices = companies
		.map(
			(company) =>
				`<label><input type="radio" name="company" value="${escapeHtml(company.orgId)}" required> ${escapeHtml(company.orgName)} (${company.role})</label>`,
		)
		.join("");
	return page(
		"Choose a company",
		`${errorBox(problem)}<p>The app will work in this company only.</p>
<form method="post" action="/choose-company${escapeHtml(search)}">${choices}<button>Continue</button></form>`,
		problem ? 400 : 200,
	);
}

async function consent(
	context: PageContext,
	search: string,
	email: string,
	company: Membership,
	posted: boolean,
	answer: string,
): Promise<Response> {
	const query = new URLSearchParams(search);
	// A member can't use the member list, so there is nothing for them to approve.
	const scopes = (query.get("scope") ?? "")
		.split(" ")
		.filter((scope) => Object.hasOwn(SCOPE_LABELS, scope) && (scope !== MEMBERS_READ || company.role === "admin"));

	let problem: string | undefined;
	if (posted && (answer === "allow" || answer === "deny")) {
		const next = goOn(
			await callAuth(context, "/oauth2/consent", {
				accept: answer === "allow",
				...(answer === "allow" && { scope: scopes.join(" ") }),
				oauth_query: search.slice(1),
			}),
		);
		if (next) return next;
		problem = "Something went wrong. Please connect the app again.";
	}

	const clientId = query.get("client_id") ?? "";
	const client = await context.auth.api
		.getOAuthClientPublic({ query: { client_id: clientId }, headers: context.request.headers })
		.catch(() => null);
	if (!client) return page("Stockroom Notes", errorBox("We don't know this app."), 400);

	// Any app can call itself "Claude". Where the answer goes is the part it can't fake.
	const target = URL.parse(query.get("redirect_uri") ?? "");
	const goesTo = target ? target.host || target.href : "unknown";
	const isLocal = target !== null && ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname);
	const identity = clientId.startsWith("https://") ? `This app's identity comes from ${new URL(clientId).host}.` : "This app registered itself, so its name is not checked.";

	const action = escapeHtml(search);
	return page(
		"Connect an app",
		`${errorBox(problem)}
<p>An app that calls itself <strong>${escapeHtml(client.client_name ?? "unnamed")}</strong> wants to:</p>
<ul>${scopes.map((scope) => `<li>${escapeHtml(SCOPE_LABELS[scope]!)}</li>`).join("")}</ul>
<p>Company: <strong>${escapeHtml(company.orgName)}</strong> (you are ${company.role === "admin" ? "an admin" : "a member"})</p>
<p>After you allow it, your browser goes to <strong>${escapeHtml(goesTo)}</strong>.</p>
<p class="small">${escapeHtml(identity)}${isLocal ? " It runs on this computer. Allow it only if you started it yourself just now." : ""}</p>
<form method="post" action="/consent${action}">
<button name="answer" value="allow">Allow</button><button name="answer" value="deny">Don't allow</button></form>
<form method="post" action="/sign-out${action}"><p class="small">Signed in as ${escapeHtml(email)}</p><button>Use another account</button></form>`,
		problem ? 400 : 200,
	);
}

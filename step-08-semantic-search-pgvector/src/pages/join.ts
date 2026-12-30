import { acceptInvitation } from "../auth/members.ts";
import { callAuth, type PageContext, passCookies, readForm, redirect } from "./form.ts";
import { errorBox, escapeHtml, page } from "./html.ts";

const FAILED = "This code does not work for your account. It may be for another email address, too old, or already used. Ask the admin for a new one.";

/**
 * Where an invited person joins a company. They sign in with the invited email and type the
 * one-time code that the admin gave them. The code is typed into the form and never put in the
 * page's address, so it doesn't stay in the browser's history or in a log.
 */
export async function join(context: PageContext): Promise<Response> {
	const { request, auth, db } = context;
	const { posted, field } = await readForm(request);
	const session = await auth.api.getSession({ headers: request.headers });

	if (!session) {
		const creating = new URL(request.url).searchParams.has("new");
		let problem: string | undefined;
		if (posted) {
			const name = field("name").replace(/[\p{Cc}\p{Cs}]/gu, " ").trim().slice(0, 80);
			const answer = await callAuth(context, creating ? "/sign-up/email" : "/sign-in/email", {
				...(creating && { name: name || "Unnamed" }),
				email: field("email").trim(),
				password: field("password"),
			});
			if (answer.response.ok) return redirect("/join", passCookies(answer.response));
			problem =
				answer.response.status === 429
					? "Too many tries. Wait a minute, then try again."
					: creating
						? "We could not make this account. Use an email address that has no account here yet, and a password of 12 to 128 characters."
						: "The email or the password is not right.";
		}
		return page(
			"Join a company",
			`${errorBox(problem)}<p>First ${creating ? "create an account" : "sign in"} with the email address that was invited.</p>
<form method="post" action="/join${creating ? "?new" : ""}">
${creating ? `<label>Your name <input name="name" autocomplete="name" maxlength="80" required></label>` : ""}
<label>Email <input name="email" type="email" autocomplete="email" required></label>
<label>Password${creating ? ", at least 12 characters" : ""} <input name="password" type="password" autocomplete="${creating ? "new-password" : "current-password"}"${creating ? ` minlength="12"` : ""} maxlength="128" required></label>
<button>${creating ? "Create account" : "Sign in"}</button></form>
<p>${creating ? `<a href="/join">I already have an account</a>` : `<a href="/join?new">Create an account</a>`}</p>`,
			problem ? 400 : 200,
		);
	}

	if (posted && field("answer") === "sign-out") {
		const { response } = await callAuth(context, "/sign-out", {});
		return redirect("/join", passCookies(response));
	}

	let problem: string | undefined;
	if (posted) {
		const joined = await acceptInvitation(auth, db, session.user, field("code"));
		if (joined) {
			return page(
				"You have joined",
				`<p>You are now ${joined.role === "admin" ? "an admin" : "a member"} of <strong>${escapeHtml(joined.company)}</strong>.</p>
<p>Connect the server again in Claude or ChatGPT, and choose this company.</p>`,
			);
		}
		problem = FAILED;
	}
	return page(
		"Join a company",
		`${errorBox(problem)}<form method="post" action="/join">
<label>The code that the admin gave you <input name="code" autocomplete="off" spellcheck="false" maxlength="100" required></label>
<button>Join</button></form>
<form method="post" action="/join"><p class="small">Signed in as ${escapeHtml(session.user.email)}</p><button name="answer" value="sign-out">Use another account</button></form>`,
		problem ? 400 : 200,
	);
}

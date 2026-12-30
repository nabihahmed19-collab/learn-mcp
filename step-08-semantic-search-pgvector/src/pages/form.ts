import type { Auth } from "../auth/auth.ts";

// What every page with a form needs.

export type PageContext = { request: Request; auth: Auth; db: D1Database; baseURL: string };

export async function readForm(request: Request) {
	const form = request.method === "POST" ? await request.formData() : null;
	const field = (name: string) => {
		const value = form?.get(name);
		return typeof value === "string" ? value : "";
	};
	return { posted: form !== null, field };
}

/** The cookies that Better Auth set, to pass on to the browser. */
export function passCookies(response: Response): Headers {
	const headers = new Headers();
	for (const cookie of response.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
	return headers;
}

export const redirect = (location: string, headers = new Headers()) => {
	headers.set("Location", location);
	headers.set("Cache-Control", "no-store");
	return new Response(null, { status: 303, headers });
};

/** Sends a form's answer to Better Auth, with the person's cookie and the signed request. */
export async function callAuth({ request, auth, baseURL }: PageContext, path: string, body: Record<string, unknown>) {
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

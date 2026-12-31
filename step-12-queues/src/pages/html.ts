/** Text from people and apps goes through this, so it can never become part of the page's code. */
export const escapeHtml = (text: string) =>
	text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

const STYLE = `
	:root { color-scheme: light dark; font: 16px/1.5 system-ui, sans-serif; }
	body { max-width: 26rem; margin: 3rem auto; padding: 0 1rem; }
	label { display: block; margin: .75rem 0; }
	input:not([type=radio]) { display: block; width: 100%; box-sizing: border-box; padding: .5rem; font: inherit; }
	button { padding: .6rem 1rem; font: inherit; margin: .5rem .5rem 0 0; }
	form + form, section { border-top: 1px solid #8886; margin-top: 1.5rem; padding-top: 1rem; }
	.error { border-left: 4px solid #c33; padding-left: .75rem; }
	.small { font-size: .9rem; opacity: .8; overflow-wrap: anywhere; }`;

/** A plain page: no scripts at all, and no other site may show it inside a frame. */
export function page(title: string, body: string, status = 200): Response {
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title>
<style>${STYLE}</style></head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`;
	return new Response(html, {
		status,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			// Browsers also apply form-action to the redirect after a form, which goes back to the app.
			"Content-Security-Policy":
				"default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'",
			"X-Content-Type-Options": "nosniff",
			// The page address holds the sign-in request, so it is not passed on to other sites.
			"Referrer-Policy": "same-origin",
		},
	});
}

export const errorBox = (message?: string) => (message ? `<p class="error" role="alert">${escapeHtml(message)}</p>` : "");

// A file link opened from the Partner Dashboard (a ticket's "[Attached: name (link)]"). The team's sign-in
// cookie is SameSite=Strict, so that cross-site click arrives without it. A page of ours that moves on by
// itself (meta refresh) is a same-site navigation, which carries the cookie; `go=1` marks that second try,
// so someone who really is signed out sees a sign-in note instead of a loop. Scripts (fetch / <img>) never
// get a page, only the JSON answer.
import { INTERNAL_HEADERS } from './internal-auth.server';

const page = (body, status = 200) => new Response(`<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>BRIX chat</title>${body}`, {
  status, headers: { ...INTERNAL_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
});

/** The page for a signed-out click on a file link, or null when this isn't a page navigation. */
export function fileLinkFallback(request, url) {
  const wantsPage = request.headers.get('sec-fetch-dest') === 'document' || (request.headers.get('accept') || '').includes('text/html');
  if (!wantsPage) return null;
  if (!url.searchParams.get('go')) {
    const next = `${url.pathname}?file=${encodeURIComponent(url.searchParams.get('file'))}&go=1`;
    return page(`<meta http-equiv="refresh" content="0;url=${next}"><p>Opening the file…</p>`);
  }
  return page('<p style="font:16px system-ui;padding:24px">Sign in to <a href="/internal/chat">BRIX chat</a> first, then open this link again.</p>', 401);
}

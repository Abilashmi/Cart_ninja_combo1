// Run with: node --import ./tests/packs/register.mjs --test tests/support-chat
// A file link opened from the Partner Dashboard (a cross-site click, so the SameSite=Strict sign-in cookie
// is not sent): the page tries once more from our own site, and shows a sign-in note when still signed out.
import test from 'node:test';
import assert from 'node:assert/strict';

const { fileLinkFallback } = await import('../../app/utils/internal-file-link.server.js');

const ID = 'a'.repeat(24);
const link = (headers) => {
  const url = new URL(`https://app.example/internal/chat/api?file=${ID}`);
  return { url, request: new Request(url, { headers }) };
};

test('a click on a file link retries once from our own page, then asks to sign in', async () => {
  const { url, request } = link({ 'sec-fetch-dest': 'document', accept: 'text/html' });
  const first = fileLinkFallback(request, url);
  assert.equal(first.status, 200);
  assert.match(await first.text(), new RegExp(`http-equiv="refresh" content="0;url=/internal/chat/api\\?file=${ID}&go=1"`));
  const url2 = new URL(`https://app.example/internal/chat/api?file=${ID}&go=1`);
  const second = fileLinkFallback(new Request(url2, { headers: { accept: 'text/html' } }), url2);
  assert.equal(second.status, 401);
  assert.match(await second.text(), /Sign in to <a href="\/internal\/chat">/);
});

test('a script request (fetch, <img>) never gets a page', () => {
  const { url, request } = link({ accept: '*/*' });
  assert.equal(fileLinkFallback(request, url), null);
});

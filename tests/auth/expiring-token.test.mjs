// Old non-expiring offline tokens are swapped on first load. Real Prisma session
// storage on a throwaway SQLite database; Shopify's token endpoint is faked.
//   node --test tests/auth/expiring-token.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { needsExpiringToken, withExpiringOfflineTokens } from '../../app/services/expiring-token.server.js';

const require = createRequire(import.meta.url);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brix-token-'));
const url = `file:${path.join(dir, 'session.sqlite')}`;
let prisma;
let PrismaSessionStorage;

before(() => {
  execFileSync('npx', ['prisma', 'migrate', 'deploy', '--schema=prisma/session/schema.prisma'], {
    env: { ...process.env, SESSION_DATABASE_URL: url },
    stdio: 'ignore',
  });
  const { PrismaClient } = require('@prisma/session-client');
  prisma = new PrismaClient({ datasources: { db: { url } } });
  ({ PrismaSessionStorage } = require('@shopify/shopify-app-session-storage-prisma'));
});

after(async () => {
  await prisma?.$disconnect();
  fs.rmSync(dir, { recursive: true, force: true });
});

const quiet = { info() {}, warn() {}, error() {} };
const pair = { access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600, refresh_token_expires_in: 7776000, scope: 'read_products' };
const reply = (body, status = 200) => async () => ({ ok: status < 400, status, json: async () => body });

async function oldSession(shop, extra = {}) {
  const id = `offline_${shop}`;
  await prisma.session.create({ data: { id, shop, state: '', accessToken: 'old-token', scope: 'read_products', ...extra } });
  return id;
}

function wrapped(fetchImpl, options = {}) {
  const calls = [];
  const storage = withExpiringOfflineTokens(new PrismaSessionStorage(prisma), {
    apiKey: 'key',
    apiSecret: 'secret',
    log: quiet,
    fetchImpl: async (...args) => { calls.push(args); return fetchImpl(...args); },
    ...options,
  });
  return { storage, calls };
}

test('an old token is exchanged once and the new pair is saved', async () => {
  const id = await oldSession('a.myshopify.com');
  const { storage, calls } = wrapped(reply(pair));
  const session = await storage.loadSession(id);
  assert.equal(session.accessToken, 'new-access');
  assert.equal(session.isActive(undefined, 5 * 60 * 1000), true);

  const [target, init] = calls[0];
  assert.equal(target, 'https://a.myshopify.com/admin/oauth/access_token');
  const body = new URLSearchParams(init.body);
  assert.equal(body.get('subject_token'), 'old-token');
  assert.equal(body.get('expiring'), '1');
  assert.equal(body.get('requested_token_type'), 'urn:shopify:params:oauth:token-type:offline-access-token');

  const row = await prisma.session.findUnique({ where: { id } });
  assert.equal(row.accessToken, 'new-access');
  assert.equal(row.refreshToken, 'new-refresh');
  assert.ok(row.expires > new Date());
  assert.ok(row.refreshTokenExpires > row.expires);

  assert.equal((await storage.loadSession(id)).accessToken, 'new-access');
  assert.equal(calls.length, 1);
});

test('loads at the same moment share one exchange', async () => {
  const id = await oldSession('b.myshopify.com');
  const { storage, calls } = wrapped(reply(pair));
  const sessions = await Promise.all([storage.loadSession(id), storage.loadSession(id), storage.loadSession(id)]);
  assert.deepEqual(sessions.map((s) => s.accessToken), ['new-access', 'new-access', 'new-access']);
  assert.equal(calls.length, 1);
});

test('a refused or failed exchange keeps the old session and waits before retrying', async () => {
  for (const [shop, fetchImpl, wait] of [
    ['c.myshopify.com', reply({ error: 'invalid_subject_token' }, 400), 5 * 60 * 1000],
    ['d.myshopify.com', async () => { throw new Error('network down'); }, 15 * 1000],
    ['e.myshopify.com', reply({ error: 'oops' }, 503), 15 * 1000],
  ]) {
    const id = await oldSession(shop);
    let time = 1_000_000;
    const { storage, calls } = wrapped(fetchImpl, { now: () => time });
    assert.equal((await storage.loadSession(id)).accessToken, 'old-token');
    time += wait - 1;
    assert.equal((await storage.loadSession(id)).accessToken, 'old-token');
    assert.equal(calls.length, 1);
    time += 1;
    await storage.loadSession(id);
    assert.equal(calls.length, 2);
    assert.equal((await prisma.session.findUnique({ where: { id } })).accessToken, 'old-token');
  }
});

test('a reply lost to a timeout is recovered with the old token', async () => {
  const id = await oldSession('i.myshopify.com');
  let time = 1_000_000;
  let first = true;
  const { storage, calls } = wrapped(async () => {
    if (first) { first = false; throw new DOMException('timed out', 'TimeoutError'); }
    return reply(pair)();
  }, { now: () => time });
  assert.equal((await storage.loadSession(id)).accessToken, 'old-token');
  time += 15 * 1000;
  assert.equal((await storage.loadSession(id)).accessToken, 'new-access');
  assert.equal(new URLSearchParams(calls[1][1].body).get('subject_token'), 'old-token');
});

test('a failed save is retried on the next load with the old token', async () => {
  const id = await oldSession('f.myshopify.com');
  const { storage, calls } = wrapped(reply(pair));
  const save = storage.storeSession.bind(storage);
  storage.storeSession = async () => { throw new Error('disk full'); };
  assert.equal((await storage.loadSession(id)).accessToken, 'new-access');
  storage.storeSession = save;
  await storage.loadSession(id);
  assert.equal(new URLSearchParams(calls[1][1].body).get('subject_token'), 'old-token');
  assert.equal((await prisma.session.findUnique({ where: { id } })).refreshToken, 'new-refresh');
});

test('expiring, online and missing sessions are left alone', async () => {
  const id = await oldSession('g.myshopify.com', { expires: new Date(Date.now() - 1000), refreshToken: 'r' });
  const { storage, calls } = wrapped(reply(pair));
  assert.equal((await storage.loadSession(id)).accessToken, 'old-token');
  assert.equal(await storage.loadSession('offline_none.myshopify.com'), undefined);
  assert.equal(calls.length, 0);
  assert.equal(needsExpiringToken({ shop: 'h.myshopify.com', accessToken: 't', isOnline: true }), false);
  assert.equal(needsExpiringToken({ shop: 'evil.example.com', accessToken: 't', isOnline: false }), false);
});

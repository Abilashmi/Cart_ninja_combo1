// Run with: node --import ./tests/packs/register.mjs --test tests/support-chat
// The support chat and the Brix Partner Dashboard (services/brix-dashboard.server.js):
// chats handed to the team become dashboard tickets, and the dashboard's
// signed webhook brings the team's replies back. Fake DB, fake AI, fake
// forward / fetch: nothing leaves the machine.
/* global process, globalThis */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';

const chat = await import('../../app/services/support-chat.server.js');
const dash = await import('../../app/services/brix-dashboard.server.js');
const { fakeDb } = await import('./fake-db.mjs');

const SHOP = 'demo.myshopify.com';
const NOW = new Date('2026-11-13T06:00:00Z'); // a Friday, in office hours
const SECRET = 'test-webhook-secret-0123456789';

// deps with a forward that records each call instead of posting to the dashboard.
function setup(llm = async () => 'AI answer') {
  const db = fakeDb();
  const sent = [];
  const deps = { db, llm, now: () => NOW, forward: async (conv, message) => { sent.push({ conv, message }); return true; } };
  return { db, sent, deps };
}

const sign = (raw, secret = SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
// The dashboard's shape: body { id, event, created_at, data }, id = the X-Brix-Delivery UUID.
const event = (event, data, id = crypto.randomUUID()) => JSON.stringify({ id, event, created_at: NOW.toISOString(), data });
const idOf = (raw) => JSON.parse(raw).id;
// A visible team reply: message { id, from, author: { name, email }, body, created_at }.
const replied = (conversationId, { body, name = 'Asha', from = 'team' }) => event('ticket.replied', {
  ticket: { conversation_id: conversationId },
  message: { id: crypto.randomUUID(), from, author: { name, email: `${name.toLowerCase()}@thebrix.test` }, body, created_at: NOW.toISOString() },
});
const statusChanged = (conversationId, from, to) => event('ticket.status_changed', { ticket: { conversation_id: conversationId }, from, to });

// Ticket sends run in the background (never hold the chat up): let them finish.
const settle = () => new Promise((r) => setTimeout(r, 5));

test('chats BRIX AI answers go to the dashboard: store details + chat first, then each new message', async () => {
  const { sent, deps } = setup();
  const context = { name: 'Demo Store', owner: 'Priya', email: 'p@demo.test', domain: 'https://demo.test', shopifyPlan: 'Basic', plan: 'starter', embed: 'on', page: '/app/cartdrawer', features: { cart: true, cod: false } };
  const first = await chat.merchantSend(SHOP, { body: 'How do I add a free gift?', context }, deps);
  assert.equal(first.aiWillAnswer, true);
  await settle();
  assert.equal(sent.length, 1, 'sent while the AI has it');
  assert.match(sent[0].message, /^Store details\nStore: Demo Store \(demo\.myshopify\.com\)\nOwner: Priya\nEmail: p@demo\.test\nWebsite: https:\/\/demo\.test\nShopify plan: Basic\nBRIX plan: starter\nApp embed: on\nPage open in BRIX: \/app\/cartdrawer\nFeatures on: cart\n\nMerchant: How do I add a free gift\?$/);
  assert.equal(sent[0].conv.context.owner, 'Priya', 'the ticket gets the store details');

  assert.equal((await chat.aiAnswer(SHOP, deps)).sender, 'ai');
  await settle();
  assert.equal(sent[1].message, 'BRIX AI: AI answer');

  await chat.merchantSend(SHOP, { body: 'And change its colour?' }, deps);
  await settle();
  assert.equal(sent[2].message, 'And change its colour?', 'a lone merchant message goes as it is');
  await chat.aiAnswer(SHOP, deps);
  await settle();
  assert.deepEqual(sent.map((x) => x.message).slice(1), ['BRIX AI: AI answer', 'And change its colour?', 'BRIX AI: AI answer']);
});

test('hand-offs (BRIX AI or "Talk to a person") add a note to the ticket, nothing is sent twice', async () => {
  const { sent, deps } = setup(async () => '[TEAM] The team will help with billing.');
  await chat.merchantSend(SHOP, { body: 'Why was I charged twice?' }, deps);
  await chat.aiAnswer(SHOP, deps); // [TEAM] = hand to the team
  await settle();
  const all = sent.map((x) => x.message).join('\n\n');
  assert.equal((all.match(/Why was I charged twice/g) || []).length, 1);
  assert.match(sent[sent.length - 1].message, /^Handed to the team: /);

  const n = sent.length;
  await chat.merchantSend(SHOP, { body: 'It was order #1042' }, deps);
  await settle();
  assert.equal(sent[n].message, 'It was order #1042');
  await chat.merchantAskTeam(SHOP, deps);
  await settle();
  assert.match(sent[n + 1].message, /^Handed to the team: /);
  assert.equal(sent.length, n + 2);
});

test('AI off: every merchant message goes to the dashboard', async () => {
  const { sent, deps } = setup();
  await chat.saveChatSettings({ aiEnabled: false }, deps);
  await chat.merchantSend(SHOP, { body: 'one' }, deps);
  await settle();
  await chat.merchantSend(SHOP, { body: 'two' }, deps);
  await settle();
  assert.match(sent[0].message, /^Store details\nStore: demo\.myshopify\.com\n\nMerchant: one$/);
  assert.equal(sent[1].message, 'two');
});

test('team replies are not sent back; a failed post is retried with the next message', async () => {
  const { db, sent, deps } = setup();
  let up = false;
  deps.forward = async (conv, message) => { if (!up) return false; sent.push({ conv, message }); return true; };
  await chat.merchantSend(SHOP, { body: 'First question' }, deps);
  await settle();
  assert.equal(sent.length, 0, 'dashboard down');
  const conv = await chat.findConversation(SHOP, deps);
  await chat.teamReply(conv.id, { body: 'Sorted it for you.', author: 'Asha' }, deps);
  up = true;
  await chat.teamUpdate(conv.id, { aiPaused: false }, deps);
  await chat.merchantSend(SHOP, { body: 'Second question' }, deps);
  await settle();
  assert.equal(sent.length, 1);
  assert.match(sent[0].message, /Merchant: First question\n\nMerchant: Second question$/, 'the failed one comes along');
  assert.doesNotMatch(sent[0].message, /Sorted it/);
  assert.equal(db.t.conv[0].dash_sent_id, db.t.msgs[db.t.msgs.length - 1].id);
});

test('two sends at once never post a message twice', async () => {
  const { sent, deps } = setup();
  await chat.saveChatSettings({ aiEnabled: false }, deps);
  await Promise.all([chat.merchantSend(SHOP, { body: 'a' }, deps), chat.merchantSend(SHOP, { body: 'b' }, deps)]);
  await settle();
  const all = sent.map((x) => x.message).join('\n');
  assert.equal((all.match(/\ba\b/g) || []).length, 1);
  assert.equal((all.match(/\bb\b/g) || []).length, 1);
});

test('no dashboard key: nothing is sent and the chat works', async () => {
  const db = fakeDb();
  const deps = { db, llm: async () => 'AI answer', now: () => NOW };
  delete process.env.BRIX_DASHBOARD_KEY;
  await chat.merchantSend(SHOP, { body: 'Hello' }, deps);
  assert.equal((await chat.aiAnswer(SHOP, deps)).sender, 'ai');
  await settle();
  assert.equal(db.t.conv[0].dash_sent_id, 0);
});

test('existing tables get the links, files and dash_sent_id columns once', async () => {
  const { db, deps } = setup();
  await chat.merchantSend(SHOP, { body: 'hi' }, deps);
  assert.deepEqual(db.t.alters, [
    'ALTER TABLE `support_chat_messages` ADD COLUMN links TEXT NULL, ADD COLUMN files TEXT NULL',
    'ALTER TABLE `support_chat_conversations` ADD COLUMN dash_sent_id BIGINT NOT NULL DEFAULT 0',
  ]);
});

test('forwardChat: posts the ticket with the key; off without a key; never throws', async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  try {
    delete process.env.BRIX_DASHBOARD_KEY;
    globalThis.fetch = async (url, init) => { calls.push({ url, init }); return new Response('{}', { status: 201 }); };
    assert.equal(await dash.forwardChat({ id: 7, shop: SHOP }, 'hi'), false);
    assert.equal(calls.length, 0);

    process.env.BRIX_DASHBOARD_KEY = 'bpd_test';
    process.env.BRIX_DASHBOARD_URL = 'https://dash.example.test/';
    const conv = { id: 7, shop: SHOP, context: { name: 'Demo Store', owner: 'Priya', email: 'p@demo.test' } };
    assert.equal(await dash.forwardChat(conv, 'hi there'), true);
    assert.equal(calls[0].url, 'https://dash.example.test/api/tickets');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer bpd_test');
    const body = JSON.parse(calls[0].init.body);
    assert.deepEqual(
      { ...body },
      { conversation_id: 'cartninja-chat-7', message: 'hi there', subject: 'Chat: Demo Store', name: 'Priya', email: 'p@demo.test', shop_domain: SHOP, app: 'Cart Ninja' },
    );
    assert.equal(await dash.forwardChat(conv, '   '), false, 'empty message: nothing sent');

    globalThis.fetch = async () => { throw new Error('network down'); };
    assert.equal(await dash.forwardChat(conv, 'hi'), false);
    globalThis.fetch = async () => new Response('nope', { status: 500 });
    assert.equal(await dash.forwardChat(conv, 'hi'), false);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.BRIX_DASHBOARD_KEY;
    delete process.env.BRIX_DASHBOARD_URL;
  }
});

test('chat ids: only this app\'s conversations', () => {
  assert.equal(dash.conversationRef(12), 'cartninja-chat-12');
  assert.equal(dash.chatIdFrom('cartninja-chat-12'), 12);
  for (const ref of ['tryon-chat-1', 'cartninja-chat-', 'cartninja-chat-1x', 'x-cartninja-chat-1', null]) {
    assert.equal(dash.chatIdFrom(ref), null, String(ref));
  }
});

test('webhook: a bad, missing or unsigned signature is refused', async () => {
  const { db, deps } = setup();
  await chat.merchantSend(SHOP, { body: 'hi' }, deps);
  const raw = replied('cartninja-chat-1', { body: 'Team here' });
  process.env.BRIX_DASHBOARD_WEBHOOK_SECRET = SECRET;
  try {
    for (const sig of [sign(raw, 'wrong-secret'), null, 'sha256=abc', sign(`${raw} `)]) {
      const res = await dash.handleDashboardWebhook(raw, sig, { deps });
      assert.equal(res.status, 401, String(sig));
    }
    delete process.env.BRIX_DASHBOARD_WEBHOOK_SECRET;
    assert.equal((await dash.handleDashboardWebhook(raw, sign(raw), { deps })).status, 401, 'no secret set = refuse everything');
    assert.equal(db.t.msgs.filter((m) => m.sender === 'team').length, 0);
  } finally {
    delete process.env.BRIX_DASHBOARD_WEBHOOK_SECRET;
  }
});

test('webhook: posts the team reply, closes and reopens, ignores other apps and repeats', async () => {
  const { db, deps } = setup();
  await chat.merchantSend(SHOP, { body: 'Help please' }, deps);
  await chat.merchantAskTeam(SHOP, deps);
  const conv = await chat.findConversation(SHOP, deps);
  const ref = dash.conversationRef(conv.id);
  // As the route calls it: X-Brix-Delivery = the body's id.
  const deliver = (raw, deliveryId = idOf(raw)) => dash.handleDashboardWebhook(raw, sign(raw), { deliveryId, deps });
  const teamMsgs = () => db.t.msgs.filter((m) => m.sender === 'team');
  process.env.BRIX_DASHBOARD_WEBHOOK_SECRET = SECRET;
  try {
    // A reply goes into the chat under the agent's name; the chat stops waiting.
    const reply = replied(ref, { body: 'Hi, Asha here. Checking now.' });
    assert.deepEqual(await deliver(reply), { status: 200, body: { ok: true } });
    assert.equal(teamMsgs().length, 1);
    assert.equal(teamMsgs()[0].author, 'Asha');
    assert.equal(teamMsgs()[0].body, 'Hi, Asha here. Checking now.');
    let now = await chat.getConversation(conv.id, deps);
    assert.equal(now.needsTeam, false);
    assert.equal(now.aiPaused, true);
    assert.equal(now.unreadMerchant >= 1, true, 'the merchant sees an unread reply');

    // The same delivery again (a retry) is not posted twice.
    assert.equal((await deliver(reply)).body.ignored, 'repeat');
    assert.equal(teamMsgs().length, 1);
    // A second reply (a new delivery) is posted.
    await deliver(replied(ref, { body: 'Done!' }));
    assert.equal(teamMsgs().length, 2);
    // Without a delivery id, nothing is mistaken for a repeat.
    const noId = (raw) => dash.handleDashboardWebhook(raw, sign(raw), { deps });
    await noId(JSON.stringify({ event: 'ticket.replied', data: JSON.parse(replied(ref, { body: 'No id one' })).data }));
    await noId(JSON.stringify({ event: 'ticket.replied', data: JSON.parse(replied(ref, { body: 'No id two' })).data }));
    assert.equal(teamMsgs().length, 4);

    // Safety net: a reply not from the team stays out of the chat.
    assert.equal((await deliver(replied(ref, { body: 'Help please', name: 'Priya', from: 'merchant' }))).body.ignored, 'not_a_team_reply');
    const noFrom = JSON.parse(replied(ref, { body: 'Who sent this?' }));
    delete noFrom.data.message.from;
    assert.equal((await deliver(JSON.stringify(noFrom))).body.ignored, 'not_a_team_reply');
    assert.equal(teamMsgs().length, 4);

    // Resolved = closed; out of resolved = open again; other status moves do nothing.
    await deliver(statusChanged(ref, 'open', 'resolved'));
    now = await chat.getConversation(conv.id, deps);
    assert.equal(now.status, 'closed');
    assert.equal(now.unreadTeam, 0);
    assert.equal((await deliver(statusChanged(ref, 'open', 'pending'))).body.ignored, 'event');
    await deliver(statusChanged(ref, 'resolved', 'open'));
    assert.equal((await chat.getConversation(conv.id, deps)).status, 'open');

    // Another app's chat, an unknown event, a chat that is gone: 200, nothing changes.
    const before = db.t.msgs.length;
    assert.equal((await deliver(replied('tryon-chat-1', { body: 'Not ours' }))).body.ignored, 'other_app');
    assert.equal((await deliver(event('ticket.message_received', { ticket: { conversation_id: ref }, message: { from: 'merchant', body: 'x' } }))).body.ignored, 'event');
    const gone = await deliver(replied('cartninja-chat-999', { body: 'Hello?' }));
    assert.deepEqual(gone, { status: 200, body: { ok: true, ignored: 'not_found' } });
    assert.equal(db.t.msgs.length, before);
    assert.equal((await dash.handleDashboardWebhook('{not json', sign('{not json'), { deps })).status, 400);
  } finally {
    delete process.env.BRIX_DASHBOARD_WEBHOOK_SECRET;
  }
});

test('/internal/chat says to answer in the dashboard', async () => {
  const { supportChatPanel } = await import('../../app/utils/support-chat-panel.js');
  assert.match(supportChatPanel('n0nce'), /<p class="dash-notice"[^>]*>Answer chats in the Brix Partner Dashboard → Tickets; replies here don't reach the ticket\.<\/p>/);
});

test('the webhook route needs no Shopify session', () => {
  const src = readFileSync('app/routes/api.brix-dashboard.jsx', 'utf8');
  assert.doesNotMatch(src, /authenticate|shopify\.server/);
  assert.match(src, /handleDashboardWebhook\(raw, request\.headers\.get\('x-brix-signature'\)/);
  assert.match(src, /deliveryId: request\.headers\.get\('x-brix-delivery'\)/);
});

test('webhook: a reply with buttons is saved and returned with the messages', async () => {
  const { db, deps } = setup();
  await chat.merchantSend(SHOP, { body: 'Can we talk?' }, deps);
  const conv = await chat.findConversation(SHOP, deps);
  const raw = JSON.parse(replied(dash.conversationRef(conv.id), { body: 'Book a slot here.' }));
  raw.data.message.buttons = [
    { label: '  Schedule a call  ', url: 'https://calendly.com/brix/30min' },
    { label: 'x'.repeat(60), url: 'http://thebrix.io/help' },
    { label: 'Bad', url: 'javascript:alert(1)' },
    { label: 'Also bad', url: 'JAVASCRIPT:alert(1)' },
    { label: 'Data', url: 'data:text/html,<b>x</b>' },
    { label: '', url: 'https://thebrix.io/empty-label' },
    { label: 'Third', url: 'https://thebrix.io/3' },
    { label: 'Fourth', url: 'https://thebrix.io/4' },
  ];
  const body = JSON.stringify(raw);
  process.env.BRIX_DASHBOARD_WEBHOOK_SECRET = SECRET;
  try {
    assert.deepEqual(await dash.handleDashboardWebhook(body, sign(body), { deliveryId: raw.id, deps }), { status: 200, body: { ok: true } });
  } finally {
    delete process.env.BRIX_DASHBOARD_WEBHOOK_SECRET;
  }
  const expected = [
    { label: 'Schedule a call', url: 'https://calendly.com/brix/30min' },
    { label: 'x'.repeat(40), url: 'http://thebrix.io/help' },
    { label: 'Third', url: 'https://thebrix.io/3' },
  ];
  const row = db.t.msgs.find((m) => m.sender === 'team');
  assert.deepEqual(JSON.parse(row.links), expected, 'at most 3, javascript:/data:/no label dropped, labels 40 chars');

  const view = await chat.getMerchantChat(SHOP, {}, deps);
  const team = view.messages.find((m) => m.sender === 'team');
  assert.deepEqual(team.links, expected);
  // The poll (messages after an id) returns them too.
  const polled = await chat.getMerchantChat(SHOP, { after: team.id - 1 }, deps);
  assert.deepEqual(polled.messages[0].links, expected);
  // The merchant's own message is unchanged: no links key.
  assert.equal('links' in view.messages[0], false);
});

test('webhook: a reply with only a javascript: button, or none, keeps the message as before', async () => {
  const { db, deps } = setup();
  await chat.merchantSend(SHOP, { body: 'Hi' }, deps);
  const conv = await chat.findConversation(SHOP, deps);
  const ref = dash.conversationRef(conv.id);
  process.env.BRIX_DASHBOARD_WEBHOOK_SECRET = SECRET;
  try {
    for (const buttons of [[{ label: 'Click', url: 'javascript:alert(document.cookie)' }], [], undefined, 'nope']) {
      const raw = JSON.parse(replied(ref, { body: 'Plain reply' }));
      if (buttons !== undefined) raw.data.message.buttons = buttons;
      const body = JSON.stringify(raw);
      assert.equal((await dash.handleDashboardWebhook(body, sign(body), { deliveryId: raw.id, deps })).status, 200);
    }
  } finally {
    delete process.env.BRIX_DASHBOARD_WEBHOOK_SECRET;
  }
  const rows = db.t.msgs.filter((m) => m.sender === 'team');
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => r.links === null), 'nothing stored');
  const view = await chat.getMerchantChat(SHOP, {}, deps);
  for (const m of view.messages.filter((x) => x.sender === 'team')) {
    assert.deepEqual(Object.keys(m).sort(), ['at', 'author', 'body', 'id', 'sender'], 'same shape as before');
  }
});

test('cleanLinks: http(s) only, 3 at most, labels trimmed to 40', async () => {
  const { cleanLinks } = await import('../../app/utils/support-chat.shared.js');
  assert.deepEqual(cleanLinks(null), []);
  assert.deepEqual(cleanLinks([{ label: 'A', url: ' https://a.test ' }, { label: 'B', url: 'ftp://b.test' }, { label: 'C', url: 'https://' }, { label: 'D', url: '//d.test' }, null, 'x']), [{ label: 'A', url: 'https://a.test' }]);
});

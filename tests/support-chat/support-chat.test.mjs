// Run with: node --import ./tests/packs/register.mjs --test tests/support-chat
// The BRIX support chat: settings, office hours, merchant messages, BRIX AI
// answering / handing to the team, and the team's replies, on a fake DB and
// a fake AI.
import test from 'node:test';
import assert from 'node:assert/strict';

const shared = await import('../../app/utils/support-chat.shared.js');
const chat = await import('../../app/services/support-chat.server.js');
const { sanitizeChatSettings, teamOnline, cleanMessage, DEFAULT_CHAT_SETTINGS } = shared;
const { fakeDb } = await import('./fake-db.mjs');

// 2026-11-13 is a Friday; 06:00 UTC = 11:30 in India (office hours), 16:00 UTC = 21:30 (away).
const IN_HOURS = new Date('2026-11-13T06:00:00Z');
const AWAY = new Date('2026-11-13T16:00:00Z');
const deps = (db, llm, now = IN_HOURS) => ({ db, llm, now: () => now });
const SHOP = 'demo.myshopify.com';

test('settings: defaults, cleaned values, office hours', () => {
  const s = sanitizeChatSettings({ launcherText: '  ', aiDailyLimit: 9999, officeHours: { timeZone: 'Mars/Base', days: [1, 1, 9], from: '25:00' }, quickReplies: ['a', '', 'b'] });
  assert.equal(s.launcherText, DEFAULT_CHAT_SETTINGS.launcherText);
  assert.equal(s.aiDailyLimit, 500);
  assert.deepEqual(s.officeHours, { enabled: true, timeZone: 'Asia/Kolkata', days: [1], from: '10:00', to: '19:00' });
  assert.deepEqual(s.quickReplies, ['a', 'b']);
  const d = sanitizeChatSettings({});
  assert.equal(teamOnline(d, IN_HOURS), true, 'Friday 11:30 IST');
  assert.equal(teamOnline(d, AWAY), false, 'Friday 21:30 IST');
  assert.equal(teamOnline(d, new Date('2026-11-15T06:00:00Z')), false, 'Sunday');
  assert.equal(teamOnline(sanitizeChatSettings({ officeHours: { enabled: false } }), AWAY), true, 'office hours off = always');
  assert.equal(cleanMessage('  hi \r\n\r\n\r\n there  '), 'hi\n\nthere');
});

test('merchant writes, BRIX AI answers from the guide with the store context', async () => {
  const db = fakeDb();
  const prompts = [];
  const llm = async (messages) => { prompts.push(messages); return 'Go to Online Store > Themes > Customize > App embeds and switch on "Custom Cart Drawer".'; };
  const sent = await chat.merchantSend(SHOP, { body: 'The drawer does not show', context: { plan: 'starter', embed: 'off', page: '/app', features: { cart: true, cod: false } } }, deps(db, llm));
  assert.equal(sent.aiWillAnswer, true);
  const answer = await chat.aiAnswer(SHOP, deps(db, llm));
  assert.equal(answer.sender, 'ai');
  assert.match(prompts[0][0].content, /App embeds/);
  assert.match(prompts[0][0].content, /App embed: off/);
  assert.match(prompts[0][0].content, /Features on: cart/);
  assert.deepEqual(prompts[0].slice(1), [{ role: 'user', content: 'The drawer does not show' }]);
  const view = await chat.getMerchantChat(SHOP, {}, deps(db, llm));
  assert.deepEqual(view.messages.map((m) => m.sender), ['merchant', 'ai']);
  assert.equal(view.conversation.unread, 1);
  assert.equal(await chat.aiAnswer(SHOP, deps(db, llm)), null, 'nothing new to answer');
});

test('[TEAM], a failed model or the daily limit hands the chat to the team', async () => {
  for (const [name, llm, extra, now, expect] of [
    ['[TEAM]', async () => '[TEAM] Our team will check your billing.', {}, IN_HOURS, DEFAULT_CHAT_SETTINGS.handoffMessage],
    ['no answer', async () => null, {}, AWAY, DEFAULT_CHAT_SETTINGS.awayMessage],
    ['daily limit', async () => 'answer', { aiDailyLimit: 0 }, IN_HOURS, DEFAULT_CHAT_SETTINGS.handoffMessage],
  ]) {
    const db = fakeDb();
    if (Object.keys(extra).length) await chat.saveChatSettings(extra, deps(db, llm, now));
    await chat.merchantSend(SHOP, { body: 'Refund my plan' }, deps(db, llm, now));
    const note = await chat.aiAnswer(SHOP, deps(db, llm, now));
    assert.equal(note.sender, 'system', name);
    assert.equal(note.body, expect, name);
    const conv = await chat.findConversation(SHOP, deps(db, llm, now));
    assert.equal(conv.needsTeam, true, name);
    assert.equal(conv.aiPaused, true, name);
    const inbox = await chat.listConversations({ filter: 'waiting' }, deps(db, llm, now));
    assert.equal(inbox.waiting, 1, name);
  }
});

test('"Talk to a person" stops the AI; a team reply takes over and clears the waiting', async () => {
  const db = fakeDb();
  let calls = 0;
  const llm = async () => { calls += 1; return 'AI text'; };
  await chat.merchantSend(SHOP, { body: 'Hello' }, deps(db, llm));
  const note = await chat.merchantAskTeam(SHOP, deps(db, llm, AWAY));
  assert.equal(note.body, DEFAULT_CHAT_SETTINGS.awayMessage);
  assert.equal(await chat.aiAnswer(SHOP, deps(db, llm)), null);
  assert.equal(calls, 0);
  const conv = await chat.findConversation(SHOP, deps(db, llm));
  const reply = await chat.teamReply(conv.id, { body: 'Hi, Priya here. Let me check.', author: 'Priya' }, deps(db, llm));
  assert.equal(reply.author, 'Priya');
  const after = await chat.getConversation(conv.id, deps(db, llm));
  assert.equal(after.needsTeam, false);
  assert.equal(after.unreadTeam, 0);
  assert.equal(after.unreadMerchant, 2, 'the away note + the reply');
  assert.equal((await chat.listConversations({ filter: 'waiting' }, deps(db, llm))).waiting, 0);
  // Handing back to the AI lets it answer the next message.
  await chat.teamUpdate(conv.id, { aiPaused: false }, deps(db, llm));
  await chat.merchantSend(SHOP, { body: 'One more question' }, deps(db, llm));
  assert.equal((await chat.aiAnswer(SHOP, deps(db, llm))).sender, 'ai');
  // Closing takes it off the open list; a new merchant message reopens it.
  await chat.teamUpdate(conv.id, { status: 'closed' }, deps(db, llm));
  assert.equal((await chat.listConversations({ filter: 'open' }, deps(db, llm))).conversations.length, 0);
  await chat.merchantSend(SHOP, { body: 'Back again' }, deps(db, llm));
  assert.equal((await chat.findConversation(SHOP, deps(db, llm))).status, 'open');
});

test('refused: an empty message, the chat switched off; AI off = no AI answer', async () => {
  const db = fakeDb();
  const llm = async () => 'x';
  await assert.rejects(chat.merchantSend(SHOP, { body: '   ' }, deps(db, llm)), { code: 'empty' });
  await chat.saveChatSettings({ aiEnabled: false }, deps(db, llm));
  const sent = await chat.merchantSend(SHOP, { body: 'hi' }, deps(db, llm));
  assert.equal(sent.aiWillAnswer, false);
  assert.equal(await chat.aiAnswer(SHOP, deps(db, llm)), null);
  await chat.saveChatSettings({ enabled: false }, deps(db, llm));
  await assert.rejects(chat.merchantSend(SHOP, { body: 'hi' }, deps(db, llm)), { code: 'off' });
  const view = await chat.getMerchantChat('other.myshopify.com', {}, deps(db, llm));
  assert.equal(view.settings.enabled, false);
  assert.equal(view.conversation, null);
});

// ---------- attached files ----------
const fs = await import('node:fs');
const os = await import('node:os');
const path = await import('node:path');
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(24)]);
const PDF = Buffer.from('%PDF-1.4 test');
const filesDeps = (db, llm, dir) => ({ ...deps(db, llm), filesDir: dir });
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bxsc-files-'));

test('files: the type comes from the first bytes, names are made safe', () => {
  const { sniffFileType, cleanFileName, cleanFileList, filesNote } = shared;
  assert.equal(sniffFileType(PNG), 'image/png');
  assert.equal(sniffFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(sniffFileType(Buffer.from('GIF89a....')), 'image/gif');
  assert.equal(sniffFileType(Buffer.from('RIFF....WEBPVP8 ')), 'image/webp');
  assert.equal(sniffFileType(PDF), 'application/pdf');
  for (const bad of ['<svg xmlns="http://www.w3.org/2000/svg">', '<html><script>', '<?php echo 1;', 'PK\x03\x04', '', 'RIFF....WAVEfmt ']) {
    assert.equal(sniffFileType(Buffer.from(bad, 'latin1')), null, bad);
  }
  assert.equal(cleanFileName('../../etc/pass wd<b>.php', 'png'), 'pass wdb.png');
  assert.equal(cleanFileName('C:\\Users\\me\\Screenshot 1.PNG', 'png'), 'Screenshot 1.png');
  assert.equal(cleanFileName('...', 'pdf'), 'file.pdf');
  assert.equal(cleanFileName('बिल.pdf', 'pdf'), 'बिल.pdf');
  assert.equal(cleanFileName(`${'a'.repeat(300)}.png`, 'png').length, 64);
  const ok = { id: 'a'.repeat(24), name: 'x.png', mime: 'image/png', size: 3 };
  assert.deepEqual(cleanFileList(JSON.stringify([ok, { ...ok, id: '../../x' }, { ...ok, mime: 'text/html' }])), [ok]);
  assert.deepEqual(cleanFileList('nope'), []);
  assert.equal(filesNote([ok]), '\n[Attached: x.png]');
  assert.equal(filesNote([ok], (f) => `https://t/${f.id}`), `\n[Attached: x.png (https://t/${'a'.repeat(24)})]`);
  assert.equal(filesNote([]), '');
});

test('files: a message of only a picture is saved, shown, read back and told to the AI', async () => {
  const db = fakeDb();
  const dir = tmpDir();
  const prompts = [];
  const llm = async (m) => { prompts.push(m); return '[TEAM] The team will look at your screenshot.'; };
  const d = filesDeps(db, llm, dir);
  const sent = await chat.merchantSend(SHOP, { body: '', files: [{ name: 'Screen shot.PNG', bytes: PNG }, { name: 'bill.pdf', bytes: PDF }] }, d);
  assert.equal(sent.message.body, '');
  assert.deepEqual(sent.message.files.map((f) => [f.name, f.mime]), [['Screen shot.png', 'image/png'], ['bill.pdf', 'application/pdf']]);
  const conv = await chat.findConversation(SHOP, d);
  assert.equal(conv.lastPreview, 'Sent a file');
  assert.equal(fs.readdirSync(path.join(dir, String(conv.id))).length, 2);
  const view = await chat.getMerchantChat(SHOP, {}, d);
  assert.deepEqual(view.messages[0].files, sent.message.files, 'the widget gets the file list');
  await chat.aiAnswer(SHOP, d);
  assert.equal(prompts[0].at(-1).content, '[Attached: Screen shot.png, bill.pdf]', 'the AI is told which files came');
  const got = await chat.readChatFile(SHOP, sent.message.files[0].id, d);
  assert.ok(got && got.bytes.equals(PNG) && got.file.mime === 'image/png', 'the store reads its own file');
  assert.equal(await chat.readChatFile('other.myshopify.com', sent.message.files[0].id, d), null, 'another store cannot');
  assert.ok(await chat.readChatFile(null, sent.message.files[1].id, d), 'the team can read any');
  assert.equal(await chat.readChatFile(SHOP, '../../etc/passwd', d), null);
  assert.equal(await chat.readChatFile(SHOP, 'b'.repeat(24), d), null);
  const { fileResponse } = await import('../../app/services/support-chat-files.server.js');
  const png = fileResponse(got.file, got.bytes);
  assert.equal(png.headers.get('content-type'), 'image/png');
  assert.match(png.headers.get('content-disposition'), /^inline/);
  assert.equal(png.headers.get('x-content-type-options'), 'nosniff');
  assert.match(png.headers.get('content-security-policy'), /sandbox/);
  assert.match(fileResponse(sent.message.files[1], PDF).headers.get('content-disposition'), /^attachment/);
});

test('files: bad files are refused and nothing is kept', async () => {
  const db = fakeDb();
  const dir = tmpDir();
  const d = filesDeps(db, async () => null, dir);
  const refused = async (files, body = 'hi') => chat.merchantSend(SHOP, { body, files }, d).then(() => null, (e) => e);
  assert.match((await refused([{ name: 'x.png', bytes: Buffer.from('<?php system($_GET[1]);') }])).message, /Only PNG/);
  assert.equal((await refused([{ name: 'x.svg', bytes: Buffer.from('<svg onload="alert(1)"/>') }])).code, 'file');
  assert.match((await refused(Array.from({ length: 4 }, () => ({ name: 'a.png', bytes: PNG })))).message, /up to 3/);
  assert.match((await refused([{ name: 'big.png', bytes: Buffer.concat([PNG, Buffer.alloc(shared.CHAT_FILE_BYTES)]) }])).message, /too large/);
  assert.equal((await refused([], '  ')).code, 'empty', 'nothing to send is still refused');
  assert.equal(db.t.msgs.length, 0);
  assert.deepEqual(fs.readdirSync(dir), [], 'refused uploads leave nothing on disk');
  // The message can't be saved: the files already written are removed again.
  const broken = { ...db, async execute(sql, p) { if (sql.startsWith('INSERT INTO support_chat_messages')) throw new Error('db down'); return db.execute(sql, p); } };
  await assert.rejects(chat.merchantSend(SHOP, { body: '', files: [{ name: 'a.png', bytes: PNG }] }, { ...d, db: broken }), /db down/);
  const left = fs.readdirSync(dir).flatMap((c) => fs.readdirSync(path.join(dir, c)));
  assert.deepEqual(left, []);
});

test('files: the dashboard ticket names them with the team\'s address', async () => {
  const { ticketText } = await import('../../app/services/brix-dashboard.server.js');
  process.env.SHOPIFY_APP_URL = 'https://app.example/';
  const id = 'c'.repeat(24);
  const m = { sender: 'merchant', body: '', files: [{ id, name: 'shot.png', mime: 'image/png', size: 5 }] };
  assert.equal(ticketText([m]), `[Attached: shot.png (https://app.example/internal/chat/api?file=${id})]`);
  assert.match(ticketText([{ ...m, body: 'See this' }, { sender: 'ai', body: 'Looking' }]), /Merchant: See this\n\[Attached: shot\.png \(https:\/\/app\.example\/internal\/chat\/api\?file=/);
  delete process.env.SHOPIFY_APP_URL;
});

test('files: shop/redact removes the store\'s files from disk, and only that store\'s', async () => {
  const db = fakeDb();
  const dir = tmpDir();
  const d = filesDeps(db, async () => null, dir);
  await chat.merchantSend(SHOP, { body: '', files: [{ name: 'a.png', bytes: PNG }] }, d);
  await chat.merchantSend('other.myshopify.com', { body: '', files: [{ name: 'b.png', bytes: PNG }] }, d);
  assert.equal(fs.readdirSync(dir).length, 2);
  assert.equal(await chat.eraseChatFiles(SHOP, d), true);
  assert.equal(fs.readdirSync(dir).length, 1, 'only the other store\'s folder is left');
  assert.equal(await chat.eraseChatFiles('nobody.myshopify.com', d), true, 'a store with no chat is fine');
  assert.equal(await chat.eraseChatFiles(SHOP, { ...d, db: { execute: async () => { throw new Error('db down'); } } }), false, 'a failure is reported, never thrown');
});

test('files: a team reply can carry files and the store can open them', async () => {
  const db = fakeDb();
  const dir = tmpDir();
  const d = filesDeps(db, async () => null, dir);
  await chat.merchantSend(SHOP, { body: 'help' }, d);
  const conv = await chat.findConversation(SHOP, d);
  const reply = await chat.teamReply(conv.id, { body: '', author: 'Priya', files: [{ name: 'fix steps.PDF', bytes: PDF }] }, d);
  assert.equal(reply.sender, 'team');
  assert.deepEqual(reply.files.map((f) => [f.name, f.mime]), [['fix steps.pdf', 'application/pdf']]);
  const view = await chat.getMerchantChat(SHOP, {}, d);
  assert.deepEqual(view.messages.at(-1).files, reply.files, 'the widget gets the team file list');
  assert.equal(view.conversation.unread, 1, 'the store sees it as new');
  const got = await chat.readChatFile(SHOP, reply.files[0].id, d);
  assert.ok(got && got.bytes.equals(PDF), 'the store can open the team file');
  assert.equal(await chat.readChatFile('other.myshopify.com', reply.files[0].id, d), null, 'another store cannot');
  await assert.rejects(chat.teamReply(conv.id, { body: ' ', files: [] }, d), /Write a reply/);
  await assert.rejects(chat.teamReply(conv.id, { body: 'x', files: [{ name: 'a.svg', bytes: Buffer.from('<svg/>') }] }, d), /Only PNG/);
  assert.equal(db.t.msgs.filter((m) => m.sender === 'team').length, 1, 'refused files leave no message');
});

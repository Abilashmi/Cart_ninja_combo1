// Progress bar milestone positions, fill and money tags
// (app/utils/progress-layout.shared.js) and the storefront drawer's copy.
//
//   node --test tests/cart-drawer/progress-layout.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { milestonePositions, progressFill, fillMoneyTag, spreadLabels, labelScale, milestoneIconLink, PERCENT_GLYPH_PATHS } from '../../app/utils/progress-layout.shared.js';

test('the storefront drawer carries the shared block verbatim', () => {
  const read = (...p) => fs.readFileSync(path.join(process.cwd(), ...p), 'utf8').replace(/\r\n/g, '\n');
  const block = (s) => s.slice(s.indexOf('/* progress-layout:begin */'), s.indexOf('/* progress-layout:end */'))
    .split('\n').map((l) => l.trim()).join('\n');
  const src = block(read('app', 'utils', 'progress-layout.shared.js'));
  assert.ok(src.length > 500);
  assert.equal(block(read('extensions', 'cart-drawer', 'assets', 'cart_drawer_inline.js')), src, 'copy app/utils/progress-layout.shared.js begin..end into cart_drawer_inline.js');
});

// extrokids: ₹799 / ₹1000 / ₹1300 / ₹5000 / ₹12000 (they piled up at 7-11%).
const EXTRO = [799, 1000, 1300, 5000, 12000];

test('close milestones are held apart, in order, inside the track', () => {
  const pos = milestonePositions(EXTRO, 3, 97, 20);
  assert.equal(pos.length, 5);
  for (let i = 1; i < pos.length; i++) assert.ok(pos[i] - pos[i - 1] >= 20 - 1e-9, `gap ${i}: ${pos[i] - pos[i - 1]}`);
  assert.ok(pos[0] >= 3 && pos[4] <= 97);
  assert.equal(pos[4], 97);
});

test('well spread milestones stay where their amounts put them', () => {
  assert.deepEqual(milestonePositions([2500, 5000, 10000], 0, 100, 20), [25, 50, 100]);
  assert.deepEqual(milestonePositions([500], 3, 97, 20), [97]);
  assert.deepEqual(milestonePositions([], 3, 97, 20), []);
});

test('too many milestones for the gap: spread evenly, never past the ends', () => {
  const pos = milestonePositions([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3, 97, 20);
  assert.ok(pos.every((p) => p >= 3 - 1e-9 && p <= 97 + 1e-9), JSON.stringify(pos));
  for (let i = 1; i < pos.length; i++) assert.ok(pos[i] > pos[i - 1]);
});

test('the fill meets each milestone exactly at its amount', () => {
  const pos = milestonePositions(EXTRO, 3, 97, 20);
  EXTRO.slice(0, -1).forEach((t, i) => assert.ok(Math.abs(progressFill(t, EXTRO, pos) - pos[i]) < 1e-9, `at ${t}`));
  assert.equal(progressFill(12000, EXTRO, pos), 100);
  assert.equal(progressFill(20000, EXTRO, pos), 100);
  assert.equal(progressFill(0, EXTRO, pos), 0);
  const mid = progressFill(2476, EXTRO, pos); // the screenshot's cart: between ₹1300 and ₹5000
  assert.ok(mid > pos[2] && mid < pos[3], String(mid));
});

test('a sign typed before {amount} is not doubled', () => {
  assert.equal(fillMoneyTag('Add ₹{amount} more to boost your prepaid savings to 17%', '{amount}', '₹2,524.00'), 'Add ₹2,524.00 more to boost your prepaid savings to 17%');
  assert.equal(fillMoneyTag('Add ₹ {amount} more', '{amount}', '₹2,524.00'), 'Add ₹2,524.00 more');
  assert.equal(fillMoneyTag("You're {amount} away", '{amount}', '₹50.00'), "You're ₹50.00 away");
  assert.equal(fillMoneyTag('Spend Rs.{amount}', '{amount}', 'Rs.50'), 'Spend Rs.50');
  assert.equal(fillMoneyTag('Add $ {amount} or {amount}', '{amount}', '$5.00'), 'Add $5.00 or $5.00');
  assert.equal(fillMoneyTag('Add {amount} items', '{amount}', '3'), 'Add 3 items', 'item counts have no sign');
  assert.equal(fillMoneyTag('Only ₹{amount}', '{amount}', '3'), 'Only ₹3', 'a bare number keeps the typed sign');
});

// Cart Editor → Progress Bar → Milestone layout.
const near = (a, b) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 1e-9);

test('no options = the positions every store had before', () => {
  assert.deepEqual(milestonePositions(EXTRO, 3, 97, 20, {}), milestonePositions(EXTRO, 3, 97, 20));
  assert.deepEqual(milestonePositions(EXTRO, 3, 97, 20, { even: false, fromFirst: false }), milestonePositions(EXTRO, 3, 97, 20));
});

test('equal spacing: same room between milestones, the last at the end', () => {
  assert.ok(near(milestonePositions([799, 1000, 12000], 0, 100, 20, { even: true }), [100 / 3, 200 / 3, 100]));
  assert.ok(near(milestonePositions([500], 3, 97, 20, { even: true }), [97]));
  assert.ok(near(milestonePositions([1, 2, 3, 4], 3, 97, 20, { even: true, fromFirst: true }), [3, 3 + 94 / 3, 3 + 188 / 3, 97]));
});

test('first milestone at the start: the bar measures from its amount', () => {
  const pos = milestonePositions([1000, 3000, 5000], 0, 100, 20, { fromFirst: true });
  assert.ok(near(pos, [0, 50, 100]), JSON.stringify(pos));
  // close ones are still held apart, inside the track
  const close = milestonePositions(EXTRO, 3, 97, 20, { fromFirst: true });
  assert.equal(close[0], 3);
  assert.equal(close[4], 97);
  for (let i = 1; i < close.length; i++) assert.ok(close[i] - close[i - 1] >= 20 - 1e-9, `gap ${i}`);
  // the fill reaches each milestone at its amount and is empty before the first
  EXTRO.slice(0, -1).forEach((t, i) => assert.ok(Math.abs(progressFill(t, EXTRO, close) - close[i]) < 1e-9, `at ${t}`));
  assert.ok(progressFill(400, EXTRO, close) <= 3);
});

test('first at the start needs two milestones; equal amounts are spread', () => {
  assert.deepEqual(milestonePositions([500], 3, 97, 20, { fromFirst: true }), [97]);
  assert.ok(near(milestonePositions([500, 500, 500], 0, 100, 20, { fromFirst: true }), [0, 50, 100]));
});

test('one-line texts are moved apart and kept inside the box', () => {
  // three 80px texts centred at 100 / 130 / 160 in a 0..320 box
  const items = [{ left: 60, width: 80 }, { left: 90, width: 80 }, { left: 120, width: 80 }];
  const placed = spreadLabels(items, 0, 320, 6).map((d, i) => items[i].left + d);
  assert.deepEqual(placed, [60, 146, 232], 'the first stays under its icon, the others 6px after');
  // a narrower box (0..300): the row is pushed back so the last fits
  assert.deepEqual(spreadLabels(items, 0, 300, 6).map((d, i) => items[i].left + d), [48, 134, 220]);
  // too close to the right edge: pushed back left, still apart
  const edge = spreadLabels([{ left: 200, width: 60 }, { left: 260, width: 60 }], 0, 300, 6);
  assert.deepEqual(edge.map((d, i) => [{ left: 200 }, { left: 260 }][i].left + d), [174, 240]);
  // already apart: nothing moves
  assert.deepEqual(spreadLabels([{ left: 10, width: 50 }, { left: 100, width: 50 }], 0, 300, 6), [0, 0]);
  // past the left edge
  assert.deepEqual(spreadLabels([{ left: -20, width: 50 }], 0, 300, 6), [20]);
});

test('one-line texts too long for a phone get smaller, never under the minimum', () => {
  const four = [107, 89, 90, 81].map((width) => ({ width }));
  assert.equal(labelScale(four, 0, 500, 6, 0.75), 1, 'room enough: unchanged');
  const k = labelScale(four, 12, 378, 6, 0.75);
  assert.ok(k < 1 && k >= 0.75 && 367 * k + 18 <= 366 + 1e-9, String(k));
  assert.equal(labelScale(four, 0, 100, 6, 0.75), 0.75, 'never under the minimum');
  assert.equal(labelScale([], 0, 100, 6, 0.75), 1);
});

test('milestone icon picture: https links only, safe in src=""', () => {
  assert.equal(milestoneIconLink(' https://cdn.shopify.com/s/files/1/icon.png?v=2 '), 'https://cdn.shopify.com/s/files/1/icon.png?v=2');
  for (const bad of ['http://x.com/a.png', 'javascript:alert(1)', 'https://x.com/a b.png', 'https://x.com/a".png', "https://x.com/a'.png", 'https://x.com/a<b', 'https://x.com/(a)', 'https://x.com/a\\b', 'data:image/png;base64,AAA', '', null, 5, `https://x.com/${'a'.repeat(1000)}`]) {
    assert.equal(milestoneIconLink(bad), '', String(bad).slice(0, 40));
  }
});

test('the % icon is drawn the same in the editor and on the store', () => {
  assert.match(PERCENT_GLYPH_PATHS, /^<path /);
  const drawer = fs.readFileSync(path.join(process.cwd(), 'extensions', 'cart-drawer', 'assets', 'cart_drawer_inline.js'), 'utf8');
  assert.match(drawer, /percent: '<svg viewBox="0 0 20 20"[^']*' \+ CC_PERCENT_GLYPH \+ '<\/svg>'/);
});

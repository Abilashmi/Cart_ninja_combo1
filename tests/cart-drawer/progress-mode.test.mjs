// Progress Bar → Progress mode: switching between amount and item count gives the
// milestones values that fit the new mode (₹799 used to become "799 items").
import test from 'node:test';
import assert from 'node:assert/strict';
import { milestonesForMode, milestoneValues, startingMilestone } from '../../app/utils/progress-mode.shared.js';

const tiers = [
  { id: 'a', minimumSpend: 1500, description: '5% off' },
  { id: 'b', minimumSpend: 799, description: 'Free shipping' },
  { id: 'c', minimumSpend: 2500, description: 'Free gift' },
];

test('amount → count: 1, 2, 3 items by place on the bar, tier order and fields kept', () => {
  const out = milestonesForMode(tiers, 'count');
  assert.deepEqual(out.map((t) => [t.id, t.minimumSpend]), [['a', 2], ['b', 1], ['c', 3]]);
  assert.equal(out[0].description, '5% off');
  assert.equal(tiers[0].minimumSpend, 1500, 'the input is not changed');
});

test('count → amount without earlier values: 500, 1000, 1500 (the "Add tier" steps)', () => {
  const counts = [{ id: 'x', minimumSpend: 3 }, { id: 'y', minimumSpend: 1 }];
  assert.deepEqual(milestonesForMode(counts, 'amount').map((t) => t.minimumSpend), [1000, 500]);
  assert.equal(startingMilestone('amount', 2), 1500);
  assert.equal(startingMilestone('count', 2), 3);
});

test('switching back puts the earlier values back', () => {
  const amounts = milestoneValues(tiers);
  const counted = milestonesForMode(tiers, 'count');
  const edited = counted.map((t) => (t.id === 'c' ? { ...t, minimumSpend: 5 } : t));
  const back = milestonesForMode(edited, 'amount', amounts);
  assert.deepEqual(back.map((t) => t.minimumSpend), [1500, 799, 2500]);
  const again = milestonesForMode(back, 'count', milestoneValues(edited));
  assert.deepEqual(again.map((t) => t.minimumSpend), [2, 1, 5]);
});

test('a tier added after the switch (no earlier value) gets a starting value; empty and odd input', () => {
  const amounts = milestoneValues(tiers.slice(0, 2));
  const withNew = [...milestonesForMode(tiers.slice(0, 2), 'count'), { id: 'n', minimumSpend: 3 }];
  assert.deepEqual(milestonesForMode(withNew, 'amount', amounts).map((t) => t.minimumSpend), [1500, 799, 1500]);
  assert.deepEqual(milestonesForMode([], 'count'), []);
  assert.deepEqual(milestonesForMode(null, 'count'), []);
  assert.deepEqual(milestonesForMode([{ id: 'z', minimumSpend: 0 }], 'count').map((t) => t.minimumSpend), [1]);
});

test('saving syncs every copy of a milestone to the edited value (the storefront read a stale minValue)', async () => {
  const { withSyncedMilestones } = await import('../../app/utils/progress-mode.shared.js');
  const pb = { mode: 'amount', tiers: [{ id: 1, minValue: 799, minimumSpend: 999, minQuantity: 0 }, { id: 2, minimumSpend: '1500' }] };
  const out = withSyncedMilestones(pb);
  assert.deepEqual(out.tiers.map((t) => [t.minimumSpend, t.minValue, t.minQuantity]), [[999, 999, 0], [1500, 1500, undefined]]);
  assert.equal(pb.tiers[0].minValue, 799, 'the editor state is not changed');
  const counted = withSyncedMilestones({ mode: 'count', tiers: [{ id: 1, minValue: 799, minimumSpend: 2, minQuantity: 5 }] });
  assert.deepEqual(counted.tiers.map((t) => [t.minimumSpend, t.minValue, t.minQuantity]), [[2, 2, 2]]);
  assert.equal(withSyncedMilestones(null), null);
  assert.deepEqual(withSyncedMilestones({ mode: 'amount' }), { mode: 'amount' });
});

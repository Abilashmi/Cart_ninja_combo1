// Progress Bar milestones are an amount spent in one mode ('amount') and a
// number of items in the other ('count'). Switching mode must not read ₹799 as
// 799 items (or 3 items as ₹3): each milestone gets the value it last had in
// the new mode (`remembered`, { [tierId]: value }), else a starting value by
// its place on the bar: 1, 2, 3… items, or 500, 1000, 1500… spent (the same
// steps "Add tier" uses).

export function startingMilestone(mode, place) {
  return mode === 'count' ? place + 1 : (place + 1) * 500;
}

export function milestonesForMode(tiers, nextMode, remembered = {}) {
  const list = Array.isArray(tiers) ? tiers : [];
  const order = list
    .map((t, i) => ({ i, v: Number(t?.minimumSpend) || 0 }))
    .sort((a, b) => a.v - b.v || a.i - b.i);
  const place = [];
  order.forEach((o, r) => { place[o.i] = r; });
  return list.map((t, i) => {
    const kept = Number(remembered?.[t?.id]);
    return { ...t, minimumSpend: kept > 0 ? kept : startingMilestone(nextMode, place[i]) };
  });
}

// The milestones' values by tier id, to put back if the merchant switches back.
export function milestoneValues(tiers) {
  const out = {};
  (Array.isArray(tiers) ? tiers : []).forEach((t) => { if (t && t.id != null) out[t.id] = Number(t.minimumSpend) || 0; });
  return out;
}

// Before saving: every copy of a milestone's value equals the one the editor
// edits (minimumSpend). minValue is what older storefront scripts read first
// and minQuantity what the free gift discount reads in count mode; both used
// to keep the value from when the editor loaded.
export function withSyncedMilestones(pb) {
  if (!pb || !Array.isArray(pb.tiers)) return pb;
  const count = pb.mode === 'count';
  return {
    ...pb,
    tiers: pb.tiers.map((t) => {
      if (!t || t.minimumSpend == null) return t;
      const value = Number(t.minimumSpend) || 0;
      return { ...t, minimumSpend: value, minValue: value, ...(count ? { minQuantity: value } : {}) };
    }),
  };
}

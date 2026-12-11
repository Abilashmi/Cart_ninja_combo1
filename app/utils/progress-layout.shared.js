// Progress bar layout and message text, shared by the admin preview
// (CartPreview.jsx) and the storefront drawer (cart_drawer_inline.js holds a
// verbatim copy of the begin..end block, checked by
// tests/cart-drawer/progress-layout.test.mjs).
//
// Milestones used to sit at target / highest target along the bar, so close
// targets far below the last one (extrokids: ₹799, ₹1000, ₹1300 on a ₹12000
// bar) landed within a few pixels and their icons, REACHED badges and labels
// drew over each other. They keep their order but are held at least a gap
// apart, and the fill follows the same positions (piecewise), so it still
// meets each milestone exactly when its amount is reached.

/* progress-layout:begin */
// Where each milestone sits (percent of the track), targets ascending.
// lo..hi = the track's usable span; gap = the least space between two.
// opts (Cart Editor → Progress Bar, optional): even = spread evenly instead
// of by amount; fromFirst = the first milestone sits at the start of the bar
// (lo) and the bar measures from its amount (needs 2 or more milestones).
function ccMilestonePositions(targets, lo, hi, gap, opts) {
  var n = targets.length;
  if (!n) return [];
  var fromFirst = !!(opts && opts.fromFirst) && n > 1;
  var room = n > 1 ? (hi - lo) / (n - 1) : 0;
  var out = [];
  var i;
  var base = fromFirst ? targets[0] : 0;
  var span = targets[n - 1] - base;
  if ((opts && opts.even) || (fromFirst && !(span > 0))) {
    for (i = 0; i < n; i++) out.push(fromFirst ? lo + i * room : lo + ((i + 1) * (hi - lo)) / n);
    return out;
  }
  var max = targets[n - 1] > 0 ? targets[n - 1] : 1;
  var g = Math.min(gap, room);
  for (i = 0; i < n; i++) {
    var p = fromFirst ? lo + ((targets[i] - base) / span) * (hi - lo) : (targets[i] / max) * 100;
    p = Math.min(hi, Math.max(lo, p));
    if (i > 0 && p < out[i - 1] + g) p = out[i - 1] + g;
    out.push(p);
  }
  if (out[n - 1] > hi) {
    out[n - 1] = hi;
    for (i = n - 2; i >= 0; i--) if (out[i] > out[i + 1] - g) out[i] = out[i + 1] - g;
  }
  return out;
}

// How full the bar is for `value`: 0 at 0, each milestone's position at its
// target, 100 at (or past) the last target.
function ccProgressFill(value, targets, positions) {
  var n = targets.length;
  if (!n || !(value > 0)) return 0;
  if (value >= targets[n - 1]) return 100;
  var prevT = 0;
  var prevP = 0;
  for (var i = 0; i < n; i++) {
    if (value < targets[i]) {
      var span = targets[i] - prevT;
      return span > 0 ? prevP + ((value - prevT) / span) * (positions[i] - prevP) : positions[i];
    }
    prevT = targets[i];
    prevP = positions[i];
  }
  return 100;
}

// One-line milestone texts: how far (px) to move each so none leaves
// left..right and neighbours stay `gap` px apart, each as close to its own
// place under its icon as that allows. items = [{ left, width }] in order.
// When they can't all fit, the last ones keep inside and the first overlap.
function ccSpreadLabels(items, left, right, gap) {
  var n = items.length;
  var pos = [];
  var i;
  for (i = 0; i < n; i++) {
    var x = Math.max(items[i].left, left);
    if (i > 0) x = Math.max(x, pos[i - 1] + items[i - 1].width + gap);
    pos.push(x);
  }
  for (i = n - 1; i >= 0; i--) {
    var lim = i === n - 1 ? right - items[i].width : pos[i + 1] - gap - items[i].width;
    if (pos[i] > lim) pos[i] = Math.max(lim, left);
  }
  var out = [];
  for (i = 0; i < n; i++) out.push(pos[i] - items[i].left);
  return out;
}

// One-line milestone texts wider together than left..right (long texts on a
// phone): the factor, down to `min`, to multiply their text size by so they
// fit side by side `gap` px apart. 1 = they already fit.
function ccLabelScale(items, left, right, gap, min) {
  var total = 0;
  for (var i = 0; i < items.length; i++) total += items[i].width;
  var room = right - left - gap * Math.max(0, items.length - 1);
  return total > room && total > 0 ? Math.max(min, room / total) : 1;
}

// A milestone's own icon picture (Cart Editor → milestone icon → picture
// link): an https link, else ''. No quotes, brackets, spaces or backslashes,
// so it is safe inside src="".
function ccMilestoneIconLink(v) {
  var s = typeof v === 'string' ? v.trim() : '';
  return s.length <= 1000 && /^https:\/\/[^\s"'<>()\\]+$/.test(s) ? s : '';
}

// The "%" milestone icon (viewBox 0 0 20 20): two rings and a slash.
var CC_PERCENT_GLYPH = '<path fill-rule="evenodd" d="M6 3a3 3 0 1 1 0 6a3 3 0 1 1 0-6Zm0 1.7a1.3 1.3 0 1 0 0 2.6a1.3 1.3 0 1 0 0-2.6ZM14 11a3 3 0 1 1 0 6a3 3 0 1 1 0-6Zm0 1.7a1.3 1.3 0 1 0 0 2.6a1.3 1.3 0 1 0 0-2.6Z"/><path d="M16.07 3.93a.8.8 0 0 1 0 1.13l-11 11a.8.8 0 0 1-1.13-1.13l11-11a.8.8 0 0 1 1.13 0Z"/>';

// Puts a formatted amount ("₹2,524.00") in place of `tag` ("{amount}"). A
// currency sign the merchant typed right before the tag ("Add ₹{amount}")
// is dropped when the amount already starts with it (it showed "₹₹2,524.00").
function ccFillMoneyTag(text, tag, value) {
  var str = String(value);
  var sign = (str.match(/^[^\d\s,-]+/) || [''])[0]; // "Rs." keeps its dot
  var out = String(text);
  if (sign) out = out.split(sign + ' ' + tag).join(tag).split(sign + tag).join(tag);
  return out.split(tag).join(str);
}
/* progress-layout:end */

export const milestonePositions = ccMilestonePositions;
export const progressFill = ccProgressFill;
export const fillMoneyTag = ccFillMoneyTag;
export const spreadLabels = ccSpreadLabels;
export const labelScale = ccLabelScale;
export const milestoneIconLink = ccMilestoneIconLink;
export const PERCENT_GLYPH_PATHS = CC_PERCENT_GLYPH;
export const MILESTONE_ICON_LINK_MAX = 1000;

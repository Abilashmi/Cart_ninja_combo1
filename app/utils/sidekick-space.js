// Shopify's admin draws its "Work with Sidekick" bar over the bottom centre of the app's frame
// (about the bottom 64px), above anything inside the app. Floating cards (setup tour cards,
// guided setup tooltips) keep their bottom edge above this strip: app/global.css
// --brix-sidekick-space (80px, the same space the floating BrixBar keeps), else 80.
export const SIDEKICK_SPACE_FALLBACK = 80;

export function sidekickSpace() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return SIDEKICK_SPACE_FALLBACK;
  const raw = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--brix-sidekick-space'));
  return Number.isFinite(raw) && raw >= 0 ? raw : SIDEKICK_SPACE_FALLBACK;
}

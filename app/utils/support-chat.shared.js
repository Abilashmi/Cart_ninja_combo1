/**
 * BRIX support chat: the "Need help setting up?" chat in the BRIX admin
 * (components/support/SupportChat.jsx) and its team panel (/internal/chat).
 * Settings, office hours and the text limits, shared by the server, the
 * widget and the panel. Pure, no imports.
 */

export const CHAT_MESSAGE_MAX = 2000;
export const CHAT_QUICK_REPLIES_MAX = 12;
export const CHAT_SENDERS = ['merchant', 'ai', 'team', 'system'];

export const DEFAULT_CHAT_SETTINGS = Object.freeze({
  // The launcher on every BRIX admin page (never opens by itself: Built for Shopify 4.3.3).
  enabled: true,
  // BRIX AI answers first; the team takes over a chat by replying in it.
  aiEnabled: true,
  // The launcher's text until the merchant first opens the chat; after that, a round chat button.
  launcherText: 'Need help setting up?',
  // The first message in an empty chat (shown, not stored).
  greeting: 'Hi! Do you need any help to set up BRIX? Ask me anything about the cart drawer, COD, combos, Packs or offers.',
  // Shown when a merchant asks for a person outside office hours.
  awayMessage: 'Thanks! Our team is offline right now. We will reply here as soon as we are back, usually within a few hours.',
  // Shown when a merchant asks for a person during office hours.
  handoffMessage: 'Got it. Someone from the BRIX team will reply here shortly.',
  teamName: 'BRIX Support',
  officeHours: { enabled: true, timeZone: 'Asia/Kolkata', days: [1, 2, 3, 4, 5, 6], from: '10:00', to: '19:00' },
  // Most AI answers per store per day (cost guard); past it, the chat waits for the team.
  aiDailyLimit: 40,
  quickReplies: [
    'Go to Online Store > Themes > Customize > App embeds and switch on "Custom Cart Drawer", then save.',
    'Could you share a screenshot of what you see? It helps us fix it faster.',
    'Done! Please refresh your store and check again.',
  ],
});

const text = (v, fallback, max) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return (s || fallback).slice(0, max);
};
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function sanitizeChatSettings(patch, base = DEFAULT_CHAT_SETTINGS) {
  const b = { ...DEFAULT_CHAT_SETTINGS, ...(base && typeof base === 'object' ? base : {}) };
  const p = patch && typeof patch === 'object' ? patch : {};
  const pick = (key) => (Object.prototype.hasOwnProperty.call(p, key) ? p[key] : b[key]);
  const oh = { ...DEFAULT_CHAT_SETTINGS.officeHours, ...(b.officeHours || {}), ...(p.officeHours && typeof p.officeHours === 'object' ? p.officeHours : {}) };
  let tz = String(oh.timeZone || 'Asia/Kolkata');
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { tz = 'Asia/Kolkata'; }
  const days = [...new Set((Array.isArray(oh.days) ? oh.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  const limit = Number(pick('aiDailyLimit'));
  return {
    enabled: Boolean(pick('enabled')),
    aiEnabled: Boolean(pick('aiEnabled')),
    launcherText: text(pick('launcherText'), DEFAULT_CHAT_SETTINGS.launcherText, 40),
    greeting: text(pick('greeting'), DEFAULT_CHAT_SETTINGS.greeting, 400),
    awayMessage: text(pick('awayMessage'), DEFAULT_CHAT_SETTINGS.awayMessage, 400),
    handoffMessage: text(pick('handoffMessage'), DEFAULT_CHAT_SETTINGS.handoffMessage, 400),
    teamName: text(pick('teamName'), DEFAULT_CHAT_SETTINGS.teamName, 40),
    officeHours: {
      enabled: Boolean(oh.enabled),
      timeZone: tz,
      days,
      from: HHMM.test(oh.from) ? oh.from : '10:00',
      to: HHMM.test(oh.to) ? oh.to : '19:00',
    },
    aiDailyLimit: Number.isFinite(limit) ? Math.min(500, Math.max(0, Math.round(limit))) : DEFAULT_CHAT_SETTINGS.aiDailyLimit,
    quickReplies: (Array.isArray(pick('quickReplies')) ? pick('quickReplies') : [])
      .map((q) => (typeof q === 'string' ? q.trim().slice(0, 500) : ''))
      .filter(Boolean)
      .slice(0, CHAT_QUICK_REPLIES_MAX),
  };
}

/** Is the team in office hours at `now` (office hours off = always)? */
export function teamOnline(settings, now = new Date()) {
  const oh = settings?.officeHours;
  if (!oh || !oh.enabled) return true;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: oh.timeZone || 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((x) => [x.type, x.value]));
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  if (!(oh.days || []).includes(day)) return false;
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  const [fh, fm] = String(oh.from).split(':').map(Number);
  const [th, tm] = String(oh.to).split(':').map(Number);
  const from = fh * 60 + fm;
  const to = th * 60 + tm;
  return from <= to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

/** What the widget may see of the settings. */
export function publicChatSettings(settings, now = new Date()) {
  return {
    enabled: settings.enabled,
    launcherText: settings.launcherText,
    greeting: settings.greeting,
    teamName: settings.teamName,
    aiEnabled: settings.aiEnabled,
    online: teamOnline(settings, now),
  };
}

/** A message body as stored: trimmed, at most CHAT_MESSAGE_MAX, '' when empty. */
export function cleanMessage(body) {
  return String(body ?? '').replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim().slice(0, CHAT_MESSAGE_MAX);
}

export const CHAT_LINKS_MAX = 3;
export const CHAT_LINK_LABEL_MAX = 40;

/**
 * Link buttons on a team reply (the Partner Dashboard's `message.buttons`):
 * at most 3, each { label, url } with a non-empty label (trimmed to 40
 * characters) and an http(s) URL; anything else (javascript:, data:, no
 * label) is dropped. [] when there are none.
 */
export function cleanLinks(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const b of raw) {
    if (out.length >= CHAT_LINKS_MAX) break;
    if (!b || typeof b !== 'object') continue;
    const label = String(b.label ?? '').replace(/\s+/g, ' ').trim().slice(0, CHAT_LINK_LABEL_MAX).trim();
    const url = String(b.url ?? '').trim();
    if (!label || url.length > 2000 || !/^https?:\/\//i.test(url)) continue;
    let parsed;
    try { parsed = new URL(url); } catch { continue; }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
    out.push({ label, url });
  }
  return out;
}

/* ---------- attached files ---------- */

// What a merchant can attach to a message (screenshots, PDFs). The type is read from the file's
// first bytes, never from its name or the browser's word for it; SVG and HTML are not allowed.
export const CHAT_FILES_MAX = 3;
export const CHAT_FILE_BYTES = 5 * 1024 * 1024;
export const CHAT_FILE_TYPES = Object.freeze({
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf',
});

/** The file type (a CHAT_FILE_TYPES key) from the first bytes (Uint8Array / Buffer), or null when it isn't an allowed one. */
export function sniffFileType(bytes) {
  const b = bytes || [];
  const at = (i, str) => [...str].every((ch, k) => b[i + k] === ch.charCodeAt(0));
  if (b.length >= 8 && b[0] === 0x89 && at(1, 'PNG') && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && (at(0, 'GIF87a') || at(0, 'GIF89a'))) return 'image/gif';
  if (b.length >= 12 && at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  if (b.length >= 5 && at(0, '%PDF-')) return 'application/pdf';
  return null;
}

/** A name that is safe to show and to put in a header: no path, no markup or control characters, ends in the real extension. */
export function cleanFileName(name, ext) {
  let base = String(name ?? '').replace(/\\/g, '/').split('/').pop().replace(/\.[^.]*$/, '');
  base = base.replace(/[^\p{L}\p{M}\p{N} ._()-]+/gu, '').replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '');
  return `${(base || 'file').slice(0, 60)}.${ext}`;
}

/** The valid entries of a message's stored files JSON (anything else is dropped): [{ id, name, mime, size }]. */
export function cleanFileList(raw) {
  let data = raw;
  if (typeof raw === 'string') { try { data = JSON.parse(raw); } catch { return []; } }
  if (!Array.isArray(data)) return [];
  return data
    .filter((f) => f && typeof f.id === 'string' && /^[a-f0-9]{24}$/.test(f.id) && typeof f.name === 'string' && Object.hasOwn(CHAT_FILE_TYPES, f.mime))
    .slice(0, CHAT_FILES_MAX)
    .map((f) => ({ id: f.id, name: f.name.slice(0, 80), mime: f.mime, size: Math.max(0, Math.round(Number(f.size) || 0)) }));
}

/** "[Attached: a.png, b.pdf]" for the AI and the team's ticket; '' with no files. `url(file)` adds an address after each name. */
export function filesNote(files, url) {
  const list = Array.isArray(files) ? files : [];
  if (!list.length) return '';
  return `\n[Attached: ${list.map((f) => (url ? `${f.name} (${url(f)})` : f.name)).join(', ')}]`;
}

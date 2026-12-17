/**
 * Links the support chat to the Brix Partner Dashboard, where the team
 * answers every app's chats in one place.
 *
 * Out: every chat becomes a dashboard ticket, even while BRIX AI answers it:
 * the first send carries the store details and the chat so far, then each
 * new merchant message, AI answer and hand-over note is added
 * (support-chat.server.js syncTicket).
 * In:  the dashboard's signed webhook (routes/api.brix-dashboard.jsx) puts
 * team replies (with their link buttons) back in the chat and closes /
 * reopens it.
 *
 *   BRIX_DASHBOARD_URL             default https://admin-partners.thebrix.io
 *   BRIX_DASHBOARD_KEY             an API key from dashboard Settings → API keys (unset = off)
 *   BRIX_DASHBOARD_WEBHOOK_SECRET  the dashboard webhook's signing secret
 *   BRIX_DASHBOARD_APP             this app's name or Partner app ID in the dashboard (default Cart Ninja)
 */
import crypto from 'node:crypto';
import { teamReply, teamUpdate } from './support-chat.server';
import { filesNote } from '../utils/support-chat.shared.js';

const PREFIX = 'cartninja-chat-';
const env = () => ({
  url: (process.env.BRIX_DASHBOARD_URL || 'https://admin-partners.thebrix.io').replace(/\/+$/, ''),
  key: process.env.BRIX_DASHBOARD_KEY || '',
  secret: process.env.BRIX_DASHBOARD_WEBHOOK_SECRET || '',
  app: process.env.BRIX_DASHBOARD_APP || 'Cart Ninja',
});

export const dashboardEnabled = () => Boolean(env().key);

export const conversationRef = (chatId) => `${PREFIX}${chatId}`;

/** The chat ID in a dashboard conversation_id, or null when it belongs to another app. */
export function chatIdFrom(ref) {
  const m = new RegExp(`^${PREFIX}(\\d+)$`).exec(String(ref || ''));
  return m ? Number(m[1]) : null;
}

export function verifySignature(rawBody, header) {
  const { secret } = env();
  if (!secret || !header) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(String(header));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// System messages are the hand-over notes ("Talk to a person", or BRIX AI passing it on).
const WHO = { merchant: 'Merchant', ai: 'BRIX AI', system: 'Handed to the team' };

// A message's words plus the files the merchant attached, each with the address the team opens it at
// (/internal/chat/api?file=<id>, behind the team password).
const appUrl = () => (process.env.SHOPIFY_APP_URL || '').replace(/\/+$/, '');
const lineOf = (m) => `${m.body || ''}${filesNote(m.files, (f) => `${appUrl()}/internal/chat/api?file=${f.id}`)}`.trim();

/** The chat so far, one block per message, for the ticket's first message. */
export function transcript(messages) {
  return messages
    .map((m) => `${m.sender === 'team' ? (m.author || 'BRIX team') : (WHO[m.sender] || m.sender)}: ${lineOf(m)}`)
    .join('\n\n')
    .slice(0, 19000);
}

/** What the team needs about the store, from the chat's saved context (api.support-chat.jsx storeContext). */
export function storeDetails(context, shop) {
  const c = context || {};
  const on = c.features && typeof c.features === 'object'
    ? Object.entries(c.features).filter(([, v]) => v === true).map(([k]) => k) : null;
  return [
    'Store details',
    `Store: ${c.name ? `${c.name} (${shop})` : shop}`,
    c.owner ? `Owner: ${c.owner}` : null,
    c.email ? `Email: ${c.email}` : null,
    c.domain ? `Website: ${c.domain}` : null,
    c.shopifyPlan ? `Shopify plan: ${c.shopifyPlan}` : null,
    c.plan ? `BRIX plan: ${c.plan}` : null,
    c.embed ? `App embed: ${c.embed}` : null,
    c.page ? `Page open in BRIX: ${c.page}` : null,
    c.locale ? `Language: ${c.locale}` : null,
    on ? `Features on: ${on.length ? on.join(', ') : 'none'}` : null,
  ].filter(Boolean).join('\n');
}

/**
 * One ticket message for new chat messages. The first one = store details +
 * the chat so far; later, a lone merchant message goes as it is, anything
 * else as "Who: text" blocks. '' = nothing to send.
 */
export function ticketText(messages, { first = false, context = null, shop = '' } = {}) {
  if (!messages.length) return '';
  if (first) return `${storeDetails(context, shop)}\n\n${transcript(messages)}`.slice(0, 19000);
  if (messages.length === 1 && messages[0].sender === 'merchant') return lineOf(messages[0]);
  return transcript(messages);
}

/**
 * Adds `message` to the chat's dashboard ticket (the dashboard makes the
 * ticket on the first call for a conversation). Never throws, never blocks
 * the chat: when the dashboard can't be reached, the chat works as before.
 */
export async function forwardChat(conv, message, { subject } = {}) {
  const { url, key, app } = env();
  if (!key || !conv?.id || !String(message || '').trim()) return false;
  const ctx = conv.context || {};
  try {
    const res = await fetch(`${url}/api/tickets`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        conversation_id: conversationRef(conv.id),
        message: String(message).slice(0, 19000),
        subject: subject || `Chat: ${ctx.name || conv.shop}`,
        name: ctx.owner || ctx.name || undefined,
        email: ctx.email || undefined,
        shop_domain: conv.shop,
        app,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) console.error('[brix-dashboard] forward failed:', res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) {
    console.error('[brix-dashboard] forward failed:', e.message);
    return false;
  }
}

/* ---------- the dashboard's webhook (routes/api.brix-dashboard.jsx) ---------- */

// The dashboard sends ticket.replied only for a team reply the merchant can
// see (internal notes never; merchant messages are ticket.message_received).
// A safety net all the same: anything not from the team stays out of the chat.
const teamMessageFor = (m = {}) => m.from === 'team';

const SEEN_MAX = 1000;
const seen = new Set(); // delivery IDs handled, so a retried webhook doesn't post a reply twice
const remember = (id) => {
  if (!id) return;
  seen.add(id);
  if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value);
};

/**
 * One webhook delivery: `raw` = the exact body, `signature` = X-Brix-Signature
 * (sha256=<HMAC-SHA256 of the raw body>), `deliveryId` = X-Brix-Delivery (a
 * UUID, the same as the body's `id`). Body: { id, event, created_at, data }.
 * The dashboard retries only on a non-2xx answer or one slower than 10 s
 * (after 1, 5, 30, 120 and 360 min); repeats are remembered per process, so
 * a retry landing on another Fly machine after a lost response could post
 * twice (rare; store the delivery id with the message in MySQL if it matters). Returns { status, body } for the route. `deps` = the chat
 * service's ({ db, now }) for the tests.
 */
export async function handleDashboardWebhook(raw, signature, { deliveryId, deps } = {}) {
  if (!verifySignature(raw, signature)) return { status: 401, body: { ok: false, error: 'Bad signature.' } };
  let evt;
  try { evt = JSON.parse(raw); } catch { return { status: 400, body: { ok: false, error: 'Bad JSON.' } }; }

  const chatId = chatIdFrom(evt?.data?.ticket?.conversation_id);
  const id = String(deliveryId || evt?.id || '') || null;
  if (!chatId) return { status: 200, body: { ok: true, ignored: 'other_app' } };
  if (id && seen.has(id)) return { status: 200, body: { ok: true, ignored: 'repeat' } };

  try {
    if (evt.event === 'ticket.replied') {
      const m = evt.data.message || {};
      if (!teamMessageFor(m)) { remember(id); return { status: 200, body: { ok: true, ignored: 'not_a_team_reply' } }; }
      // buttons: [{ label, url }], 0-3; teamReply re-checks them (http/https only, 3 max, labels 40 chars).
      await teamReply(chatId, { body: m.body, author: m.author?.name || 'BRIX team', links: m.buttons }, deps);
    } else if (evt.event === 'ticket.status_changed' && (evt.data.to === 'resolved' || evt.data.from === 'resolved')) {
      await teamUpdate(chatId, { status: evt.data.to === 'resolved' ? 'closed' : 'open', read: true }, deps);
    } else {
      return { status: 200, body: { ok: true, ignored: 'event' } };
    }
  } catch (e) {
    // The chat was deleted, or the reply was empty: nothing to retry.
    if (e.code === 'not_found' || e.code === 'empty') { remember(id); return { status: 200, body: { ok: true, ignored: e.code } }; }
    console.error('[brix-dashboard] webhook failed:', e.message);
    return { status: 500, body: { ok: false, error: 'Could not save.' } };
  }
  remember(id);
  return { status: 200, body: { ok: true } };
}

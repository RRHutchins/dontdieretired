// Planner Plus payments (RUNBOOK §6t, day 14): Stripe Checkout for the monthly and yearly subscriptions, Stripe's
// Customer Portal for cancelling and changing card, and a webhook that keeps each member's status. Called from
// accounts.js (which owns sessions, throttles and responses); tested by tools/test_plus.js.
//
// Test mode until Robin switches: a live key ("sk_live_" / "rk_live_") is refused unless the Worker has STRIPE_LIVE = "1",
// which the deploy sets only when Robin has set PLUS_STRIPE_MODE=live and added STRIPE_LIVE_SECRET_KEY (worker/README.md).
//
// Secrets (wrangler secret put, never in the repo): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET (the test-mode endpoint's)
// and, once Robin switches to live, STRIPE_WEBHOOK_SECRET_LIVE (the live endpoint's: Stripe gives each mode its own
// endpoint and secret, so switching back to test never leaves the Worker checking test events with a live secret).
// Prices are found by their lookup keys (made by worker/stripe-setup.mjs), so no price ids live in config.
//
// What we keep: the member's Stripe customer id (on users) and, per subscription, its status, plan and the end of
// the paid period (memberships). No card details ever reach us: Stripe's own pages take the payment.
// Nothing personal goes in any URL: Checkout and the portal are reached by addresses Stripe makes for one visit.

import * as Gifts from './gifts.js';                 // day 16: gift codes, paid for through the same webhook

export const STRIPE_VERSION = '2025-03-31.basil';   // pinned, so Stripe's answers keep the shape this file reads
export const LOOKUP = { month: 'ddr_plus_month', year: 'ddr_plus_year', gift: 'ddr_plus_gift' };
const PLAN_OF = { [LOOKUP.month]: 'month', [LOOKUP.year]: 'year' };
export const OFFERED = ['month', 'year'];   // plans a new checkout may start (Robin, 17 Dec 2026: keep £2 a month and £20 a year)
// §6x row 7b: shown by Stripe beside the pay button (custom_text.submit, at most 1,200 characters)
export const RENEW_LINE = {
  year: 'Renews automatically every year until you turn renewing off. You can turn it off on your account page (Renew automatically); Planner Plus then carries on to the end of the time already paid for or given, and you are not charged again.',
  month: 'Renews automatically every month until you turn renewing off. You can turn it off on your account page (Renew automatically); Planner Plus then carries on to the end of the time already paid for or given, and you are not charged again.',
};
// past_due: a renewal failed and Stripe is retrying; the member keeps Plus while it does (Stripe ends it if all fail)
export const MEMBER = new Set(['active', 'trialing', 'past_due']);
const DONE = new Set(['canceled', 'incomplete_expired']);   // final in Stripe: such a subscription never starts again
export const SIG_TOLERANCE = 300;            // seconds: a signed webhook older or newer than this is refused (replays)
export const HOOK_MAX = 65536;               // bytes: Stripe events are a few KB
const LIMIT_PAY_HOUR = 20;                   // checkout and portal visits per member per hour
export const EVENTS = ['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'charge.refunded', 'charge.dispute.created',
  'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted', 'customer.subscription.paused',
  'customer.subscription.resumed'];   // worker/stripe-setup.mjs subscribes the webhook to exactly these
const EVENT_SET = new Set(EVENTS);
const TRIAL_MIN = 3 * 86400, TRIAL_MAX = 700 * 86400;   // Stripe wants a trial end at least 48 hours and at most two years ahead
const now = () => Math.floor(Date.now() / 1000);

// Payments are open only with a test key, or a live key that Robin has explicitly allowed.
export function keyMode(env) {
  const k = String(env.STRIPE_SECRET_KEY || '');
  if (/^(sk|rk)_test_/.test(k)) return 'test';
  if (/^(sk|rk)_live_/.test(k)) return env.STRIPE_LIVE === '1' ? 'live' : null;
  return null;
}
// Live switch (21 Nov 2026): the webhook secret is the one for the key's mode; no usable key, no secret.
export function hookSecret(env) {
  const m = keyMode(env);
  return String((m === 'live' ? env.STRIPE_WEBHOOK_SECRET_LIVE : m === 'test' ? env.STRIPE_WEBHOOK_SECRET : '') || '');
}
export const payReady = env => !!keyMode(env) && /^whsec_/.test(hookSecret(env));
// Day 20 (review): memberships, gifts and the account's Stripe customer each record the mode they were made in, and only
// those of the key's current mode count. With no usable key nothing counts ('none' matches no row).
export const modeNow = env => keyMode(env) || 'none';
const modeOf = o => (o && o.livemode ? 'live' : 'test');

// Stripe's API takes form-encoded bodies with nested keys: a[b][0]=c
export function form(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out);
    else out.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(v)));
  }
  return out.join('&');
}
export async function stripe(env, method, path, params, idem) {
  const init = { method, headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'stripe-version': STRIPE_VERSION } };
  if (idem) init.headers['idempotency-key'] = idem;
  let url = 'https://api.stripe.com/v1/' + path;
  if (params && method === 'GET') url += '?' + form(params);
  else if (params) { init.headers['content-type'] = 'application/x-www-form-urlencoded'; init.body = form(params); }
  try {
    const r = await fetch(url, init);
    let data = null; try { data = await r.json(); } catch { data = null; }
    return { ok: r.ok, status: r.status, data };
  } catch { return { ok: false, status: 0, data: null }; }
}

// ---- webhook signature (Stripe's documented scheme: HMAC-SHA256 of "<t>.<raw body>", compared in constant time,
// only the v1 scheme, timestamp within the tolerance) ----
async function hmacHex(key, s) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const b = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export async function verifySignature(secret, header, raw, at = now()) {
  if (!secret || !header || typeof raw !== 'string') return false;
  let t = null; const v1 = [];
  for (const part of String(header).split(',')) {
    const i = part.indexOf('='); if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === 't' && /^\d{1,12}$/.test(v)) t = Number(v);
    else if (k === 'v1' && /^[0-9a-f]{64}$/.test(v)) v1.push(v);
  }
  if (t === null || !v1.length || Math.abs(at - t) > SIG_TOLERANCE) return false;
  const want = await hmacHex(secret, `${t}.${raw}`);
  let good = false; for (const s of v1) good = sameText(s, want) || good;   // check them all: no early exit
  return good;
}

// ---- prices and the portal set-up, found by lookup key / metadata and kept for ten minutes ----
const cache = new Map();
async function cached(key, fn) {
  const c = cache.get(key); if (c && c.until > Date.now()) return c.value;
  const value = await fn(); if (value) cache.set(key, { value, until: Date.now() + 600000 });
  return value;
}
export const clearCache = () => cache.clear();
export async function priceId(env, plan) {
  return cached('price:' + keyMode(env) + ':' + plan, async () => {
    const r = await stripe(env, 'GET', 'prices', { 'lookup_keys[]': LOOKUP[plan], active: 'true', limit: 1 });
    const p = r.ok && r.data && Array.isArray(r.data.data) ? r.data.data[0] : null;
    return p && p.lookup_key === LOOKUP[plan] ? p.id : null;
  });
}
async function portalConfig(env) {
  return cached('portal:' + keyMode(env), async () => {
    const r = await stripe(env, 'GET', 'billing_portal/configurations', { active: 'true', limit: 100 });
    const c = r.ok && r.data && Array.isArray(r.data.data) ? r.data.data.find(x => x.metadata && x.metadata.ddr === 'plus') : null;
    return c ? c.id : null;
  });
}
// 20 Nov 2026 (review): is our set-up's cancel "at the end of the paid period"? Asked fresh each time (not cached), as
// the "stop my renewal" link lands on Stripe's confirm button and the page promises nothing stops straight away.
async function portalEndsAtPeriodEnd(env, id) {
  if (!id) return false;
  const r = await stripe(env, 'GET', 'billing_portal/configurations/' + id);
  const f = r.ok && r.data && r.data.features && r.data.features.subscription_cancel;
  return !!(f && f.enabled !== false && f.mode === 'at_period_end');
}

// ---- membership ----
// The member's best membership: one that gives Plus first, then the latest to end (a subscription before a gift on a
// tie, as it is the one that carries on). A gift (day 16, plan "gift", never renews) gives Plus until its end.
export function liveRow(m, t = now()) { return m.plan === 'gift' ? m.status === 'active' && (m.period_end || 0) > t : MEMBER.has(m.status); }
export async function membership(env, userId) {
  const rows = (await env.DB.prepare(`SELECT subscription, status, plan, period_end, cancel_at_end FROM memberships WHERE user_id = ? AND mode = ?`).bind(userId, modeNow(env)).all()).results || [];
  const t = now();
  rows.sort((a, b) => (liveRow(b, t) - liveRow(a, t)) || ((b.period_end || 0) - (a.period_end || 0)) || ((a.plan === 'gift') - (b.plan === 'gift')));
  const m = rows[0];
  if (!m) return { member: false };
  const member = liveRow(m, t), gift = m.plan === 'gift';
  // the latest end of a gift still running, and whether a subscription is set to take over from it
  const gifts = rows.filter(r => r.plan === 'gift' && liveRow(r, t)).map(r => r.period_end);
  const next = rows.find(r => r.plan !== 'gift' && MEMBER.has(r.status) && !r.cancel_at_end);
  // 16 Nov: a paid plan still running in front of the gifts but set to end (the member cancelled it, or syncSubscription
  // stopped a renewal that would have charged inside stacked gifts), so the account page can say what happens to it.
  // Only 'active': a past_due plan is not paid up, and a trialing one was never paid (review, 16 Nov)
  const paid = gift ? rows.find(r => r.plan !== 'gift' && r.status === 'active' && r.cancel_at_end && (r.period_end || 0) > t) : null;
  return { member, status: gift ? (member ? 'active' : 'ended') : m.status, plan: m.plan || null, until: m.period_end || null, ending: member && !!m.cancel_at_end,
    subscription: m.subscription, gift_until: gifts.length ? Math.max(...gifts) : null, then: gift && next ? (next.plan || 'subscription') : null,
    paid_plan: paid ? paid.plan || null : null, paid_until: paid ? paid.period_end || null : null, gifts: gifts.length };
}

// Read the subscription fresh from Stripe and store what it says now. Events can arrive late, twice or out of
// order (Stripe's documentation says so), so we never trust an event's own copy: every event just triggers this.
export async function syncSubscription(env, subId, hintUser) {
  if (!/^sub_[A-Za-z0-9]{1,250}$/.test(String(subId || ''))) return true;
  const r = await stripe(env, 'GET', 'subscriptions/' + subId);
  if (r.status === 404) return true;
  if (!r.ok || !r.data || r.data.object !== 'subscription') return false;
  const sub = r.data, customer = typeof sub.customer === 'string' ? sub.customer : (sub.customer && sub.customer.id);
  if (!customer) return true;
  let user = await env.DB.prepare(`SELECT id FROM users WHERE stripe_customer = ?`).bind(customer).first();
  if (!user) {
    // first sight of this customer: the account comes from our own Checkout (client_reference_id, or the
    // subscription's metadata, both set by the Worker), and is linked only if it has no other customer yet
    for (const id of [hintUser, sub.metadata && sub.metadata.user_id]) {
      if (typeof id !== 'string' || !id) continue;
      // an empty slot, or one holding a customer from the other mode (test, after the switch to live)
      const u = await env.DB.prepare(`UPDATE users SET stripe_customer = ?, stripe_mode = ? WHERE id = ? AND (stripe_customer IS NULL OR stripe_customer = ? OR COALESCE(stripe_mode, 'test') != ?) RETURNING id`).bind(customer, modeOf(sub), id, customer, modeOf(sub)).first();
      if (u) { user = u; break; }
    }
  }
  if (!user) {
    // made by our own Checkout for an account that has since been deleted (paid in a tab left open, say): end it, so
    // nobody is charged for an account that no longer exists. Only for this site's own subscriptions.
    const md = sub.metadata || {};
    if (md.site === env.SITE_ORIGIN && typeof md.user_id === 'string' && !DONE.has(sub.status)) {
      const gone = !(await env.DB.prepare(`SELECT 1 AS x FROM users WHERE id = ?`).bind(md.user_id).first());
      if (gone) { const x = await stripe(env, 'DELETE', 'subscriptions/' + sub.id); return x.ok || x.status === 404; }
    }
    return true;   // not one of ours: nothing to keep
  }
  const item = sub.items && Array.isArray(sub.items.data) ? sub.items.data[0] : null;
  const lk = item && item.price && item.price.lookup_key;
  const end = (item && item.current_period_end) || sub.current_period_end || null;
  const ending = sub.cancel_at_period_end || !!sub.cancel_at;
  // backstop (review, day 20): two subscriptions for one account should now be impossible; if it ever happens, say so in
  // the log so Robin can refund one by hand (the member would otherwise pay twice)
  if (MEMBER.has(sub.status)) {
    const other = await env.DB.prepare(`SELECT subscription FROM memberships WHERE user_id = ? AND plan IN ('month', 'year') AND mode = ? AND subscription != ? AND status IN ('active', 'trialing', 'past_due') LIMIT 1`).bind(user.id, modeOf(sub), sub.id).first();
    if (other) console.error('two live subscriptions for one account: refund one by hand in Stripe', sub.id, other.subscription);
  }
  await env.DB.prepare(`INSERT INTO memberships (subscription, user_id, status, plan, period_end, cancel_at_end, updated, mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(subscription) DO UPDATE SET user_id = excluded.user_id, status = excluded.status, plan = excluded.plan, period_end = excluded.period_end, cancel_at_end = excluded.cancel_at_end, updated = excluded.updated, mode = excluded.mode
    WHERE memberships.status NOT IN ('canceled', 'incomplete_expired')`)   // a slower read of an earlier state never undoes an ending
    .bind(sub.id, user.id, String(sub.status || 'unknown').slice(0, 32), PLAN_OF[lk] || null, end, ending ? 1 : 0, now(), modeOf(sub)).run();
  // Day 16 (review): a subscription that will renew while a gift still covers the member (they pressed "Renew" in the
  // portal after redeeming a gift behind it, or paid in another tab while redeeming) would charge for time the gift
  // already gives. Push its next payment to the gift's end instead (a trial, no proration): never two payments for one
  // stretch of time.
  if (MEMBER.has(sub.status) && !ending && end) {
    const g = await env.DB.prepare(`SELECT MAX(period_end) AS until FROM memberships WHERE user_id = ? AND plan = 'gift' AND status = 'active' AND period_end > ? AND mode = ?`).bind(user.id, now(), modeOf(sub)).first();
    const until = g && g.until;
    if (until && until > end + 86400 && until - now() >= TRIAL_MIN && until - now() <= TRIAL_MAX) {
      const x = await stripe(env, 'POST', 'subscriptions/' + sub.id, { trial_end: until, proration_behavior: 'none' }, 'ddr-gift-trial-' + sub.id + '-' + until);
      if (!x.ok) return false;   // Stripe will send the event again, and we try again
      await env.DB.prepare(`UPDATE memberships SET status = 'trialing', period_end = ? WHERE subscription = ?`).bind(until, sub.id).run();
    } else if (until && until > end + 86400 && until - now() > TRIAL_MAX) {
      // 15 Nov: gifts stacked further ahead than Stripe lets a payment be put off (two years): the renewal would charge
      // inside time already given. Set it to end with what is paid for instead; the gifts carry the member on, and near
      // the last gift's end the account page offers a plan to follow it, as for any gift.
      const x = await stripe(env, 'POST', 'subscriptions/' + sub.id, { cancel_at_period_end: true });   // no idempotency key: setting it twice is harmless, and a cached reply must never hide a later "Renew"
      if (!x.ok) { console.error('could not stop a renewal that would charge inside a gift: set it to cancel at period end in Stripe by hand', sub.id); return false; }
      // record what Stripe now says (a later "Renew" may already have reached it), not what we asked for
      const stops = x.data && x.data.cancel_at_period_end === true;
      await env.DB.prepare(`UPDATE memberships SET cancel_at_end = ? WHERE subscription = ? AND status NOT IN ('canceled', 'incomplete_expired')`).bind(stops ? 1 : 0, sub.id).run();
    }
  }
  return true;
}

async function readCapped(req, max) {
  if (!req.body) return '';
  const reader = req.body.getReader(), parts = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { try { await reader.cancel(); } catch { /* gone */ } return null; }
    parts.push(value);
  }
  const all = new Uint8Array(size); let at = 0; for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return new TextDecoder().decode(all);
}

// POST /stripe/webhook: from Stripe, not the site, so no origin check: the signature is the check.
export async function webhook(env, req, h) {
  if (!payReady(env)) return h.json(env, { error: 'not configured' }, 503);
  if (Number(req.headers.get('content-length') || 0) > HOOK_MAX) return h.json(env, { error: 'too big' }, 413);
  const raw = await readCapped(req, HOOK_MAX);   // counted as it arrives, so a body without a length cannot run on
  if (raw === null) return h.json(env, { error: 'too big' }, 413);
  if (!(await verifySignature(hookSecret(env), req.headers.get('stripe-signature'), raw))) return h.json(env, { error: 'signature' }, 400);
  let ev; try { ev = JSON.parse(raw); } catch { return h.json(env, { error: 'bad json' }, 400); }
  if (!ev || ev.object !== 'event' || typeof ev.type !== 'string') return h.json(env, { error: 'bad json' }, 400);
  if (!!ev.livemode !== (keyMode(env) === 'live')) return h.json(env, { ok: true, ignored: 'mode' });   // a test event never touches a live member, nor the other way round
  if (!EVENT_SET.has(ev.type)) return h.json(env, { ok: true, ignored: 'type' });
  const o = (ev.data && ev.data.object) || {};
  let done = true;
  if (ev.type === 'checkout.session.completed' || ev.type === 'checkout.session.async_payment_succeeded') {
    if (o.mode === 'subscription' && o.subscription) done = await syncSubscription(env, typeof o.subscription === 'string' ? o.subscription : o.subscription.id, o.client_reference_id);
    else if (o.mode === 'payment') done = await Gifts.fromCheckout(env, o.id);
  } else if (ev.type === 'charge.refunded') done = await Gifts.fromRefund(env, o.id);
  else if (ev.type === 'charge.dispute.created') done = await Gifts.fromDispute(env, o.id);
  else done = await syncSubscription(env, o.id);
  // a 500 makes Stripe try again later (it retries for up to three days)
  return done ? h.json(env, { ok: true }) : h.json(env, { error: 'stripe' }, 500);
}

// The account's one Stripe customer, made the first time it is needed, so every checkout and subscription of an
// account sits under the same customer (two tabs cannot make two). The idempotency key makes a repeat of the same
// request return the same customer.
export async function customerFor(env, s) {
  const mode = modeNow(env);
  const u = await env.DB.prepare(`SELECT stripe_customer, stripe_mode FROM users WHERE id = ?`).bind(s.id).first();
  if (!u) return null;
  if (u.stripe_customer && (u.stripe_mode || 'test') === mode) return u.stripe_customer;
  // none yet, or one made in the other mode (a test customer does not exist in live mode): make one for this mode
  const c = await stripe(env, 'POST', 'customers', { email: s.email, metadata: { user_id: s.id, site: env.SITE_ORIGIN } }, 'ddr-customer-' + (mode === 'live' ? 'live-' : '') + s.id);
  if (!c.ok || !c.data || !/^cus_\w+$/.test(String(c.data.id))) return null;
  await env.DB.prepare(`UPDATE users SET stripe_customer = ?, stripe_mode = ? WHERE id = ? AND (stripe_customer IS NULL OR COALESCE(stripe_mode, 'test') != ?)`).bind(c.data.id, mode, s.id, mode).run();
  const again = await env.DB.prepare(`SELECT stripe_customer, stripe_mode FROM users WHERE id = ?`).bind(s.id).first();
  return again && (again.stripe_mode || 'test') === mode ? again.stripe_customer : null;
}

// Sales paused (Robin, 2 Jan 2027): PLUS_SALES = "0" refuses every new checkout, for Plus and for gifts. Nothing else changes.
export const salesOpen = env => env.PLUS_SALES !== '0';

// POST /plus/checkout {plan: "month" | "year"}: a signed-in account starts paying on Stripe's own page (OFFERED).
export async function checkout(env, s, body, h) {
  if (!payReady(env)) return h.json(env, { error: 'payments closed' }, 503);
  if (!salesOpen(env)) return h.json(env, { error: 'sales paused' }, 403);
  const plan = body.plan;
  if (!OFFERED.includes(plan)) return h.json(env, { error: 'plan' }, 400);
  if (await h.over(env, 'pay', s.id, LIMIT_PAY_HOUR)) return h.json(env, { error: 'slow down' }, 429);
  // a member by a gift alone may choose a plan to follow it: the first payment is taken when the gift ends (a trial)
  const m = await membership(env, s.id);
  let trialEnd = null;
  if (m.member) {
    if (m.plan !== 'gift' || m.then) return h.json(env, { error: 'already' }, 409);
    const left = (m.gift_until || 0) - now();
    if (left > TRIAL_MAX) return h.json(env, { error: 'already' }, 409);
    if (left >= TRIAL_MIN) trialEnd = m.gift_until;   // under three days left: it starts now, a day or two early
  }
  const price = await priceId(env, plan);
  if (!price) return h.json(env, { error: 'payments closed' }, 503);
  const customer = await customerFor(env, s);
  if (!customer) return h.json(env, { error: 'stripe' }, 502);
  // ask Stripe, not only our table: a payment in another tab may not have reached us yet (review, day 14)
  const open = await stripe(env, 'GET', 'subscriptions', { customer, status: 'all', limit: 20 });
  if (!open.ok || !open.data || !Array.isArray(open.data.data)) return h.json(env, { error: 'stripe' }, 502);
  const live = open.data.data.filter(x => MEMBER.has(x.status) || x.status === 'incomplete');
  if (live.length) { for (const x of live) await syncSubscription(env, x.id, s.id); return h.json(env, { error: 'already' }, 409); }
  // review, day 20: a payment page for a plan left open in another tab (or monthly opened, then yearly) could be paid as
  // well as this one, making two subscriptions. Close any still open first, so only the newest page can take a payment.
  // Gift pages (mode "payment") are left alone: buying a gift and a plan together is fine.
  const pages = await stripe(env, 'GET', 'checkout/sessions', { customer, status: 'open', limit: 100 });
  if (!pages.ok || !pages.data || !Array.isArray(pages.data.data)) return h.json(env, { error: 'stripe' }, 502);
  for (const cs of pages.data.data) {
    if (cs.mode !== 'subscription' || !/^cs_\w+$/.test(String(cs.id))) continue;
    const x = await stripe(env, 'POST', 'checkout/sessions/' + cs.id + '/expire');
    if (!x.ok && x.status !== 400 && x.status !== 404) return h.json(env, { error: 'stripe' }, 502);   // 400: it closed meanwhile
  }
  const site = env.SITE_ORIGIN;
  const r = await stripe(env, 'POST', 'checkout/sessions', {
    mode: 'subscription',
    line_items: [{ price, quantity: 1 }],
    client_reference_id: s.id,                            // our opaque account id: how the webhook knows whose it is
    metadata: { user_id: s.id, site },
    subscription_data: { metadata: { user_id: s.id, site }, ...(trialEnd ? { trial_end: trialEnd } : {}) },
    customer,
    billing_address_collection: 'required',              // the buyer's country, for Norifico's VAT records
    // §6x row 7b: the plain line by the pay button. Renewing is on unless the member turns it off (Robin, 17 Dec 2026).
    custom_text: { submit: { message: RENEW_LINE[plan] } },
    success_url: `${site}/account/?plus=welcome`,
    cancel_url: `${site}/account/?plus=cancelled`,
  });
  const url = r.ok && r.data && r.data.url;
  if (typeof url !== 'string' || !url.startsWith('https://checkout.stripe.com/')) return h.json(env, { error: 'stripe' }, 502);
  return h.json(env, { ok: true, url });
}

// POST /plus/portal: Stripe's page for cancelling, switching between monthly and yearly, changing card and receipts.
// {flow: 'stop'} (20 Nov 2026, Robin's try-out: a member using a gift code was left to find the right option alone) opens
// Stripe's page straight on "cancel" for the member's renewing subscription. The cancel mode is the portal set-up's
// (at the end of the paid period), so Plus carries on to the paid-up date; Stripe then sends them back to /account/.
export async function portal(env, s, body, h) {
  if (!payReady(env)) return h.json(env, { error: 'payments closed' }, 503);
  if (await h.over(env, 'pay', s.id, LIMIT_PAY_HOUR)) return h.json(env, { error: 'slow down' }, 429);
  const u = await env.DB.prepare(`SELECT stripe_customer, stripe_mode FROM users WHERE id = ?`).bind(s.id).first();
  if (!u || !u.stripe_customer || (u.stripe_mode || 'test') !== modeNow(env)) return h.json(env, { error: 'no subscription' }, 404);
  const conf = await portalConfig(env);
  let flow = null;
  if (body && body.flow === 'stop') {
    const find = () => env.DB.prepare(`SELECT subscription FROM memberships WHERE user_id = ? AND mode = ? AND substr(subscription, 1, 4) = 'sub_'
      AND status IN ('active', 'trialing', 'past_due') AND cancel_at_end = 0 ORDER BY period_end DESC LIMIT 1`).bind(s.id, modeNow(env)).first();
    let sub = await find();
    if (sub) { await syncSubscription(env, sub.subscription, s.id); sub = await find(); }   // a stop already made, its webhook not yet here
    if (!sub) return h.json(env, { error: 'not renewing' }, 409);
    // never land a member on a cancel button that might end Plus at once
    if (!(await portalEndsAtPeriodEnd(env, conf))) { console.error('portal set-up missing or not cancelling at period end: run worker/stripe-setup.mjs'); return h.json(env, { error: 'portal setup' }, 503); }
    flow = { type: 'subscription_cancel', subscription_cancel: { subscription: sub.subscription },
      after_completion: { type: 'redirect', redirect: { return_url: `${env.SITE_ORIGIN}/account/?plus=stopped` } } };
  }
  const r = await stripe(env, 'POST', 'billing_portal/sessions', { customer: u.stripe_customer, return_url: `${env.SITE_ORIGIN}/account/`, ...(conf ? { configuration: conf } : {}), ...(flow ? { flow_data: flow } : {}) });
  const url = r.ok && r.data && r.data.url;
  if (typeof url !== 'string' || !url.startsWith('https://billing.stripe.com/')) return h.json(env, { error: 'stripe' }, 502);
  return h.json(env, { ok: true, url });
}

// POST /plus/renew {on: true | false} (§6x row 7b, Robin 17 Dec 2026): the "Renew automatically" switch on the account
// page. Off sets the member's own subscription to end at the end of the time paid for (Stripe cancel_at_period_end), so
// Plus carries on to that day and nothing more is charged; on undoes that. Only the signed-in member's own subscription,
// found in our table for this account and checked against the account's own Stripe customer; never another's, never a
// gift (gifts never renew). Stripe is asked fresh before and after, and the answer is what Stripe says now, not what we
// asked for. Nothing personal in any URL; the subscription id never leaves the Worker.
export async function renew(env, s, body, h) {
  if (!payReady(env)) return h.json(env, { error: 'payments closed' }, 503);
  if (!body || typeof body.on !== 'boolean') return h.json(env, { error: 'on' }, 400);
  if (await h.over(env, 'pay', s.id, LIMIT_PAY_HOUR)) return h.json(env, { error: 'slow down' }, 429);
  const mode = modeNow(env);
  const u = await env.DB.prepare(`SELECT stripe_customer, stripe_mode FROM users WHERE id = ?`).bind(s.id).first();
  if (!u || !u.stripe_customer || (u.stripe_mode || 'test') !== mode) return h.json(env, { error: 'no subscription' }, 404);
  const row = await env.DB.prepare(`SELECT subscription FROM memberships WHERE user_id = ? AND mode = ? AND substr(subscription, 1, 4) = 'sub_'
    AND plan IN ('month', 'year') AND status IN ('active', 'trialing', 'past_due') ORDER BY period_end DESC LIMIT 1`).bind(s.id, mode).first();
  if (!row) return h.json(env, { error: 'no subscription' }, 404);
  const r = await stripe(env, 'GET', 'subscriptions/' + row.subscription);
  if (!r.ok || !r.data || r.data.object !== 'subscription') return h.json(env, { error: 'stripe' }, 502);
  const sub = r.data, customer = typeof sub.customer === 'string' ? sub.customer : (sub.customer && sub.customer.id);
  if (customer !== u.stripe_customer) return h.json(env, { error: 'no subscription' }, 404);   // never anyone else's
  if (!MEMBER.has(sub.status)) { await syncSubscription(env, sub.id, s.id); return h.json(env, { error: 'ended' }, 409); }
  // review: while a payment is overdue Stripe keeps retrying the unpaid invoice whatever the switch says, so the switch
  // would tell the member something untrue; the portal (change card, cancel) is the way then
  if (sub.status === 'past_due') return h.json(env, { error: 'past_due' }, 409);
  // an end date set by hand in Stripe (cancel_at without cancel_at_period_end): either way the switch would misdescribe
  // it (a later date still charges a renewal before it; an earlier one ends before the paid-up day), so a person sorts it
  if (sub.cancel_at && !sub.cancel_at_period_end) return h.json(env, { error: 'fixed' }, 409);
  const ending = !!sub.cancel_at_period_end;
  const item = sub.items && Array.isArray(sub.items.data) ? sub.items.data[0] : null;
  const end = (item && item.current_period_end) || sub.current_period_end || 0;
  let giftUntil = 0;
  if (body.on && ending) {
    // gifts stacked beyond what Stripe lets a payment be put off (two years): syncSubscription would set it to end again at
    // once (never two payments for one stretch of time), so say so instead of pretending it renews
    const g = await env.DB.prepare(`SELECT MAX(period_end) AS until FROM memberships WHERE user_id = ? AND plan = 'gift' AND status = 'active' AND period_end > ? AND mode = ?`).bind(s.id, now(), mode).first();
    if (g && g.until && g.until - now() > TRIAL_MAX) return h.json(env, { error: 'gift' }, 409);
    giftUntil = (g && g.until) || 0;
  }
  if (body.on === ending) {   // a change to make (no idempotency key: setting it twice is harmless, and a cached reply must never hide a later change)
    const change = { cancel_at_period_end: body.on ? 'false' : 'true' };
    // review: renewing again while a gift runs past the paid period: put the next payment off to the gift's end in the
    // same request, so there is never a moment when a payment is due inside time a gift already gives
    if (body.on && giftUntil && giftUntil > end + 86400 && giftUntil - now() >= TRIAL_MIN) Object.assign(change, { trial_end: giftUntil, proration_behavior: 'none' });
    const x = await stripe(env, 'POST', 'subscriptions/' + sub.id, change);
    if (!x.ok) return h.json(env, { error: 'stripe' }, 502);
    // Stripe has the change; if reading it back fails, say so (the webhook brings our copy up to date shortly)
    if (!(await syncSubscription(env, sub.id, s.id))) return h.json(env, { error: 'stripe', changed: true }, 502);
  } else if (!(await syncSubscription(env, sub.id, s.id))) return h.json(env, { error: 'stripe' }, 502);
  const now2 = await env.DB.prepare(`SELECT cancel_at_end, period_end FROM memberships WHERE subscription = ?`).bind(sub.id).first();
  const renews = !!now2 && !now2.cancel_at_end;
  if (body.on && !renews) return h.json(env, { error: 'gift' }, 409);
  return h.json(env, { ok: true, renew: renews, until: (now2 && now2.period_end) || null });
}

// Deleting an account first deletes its Stripe customer, which ends every subscription it has at once (Stripe's rule),
// after closing any payment page still open, so nobody goes on paying for an account that has gone and Stripe no
// longer holds the address as our customer (its payment records stay with Stripe). false if Stripe could not be
// reached: the account is then kept, and the member is asked to try again.
export async function endSubscriptions(env, userId) {
  const u = await env.DB.prepare(`SELECT stripe_customer, stripe_mode FROM users WHERE id = ?`).bind(userId).first();
  const customer = u && u.stripe_customer;
  if (!customer) return true;
  if (!keyMode(env)) return false;
  // a test-mode customer once the key is live: nothing real to end, and the live key cannot reach it (review, day 20)
  if ((u.stripe_mode || 'test') === 'test' && keyMode(env) === 'live') return true;
  const open = await stripe(env, 'GET', 'checkout/sessions', { customer, status: 'open', limit: 100 });
  if (!open.ok || !open.data || !Array.isArray(open.data.data)) return false;
  for (const cs of open.data.data) {
    if (!/^cs_\w+$/.test(String(cs.id))) continue;
    const x = await stripe(env, 'POST', 'checkout/sessions/' + cs.id + '/expire');
    if (!x.ok && x.status !== 400 && x.status !== 404) return false;   // 400: it closed in the meantime
  }
  const d = await stripe(env, 'DELETE', 'customers/' + customer);
  if (!(d.ok || d.status === 404)) return false;
  // forget it at once, so a failure later in the deletion cannot leave a customer id that no longer exists (review, day 20)
  await env.DB.prepare(`UPDATE users SET stripe_customer = NULL, stripe_mode = NULL WHERE id = ? AND stripe_customer = ?`).bind(userId, customer).run();
  return true;
}

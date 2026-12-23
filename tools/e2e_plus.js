// Planner Plus end to end (RUNBOOK §6t, day 20): the whole member journey in a real browser, against the real Worker
// code (worker/src/*.js on Node's own SQLite with the real migrations) and a stand-in Stripe that answers the calls the
// Worker makes and sends webhooks signed the way Stripe signs them. Nothing leaves this machine; no Stripe account is used.
//
//   1. a local paywall build of the site:
//        DDR_ACCOUNTS_API=http://localhost:8787 DDR_PLUS_PAYWALL=1 python3 build.py --no-social && cp -r dist /some/dir/site
//   2. node tools/e2e_plus.js /some/dir/site [/some/dir/shots]      (then rebuild normally: python3 build.py)
//
// The journey: a reader who never signs in plans, ticks and saves a calendar file for free in the browser and sends the
// Worker nothing but anonymous counts (§6x row 7) (RUNBOOK §6x row 2, 17 Dec 2026); a reader signs in on a phone and buys yearly; plans two things;
// signs in on a laptop and sees them (and a plan made there reaches the phone); cancels in the portal (keeps Plus to the
// end of the paid time); the time runs out (the free planner still works in the browser, the account stores nothing new);
// a friend buys a gift, prints the card; the first person redeems it (Plus again: what they planned meanwhile reaches the
// account); the friend sees "used"; a second gift is refunded unused and
// can no longer be redeemed; deleting the friend's account ends nothing it gave. Every page is checked at its width for
// sideways scroll and console errors, and every address the browsers asked for is checked for anything personal.
//
// With Robin's TEST key in place, the same journey is then done once by hand on the real site (RUNBOOK §6t, day 20 log).
process.removeAllListeners('warning'); process.on('warning', w => { if (w.name !== 'ExperimentalWarning') console.warn(w); });
const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const fs = require('fs');
const path = require('path');
const d1 = require('./d1_stub.js');

const SITE_DIR = process.argv[2];
const SHOTS = process.argv[3] || null;
// Optional (day 21): DDR_E2E_PHONE=320 runs the phones at that width; DDR_E2E_AXE=<path to axe.min.js> runs axe-core's
// WCAG 2.x A/AA checks on every screen the journey looks at (see tools/a11y_check.js for the static pages).
const PHONE_W = Number(process.env.DDR_E2E_PHONE) || 390, AXE = process.env.DDR_E2E_AXE ? require('fs').readFileSync(process.env.DDR_E2E_AXE, 'utf8') : null;
if (!SITE_DIR || !fs.existsSync(path.join(SITE_DIR, 'account/index.html'))) { console.error('usage: node tools/e2e_plus.js <paywall build of the site> [screenshot dir]'); process.exit(2); }
const built = fs.readFileSync(path.join(SITE_DIR, 'index.html'), 'utf8');
if (!built.includes('name="ddr-plus" content="paywall"') || !built.includes('http://localhost:8787')) { console.error('the site must be a local paywall build (see the top of this file)'); process.exit(2); }
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const SITE = 'http://localhost:8000', API = 'http://localhost:8787', CTL = 'http://localhost:8789';
const WHSEC = 'whsec_e2e_' + crypto.randomBytes(12).toString('hex');
const env = { DB: d1(), SALT: 'e2e-salt-' + crypto.randomBytes(8).toString('hex'), SITE_ORIGIN: SITE, MAIL_FROM: 'x', DEV_MAIL: '1', PLUS_PAYWALL: '1',
  STRIPE_SECRET_KEY: 'sk_test_e2e', STRIPE_WEBHOOK_SECRET: WHSEC, GIFT_KEY: crypto.randomBytes(32).toString('hex'),
  REMINDERS_LIVE: '0', REMINDERS_TRY_TO: 'alex.e2e@example.com' };   // §6x rows 8-9: reminders for the trial address only (as for Robin's trial)
const now = () => Math.floor(Date.now() / 1000);
const CODE = /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}(-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}){3}$/;

// ---------------- the stand-in Stripe (only the calls the Worker makes) ----------------
const S = { n: 0, customers: {}, subs: {}, sessions: {}, charges: {}, pis: {}, deleted: [], flows: {} };
const PORTAL = { id: 'bpc_e2e', metadata: { ddr: 'plus' }, features: { subscription_cancel: { enabled: true, mode: 'at_period_end' } } };
const PRICES = { ddr_plus_month: 'price_month', ddr_plus_year: 'price_year', ddr_plus_gift: 'price_gift' };
const LK = Object.fromEntries(Object.entries(PRICES).map(([k, v]) => [v, k]));
const parseForm = b => { const o = {}; for (const [k, v] of new URLSearchParams(b || '')) o[k] = v; return o; };
const realFetch = globalThis.fetch;
const stripeCalls = [];
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (!url.startsWith('https://api.stripe.com/')) {
    if (url.startsWith(SITE + '/')) return realFetch(url, init);   // the calendar feed reads the site's planner data
    throw new Error('unexpected fetch from the Worker: ' + url);
  }
  const method = init.method || 'GET', u = new URL(url), p = u.pathname.replace('/v1/', ''), b = parseForm(init.body);
  stripeCalls.push({ method, p, b });
  assert.match(init.headers.authorization, /^Bearer sk_test_/, 'only a test key is ever sent');
  const reply = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json' } });
  if (p === 'prices') { const lk = u.searchParams.get('lookup_keys[]'); return reply({ data: PRICES[lk] ? [{ id: PRICES[lk], lookup_key: lk }] : [] }); }
  if (p === 'billing_portal/configurations') return reply({ data: [PORTAL] });
  if (p === 'billing_portal/configurations/' + PORTAL.id) return reply(PORTAL);
  if (p === 'billing_portal/sessions') {
    assert.ok(S.customers[b.customer]);
    const url = 'https://billing.stripe.com/p/session/test_' + b.customer.slice(4) + '_' + (++S.n);
    if (b['flow_data[type]']) {   // 20 Nov: the "stop my renewal" deep link: cancel this subscription, then back to its return_url
      assert.strictEqual(b['flow_data[type]'], 'subscription_cancel');
      assert.strictEqual(S.subs[b['flow_data[subscription_cancel][subscription]']].customer, b.customer, 'the subscription is this customer\'s');
      S.flows[url] = b['flow_data[after_completion][redirect][return_url]'];
    }
    return reply({ url });
  }
  if (p === 'customers' && method === 'POST') { const id = 'cus_e' + (++S.n); S.customers[id] = { id, email: b.email }; return reply({ id }); }
  let m;
  if ((m = /^customers\/(cus_\w+)$/.exec(p)) && method === 'DELETE') {
    S.deleted.push(m[1]); for (const x of Object.values(S.subs)) if (x.customer === m[1]) x.status = 'canceled';
    delete S.customers[m[1]]; return reply({ deleted: true });
  }
  if (p === 'subscriptions' && method === 'GET') return reply({ data: Object.values(S.subs).filter(x => x.customer === u.searchParams.get('customer')) });
  if ((m = /^subscriptions\/(sub_\w+)$/.exec(p))) {
    const x = S.subs[m[1]]; if (!x) return reply({}, 404);
    if (method === 'DELETE') x.status = 'canceled';
    if (method === 'POST') { if (b.trial_end) { x.status = 'trialing'; x.items.data[0].current_period_end = +b.trial_end; }
      if (b.cancel_at_period_end) { x.cancel_at_period_end = b.cancel_at_period_end === 'true'; x.cancel_at = x.cancel_at_period_end ? x.items.data[0].current_period_end : null; } }   // §6x row 7b: the renew switch
    return reply(x);
  }
  if (p === 'checkout/sessions' && method === 'POST') {
    const id = 'cs_test_e' + (++S.n) + crypto.randomBytes(6).toString('hex');
    const md = k => ({ kind: b[k + '[kind]'], user_id: b[k + '[user_id]'], site: b[k + '[site]'] });
    S.sessions[id] = { id, object: 'checkout.session', mode: b.mode, livemode: false, status: 'open', payment_status: 'unpaid', currency: 'gbp', amount_total: 2000,
      customer: b.customer, client_reference_id: b.client_reference_id, metadata: md('metadata'), sub_md: md('subscription_data[metadata]'),
      price: b['line_items[0][price]'], success_url: b.success_url, cancel_url: b.cancel_url, payment_intent: null, subscription: null, form: b };
    return reply({ id, url: 'https://checkout.stripe.com/c/pay/' + id });
  }
  if (p === 'checkout/sessions' && method === 'GET') return reply({ data: Object.values(S.sessions).filter(x => x.customer === u.searchParams.get('customer') && x.status === 'open') });
  if ((m = /^checkout\/sessions\/(cs_\w+)\/expire$/.exec(p))) { S.sessions[m[1]].status = 'expired'; return reply(S.sessions[m[1]]); }
  if ((m = /^checkout\/sessions\/(cs_\w+)$/.exec(p))) return S.sessions[m[1]] ? reply(S.sessions[m[1]]) : reply({}, 404);
  if ((m = /^payment_intents\/(pi_\w+)$/.exec(p))) { const pi = S.pis[m[1]]; return pi ? reply({ id: pi.id, object: 'payment_intent', latest_charge: S.charges[pi.charge] }) : reply({}, 404); }
  if ((m = /^charges\/(ch_\w+)$/.exec(p))) return S.charges[m[1]] ? reply(S.charges[m[1]]) : reply({}, 404);
  return reply({ error: { message: 'stand-in has no route ' + method + ' ' + p } }, 404);
};
// a webhook, signed as Stripe signs them, posted to the Worker's real route
const W = { handle: null };
async function hook(type, object) {
  const raw = JSON.stringify({ id: 'evt_' + crypto.randomBytes(8).toString('hex'), object: 'event', type, livemode: false, data: { object } });
  const t = now(), sig = crypto.createHmac('sha256', WHSEC).update(`${t}.${raw}`).digest('hex');
  const r = await W.handle(new Request(API + '/stripe/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body: raw }), env);
  assert.strictEqual(r.status, 200, type + ' webhook: ' + (await r.text()));
}
// what happens on Stripe's own pages, done by the stand-in when the browser presses its buttons
async function pay(csId) {
  const cs = S.sessions[csId]; assert.ok(cs && cs.status === 'open', 'an open checkout');
  cs.status = 'complete'; cs.payment_status = 'paid';
  if (cs.mode === 'subscription') {
    const id = 'sub_e' + (++S.n), month = LK[cs.price] === 'ddr_plus_month';
    S.subs[id] = { id, object: 'subscription', customer: cs.customer, status: 'active', cancel_at_period_end: false, cancel_at: null, metadata: cs.sub_md,
      items: { data: [{ price: { id: cs.price, lookup_key: LK[cs.price] }, current_period_end: now() + (month ? 31 : 365) * 86400 }] } };
    cs.subscription = id;
    await hook('customer.subscription.created', { id, object: 'subscription' });
    await hook('checkout.session.completed', { id: csId, object: 'checkout.session', mode: 'subscription', subscription: id, client_reference_id: cs.client_reference_id });
  } else {
    const pi = 'pi_e' + (++S.n), ch = 'ch_e' + (++S.n);
    S.charges[ch] = { id: ch, object: 'charge', payment_intent: pi, refunded: false, disputed: false };
    S.pis[pi] = { id: pi, charge: ch }; cs.payment_intent = pi;
    await hook('checkout.session.completed', { id: csId, object: 'checkout.session', mode: 'payment' });
  }
  return cs.success_url;
}
async function cancelAtEnd(cus) {
  for (const x of Object.values(S.subs)) if (x.customer === cus && x.status === 'active') { x.cancel_at_period_end = true; await hook('customer.subscription.updated', { id: x.id, object: 'subscription' }); }
}
async function periodEnds(cus) {
  for (const x of Object.values(S.subs)) if (x.customer === cus && x.status !== 'canceled') { x.status = 'canceled'; await hook('customer.subscription.deleted', { id: x.id, object: 'subscription' }); }
}
async function refundGift(csId) {
  const cs = S.sessions[csId], ch = S.charges[S.pis[cs.payment_intent].charge];
  ch.refunded = true; await hook('charge.refunded', { id: ch.id, object: 'charge' });
}

// ---------------- three local servers: the Worker, the site, and the stand-in's control (Stripe's pages) ----------------
function serve(port, fn) { return new Promise(res => { const s = http.createServer((q, r) => fn(q, r).catch(e => { console.error(e); r.statusCode = 500; r.end('error'); })); s.listen(port, '127.0.0.1', () => res(s)); }); }
const body = q => new Promise(res => { const c = []; q.on('data', d => c.push(d)); q.on('end', () => res(Buffer.concat(c))); });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.xml': 'application/xml', '.ics': 'text/calendar', '.txt': 'text/plain', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

(async () => {
  const A = await import('../worker/src/accounts.js');
  W.handle = A.handle;
  const servers = [];
  servers.push(await serve(8787, async (q, r) => {
    const b = await body(q), h = { ...q.headers, 'cf-connecting-ip': '127.0.0.1' };
    const res = await A.handle(new Request(API + q.url, { method: q.method, headers: h, body: ['GET', 'HEAD'].includes(q.method) ? undefined : b }), env);
    const out = {}; res.headers.forEach((v, k) => { if (k !== 'set-cookie') out[k] = v; });
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : []; if (sc.length) out['set-cookie'] = sc;
    r.writeHead(res.status, out); r.end(Buffer.from(await res.arrayBuffer()));
  }));
  servers.push(await serve(8000, async (q, r) => {
    let p = decodeURIComponent(new URL(q.url, SITE).pathname); if (p.endsWith('/')) p += 'index.html';
    const f = path.join(SITE_DIR, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
    if (!f.startsWith(path.resolve(SITE_DIR)) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('not found'); }
    r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f));
  }));
  servers.push(await serve(8789, async (q, r) => {
    const u = new URL(q.url, CTL); let to = SITE + '/account/', m;
    if ((m = /^\/pay\/(cs_\w+)$/.exec(u.pathname))) to = await pay(m[1]);
    else if ((m = /^\/leave\/(cs_\w+)$/.exec(u.pathname))) to = S.sessions[m[1]].cancel_url;
    else if ((m = /^\/portal-cancel\/(cus_\w+)$/.exec(u.pathname))) { await cancelAtEnd(m[1]); const back = u.searchParams.get('to'); if (back && back.startsWith(SITE + '/')) to = back; }
    r.writeHead(303, { location: to }); r.end();
  }));

  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const seen = [], problems = [];
  let shot = 0;
  async function device(name, width) {
    const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 } });
    // anything else off this machine (fonts, analytics): not needed, never sent. Registered first: Playwright tries the last route first
    await ctx.route(/^https?:\/\/(?!localhost)/, route => route.abort());
    // Stripe's own pages, played by the stand-in: Checkout and the Customer Portal
    await ctx.route('https://checkout.stripe.com/**', route => {
      const id = route.request().url().split('/').pop(), cs = S.sessions[id];
      route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width"><title>Stand-in Stripe Checkout</title><h1>Stand-in Stripe Checkout (test)</h1><p>${cs ? cs.mode : 'unknown'}</p><p><a id="pay" href="${CTL}/pay/${id}">Pay</a> <a id="leave" href="${CTL}/leave/${id}">Back</a></p>` });
    });
    await ctx.route('https://billing.stripe.com/**', route => {
      const at = route.request().url(), cus = 'cus_' + at.split('/').pop().replace(/^test_/, '').replace(/_\d+$/, '');
      const after = S.flows[at] ? '?to=' + encodeURIComponent(S.flows[at]) : '';
      route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Stand-in Stripe portal</title><h1>Stand-in customer portal (test)</h1><p><a id="cancel" href="${CTL}/portal-cancel/${cus}${after}">Cancel plan</a> <a id="back" href="${SITE}/account/">Return</a></p>` });
    });
    const page = await ctx.newPage();
    page.on('request', q => seen.push({ who: name, url: q.url(), method: q.method(), body: q.postData() || '', cookie: q.headers().cookie || '' }));
    page.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource|net::ERR_FAILED|ERR_BLOCKED/.test(msg.text())) problems.push(name + ' console: ' + msg.text() + ' @ ' + page.url()); });
    page.on('pageerror', e => problems.push(name + ' page error: ' + e.message + ' @ ' + page.url()));
    page.width = width; page.who = name;
    return page;
  }
  async function look(page, label) {
    await page.waitForTimeout(150);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 0) problems.push(`${page.who} sideways scroll ${wide}px on ${label}`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, String(++shot).padStart(2, '0') + '-' + page.who + '-' + label + '.png'), fullPage: false });
    if (AXE) {   // from the top, so the sticky header does not count as covering whatever the page was scrolled to
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.addScriptTag({ content: AXE });
      const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })).violations.map(x => x.id + ' (' + x.impact + '): ' + x.nodes.slice(0, 3).map(n => n.target.join(' ') + ' [' + (n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 120) + ((n.any[0] || {}).relatedNodes || []).slice(0, 1).map(r => ' near ' + r.html.slice(0, 120)).join('') + ']').join(' | ')));
      v.forEach(x => problems.push(`${page.who} axe on ${label}: ${x}`));
    }
  }
  const step = async (name, fn) => { await fn(); console.log('ok  ' + name); };
  const vis = (page, sel) => page.locator(sel).first().waitFor({ state: 'visible', timeout: 15000 });
  async function signIn(page, email) {
    await page.goto(SITE + '/account/');
    await vis(page, '[data-acct-form]');
    await page.fill('#acct-email', email); await page.click('[data-acct-form] button[type=submit]');
    await vis(page, '[data-acct-devlink]');
    const link = await page.getAttribute('[data-acct-devlink]', 'href');
    assert.match(link, /^http:\/\/localhost:8000\/account\/#t=[A-Za-z0-9_-]{43}$/, 'the link carries the token after #, never in the query');
    await page.goto(link);
    await vis(page, '[data-acct-finish]'); assert.ok(!page.url().includes('#t='), 'token out of the address at once');
    await page.click('[data-acct-finish]');
    await vis(page, '[data-acct-in]');
    assert.strictEqual(await page.textContent('[data-acct-email]'), email);
  }
  const plusState = page => page.locator('[data-acct-plus-state]').textContent();
  async function planOn(page, slug, date) {
    await page.goto(SITE + '/list/' + slug + '/#plan');
    await vis(page, '[data-pl-form]');
    const day = page.locator('[data-pl-by][value=date]');
    if (await day.count() && await day.isVisible()) await day.check();
    await page.fill('[data-pl-date]', date);
    await page.locator('[data-pl-form] button[type=submit]').click();
    await vis(page, '[data-pl-save]'); await page.click('[data-pl-save]');
    await vis(page, '.pl-saved');
  }
  const myYearHas = async (page, text) => { await page.goto(SITE + '/my-year/'); await page.waitForFunction(t => { const m = document.querySelector('[data-my-main]'), r = document.querySelector('[data-my-rest]'); return m && !m.hidden && (m.textContent + (r ? r.textContent : '')).includes(t); }, text, { timeout: 15000 }); };

  const phone = await device('phone', PHONE_W), laptop = await device('laptop', 1280), friend = await device('friend', PHONE_W);
  const ALEX = 'alex.e2e@example.com', BEA = 'bea.e2e@example.com';
  let alexCus = null, giftCode = null, gift2 = null;

  await step('a reader who has never signed in plans for free in the browser: plan, tick, calendar file; never the Worker', async () => {
    const guest = await device('guest', PHONE_W);
    await guest.goto(SITE + '/list/take-up-beekeeping/#plan');
    await vis(guest, '[data-pl-form]'); await vis(guest, '[data-pl-freeline]');
    assert.strictEqual(await guest.locator('[data-pl-guest]').count(), 0, 'no paywall box any more');
    await look(guest, 'guest-plan-this');
    await planOn(guest, 'take-up-beekeeping', '2027-03-13');
    await vis(guest, '[data-pl-change]'); await vis(guest, '.pl-plusline');
    assert.match(await guest.textContent('.pl-plusline'), /every device/, 'one line on what Plus adds, under the saved plan');
    await look(guest, 'guest-plan-saved');
    const [dl] = await Promise.all([guest.waitForEvent('download'), guest.click('[data-pl-ics]')]);
    assert.match(dl.suggestedFilename(), /\.ics$/, 'the calendar file is free');
    await guest.goto(SITE + '/list/run-great-north-run/#plan'); await vis(guest, '[data-pl-form]'); await guest.waitForTimeout(600);
    assert.ok(await guest.locator('[data-pl-watch]').isHidden(), '§6x row 19: no watch offered to someone without Plus and reminders');
    await myYearHas(guest, 'beekeeping');
    await guest.goto(SITE + '/my-year/#2027-03'); await vis(guest, '[data-my-tick]');   // the month of the day itself
    await guest.locator('[data-my-tick]:visible').first().check();
    assert.ok(await guest.evaluate(() => window.DDRList.live(window.DDRList.load()).some(it => it.ticks && Object.keys(it.ticks).length)), 'the tick is kept in the browser');
    assert.match(await guest.textContent('[data-my-saved]'), /Planner Plus/, 'My year says what Plus adds');
    await look(guest, 'guest-my-year');
    // §6x row 7: the only thing a guest's browser sends the Worker is an anonymous count: a bare event name, no cookie
    const toApi = seen.filter(s => s.who === 'guest' && s.url.startsWith(API) && s.method !== 'OPTIONS');
    assert.ok(toApi.every(s => s.url === API + '/count' && s.method === 'POST' && !s.cookie && /^\{"e":"[a-z_0-9]+"\}$/.test(s.body)), 'a reader who never signed in sends the Worker nothing but anonymous counts: ' + JSON.stringify(toApi.filter(s => !s.url.endsWith('/count'))));
    const counted = Object.fromEntries(env.DB.raw.prepare('SELECT event, n FROM counts').all().map(r => [r.event, r.n]));
    for (const ev of ['plan_add', 'ics', 'step_done']) assert.ok(counted[ev] >= 1, 'counted: ' + ev + ' ' + JSON.stringify(counted));
    assert.strictEqual(env.DB.raw.prepare('SELECT COUNT(*) n FROM users').get().n, 0, 'counting made no account');
    await guest.goto(SITE + '/planner-plus/sample/'); await guest.waitForLoadState('networkidle'); await look(guest, 'sample');
    await guest.context().close();
  });
  await step('phone: sign in by emailed link, buy yearly on (stand-in) Stripe, back to "Planner Plus is on"', async () => {
    await signIn(phone, ALEX);
    await vis(phone, '[data-acct-buy=year]'); await look(phone, 'account-join');
    await phone.click('[data-acct-buy=year]');
    await phone.waitForURL(/checkout\.stripe\.com/);
    const cs = S.sessions[phone.url().split('/').pop()];
    assert.strictEqual(cs.mode, 'subscription'); assert.strictEqual(cs.price, 'price_year');
    assert.strictEqual(cs.form.success_url, SITE + '/account/?plus=welcome'); assert.strictEqual(cs.form.billing_address_collection, 'required');
    assert.ok(!JSON.stringify(cs.form).includes(ALEX), 'no email address in the checkout form we send');
    alexCus = cs.customer; assert.strictEqual(S.customers[alexCus].email, ALEX, 'the email goes only to the Stripe customer');
    await phone.click('#pay');
    await phone.waitForURL(SITE + '/account/**');
    await phone.waitForFunction(() => /Planner Plus is on|You have Planner Plus/.test(document.querySelector('[data-acct-plus-state]').textContent), null, { timeout: 25000 });
    assert.ok(!phone.url().includes('plus=welcome'), 'the welcome flag is cleared from the address');
    await look(phone, 'account-member');
  });
  await step('phone: a member plans two things and they are kept on the account', async () => {
    await planOn(phone, 'take-up-beekeeping', '2027-03-13'); await look(phone, 'plan-saved');
    // interface day (22 Nov 2026, rows 24a to 24c): the two choices give way to "In my year: <date> · See it", which opens
    // My year's calendar on that day; My year is in the menu
    await vis(phone, '[data-fl-inyear]');
    assert.ok(/In my year:/.test(await phone.textContent('[data-fl-inyear]')), 'the planned line on the activity page');
    assert.ok(await phone.locator('[data-fl-choice]').first().isHidden(), 'Add to my year and Save for later give way to it');
    assert.strictEqual(await phone.getAttribute('[data-fl-inyear-see]', 'href'), '/my-year/#2027-03-13');
    assert.ok(await phone.locator('[data-nav-myyear]').isVisible(), 'My year in the menu');
    await planOn(phone, 'visit-an-open-garden', '2027-06-20');
    await myYearHas(phone, 'garden'); await look(phone, 'my-year');
    await phone.goto(SITE + '/my-year/#2027-06-20'); await vis(phone, '[data-cal-day="2027-06-20"].is-sel');
    assert.ok((await phone.textContent('[data-cal-panel]')).includes('garden'), 'the calendar opens on the day with its plan');
    await look(phone, 'my-year-calendar-day');
    await phone.waitForTimeout(2500);   // the change is sent 1.5 s after it is made
    const row = env.DB.raw.prepare('SELECT data FROM lists').get();
    assert.ok(row && row.data.includes('take-up-beekeeping') && row.data.includes('visit-an-open-garden'), 'both plans stored on the account');
  });
  await step('laptop: the same member signs in and sees both; a plan made there reaches the phone', async () => {
    await signIn(laptop, ALEX);
    await laptop.waitForFunction(() => /You have Planner Plus/.test(document.querySelector('[data-acct-plus-state]').textContent), null, { timeout: 15000 });
    await myYearHas(laptop, 'beekeeping'); await myYearHas(laptop, 'garden'); await look(laptop, 'my-year');
    await planOn(laptop, 'big-garden-birdwatch', '2027-01-30');
    await laptop.waitForTimeout(2500);
    await myYearHas(phone, 'Birdwatch');
  });
  await step('§6x row 7b: the Renew automatically switch turns renewing off and back on (keyboard too); checkout said so', async () => {
    const cs = Object.values(S.sessions).find(x => x.mode === 'subscription' && x.customer === alexCus);
    assert.match(cs.form['custom_text[submit][message]'] || '', /^Renews automatically every year until you turn renewing off/, 'the line beside the pay button');
    const sub = Object.values(S.subs).find(x => x.customer === alexCus && x.status === 'active');
    await laptop.goto(SITE + '/account/');
    await vis(laptop, '[data-acct-renew-btn]');
    assert.strictEqual(await laptop.getAttribute('[data-acct-renew-btn]', 'aria-checked'), 'true');
    assert.match(await laptop.textContent('[data-acct-renew-help]'), /^On: it renews on /);
    await laptop.click('[data-acct-renew-btn]');
    await laptop.waitForFunction(() => /renewing is off/.test(document.querySelector('[data-acct-renew-state]').textContent), null, { timeout: 15000 });
    assert.strictEqual(sub.cancel_at_period_end, true, 'set in Stripe');
    assert.strictEqual(await laptop.getAttribute('[data-acct-renew-btn]', 'aria-checked'), 'false');
    assert.ok(/will not renew/.test(await laptop.textContent('[data-acct-plus-state]')), 'the membership line agrees');
    await laptop.locator('[data-acct-renew]').scrollIntoViewIfNeeded(); await look(laptop, 'account-renew-off');
    await phone.goto(SITE + '/account/'); await vis(phone, '[data-acct-renew-btn]');
    assert.strictEqual(await phone.getAttribute('[data-acct-renew-btn]', 'aria-checked'), 'false', 'the phone shows the same');
    await phone.locator('[data-acct-renew]').scrollIntoViewIfNeeded(); await look(phone, 'account-renew-off');
    await laptop.focus('[data-acct-renew-btn]'); await laptop.keyboard.press('Space');
    await laptop.waitForFunction(() => /renewing is on/.test(document.querySelector('[data-acct-renew-state]').textContent), null, { timeout: 15000 });
    assert.strictEqual(sub.cancel_at_period_end, false, 'renewing again in Stripe');
    assert.strictEqual(await laptop.evaluate(() => document.activeElement && document.activeElement.hasAttribute('data-acct-renew-btn')), true, 'focus stays on the switch');
    assert.ok(/renews on/.test(await laptop.textContent('[data-acct-plus-state]')));
    await phone.reload(); await vis(phone, '[data-acct-renew-btn][aria-checked="true"]');
    await phone.locator('[data-acct-renew]').scrollIntoViewIfNeeded(); await look(phone, 'account-renew-on');
  });
  await step('§6x rows 8-9: reminders by email, for the trial address only: off until chosen, saved (keyboard too), today\'s email shown, never sent', async () => {
    await laptop.goto(SITE + '/account/');
    await vis(laptop, '[data-acct-remind]');
    assert.strictEqual(await laptop.textContent('[data-acct-remind-to]'), ALEX);
    assert.ok(!(await laptop.isChecked('[data-acct-remind-steps]')) && !(await laptop.isChecked('[data-acct-remind-weekly]')), 'off until chosen');
    assert.ok(await laptop.locator('[data-acct-remind-trywrap]').isHidden(), 'nothing to send yet');
    await laptop.check('[data-acct-remind-steps]'); await laptop.focus('[data-acct-remind-weekly]'); await laptop.keyboard.press('Space');
    await laptop.click('[data-acct-remind-form] button[type=submit]');
    await laptop.waitForFunction(() => /^Saved: dates and first steps, and your week ahead on Mondays/.test(document.querySelector('[data-acct-remind-state]').textContent), null, { timeout: 15000 });
    const row = env.DB.raw.prepare('SELECT steps, weekly, consent FROM reminders').get();
    assert.deepStrictEqual({ ...row }, { steps: 1, weekly: 1, consent: 'r3' });
    await laptop.locator('[data-acct-remind]').scrollIntoViewIfNeeded(); await look(laptop, 'account-reminders');
    await laptop.click('[data-acct-remind-try]');
    await laptop.waitForFunction(() => /Local test: the email was not sent|Nothing in your plans is due today/.test(document.querySelector('[data-acct-remind-state]').textContent), null, { timeout: 20000 });
    await phone.goto(SITE + '/account/'); await vis(phone, '[data-acct-remind]');
    assert.ok(await phone.isChecked('[data-acct-remind-steps]') && await phone.isChecked('[data-acct-remind-weekly]'), 'the phone shows the same choices');
    await phone.locator('[data-acct-remind]').scrollIntoViewIfNeeded(); await look(phone, 'account-reminders');
  });
  await step('§6x row 19: Tell me when the dates are out: offered to the trial member on an activity with kept dates, saved to the account, listed and stopped on the account page', async () => {
    await laptop.goto(SITE + '/list/run-great-north-run/#plan');
    await vis(laptop, '[data-pl-watch-go]');
    assert.ok((await laptop.textContent('[data-pl-watch]')).includes('Tell me when the dates are out'));
    await laptop.locator('[data-pl-watch]').scrollIntoViewIfNeeded(); await look(laptop, 'plan-watch');
    await laptop.click('[data-pl-watch-go]');
    await vis(laptop, '[data-pl-watch-stop]');
    await laptop.waitForFunction(() => /^Done\. We will email you once/.test(document.querySelector('[data-pl-watch-msg]').textContent), null, { timeout: 5000 });
    assert.ok(await laptop.evaluate(() => document.activeElement && document.activeElement.hasAttribute('data-pl-watch-stop')), 'focus on Stop watching');
    await laptop.waitForTimeout(2500);   // the list goes to the account a moment after a change
    const stored = JSON.parse(env.DB.raw.prepare('SELECT data FROM lists').get().data).items.find(i => i.id === 'run-great-north-run');
    assert.ok(stored && stored.watch && /^\d{4}-\d\d-\d\d$/.test(stored.watch.on) && stored.watch.race === '' && stored.watch.known.length >= 1, 'kept on the account with what was on show');
    await look(laptop, 'plan-watching');
    await phone.goto(SITE + '/account/'); await vis(phone, '[data-acct-watch]');
    await phone.waitForFunction(() => /Great North Run/.test(document.querySelector('[data-acct-watch-list]').textContent), null, { timeout: 15000 });
    assert.ok(await phone.locator('[data-acct-watch-needs]').isHidden(), 'dates and first steps are on, with today\'s wording');
    await phone.locator('[data-acct-watch]').scrollIntoViewIfNeeded(); await look(phone, 'account-watch');
    await phone.click('[data-acct-watch-stop]');
    await phone.waitForFunction(() => document.querySelector('[data-acct-watch]').hidden, null, { timeout: 5000 });
    await phone.goto(SITE + '/list/run-great-north-run/#plan'); await vis(phone, '[data-pl-watch-go]');
    await look(phone, 'plan-watch');
  });
  await step('laptop: cancel in the portal keeps Plus to the end of the paid year and says it will not renew', async () => {
    await laptop.goto(SITE + '/account/');
    await vis(laptop, '[data-acct-portal]'); await laptop.click('[data-acct-portal]');
    await laptop.waitForURL(/billing\.stripe\.com/);
    await laptop.click('#cancel');
    await laptop.waitForURL(SITE + '/account/**');
    await laptop.waitForFunction(() => /will not renew/.test(document.querySelector('[data-acct-plus-state]').textContent), null, { timeout: 15000 });
    await look(laptop, 'account-ending');
    await planOn(laptop, 'brew-your-own-beer', '2027-03-20');   // still a member until the end
  });
  await step('the paid time runs out: the free planner still works in the browser, and the account stores nothing new', async () => {
    await periodEnds(alexCus);
    const before = env.DB.raw.prepare('SELECT data, rev FROM lists').get();
    await phone.goto(SITE + '/account/');
    await vis(phone, '[data-acct-buy=year]');
    await phone.goto(SITE + '/list/take-up-beekeeping/#plan');
    await vis(phone, '[data-pl-change]'); await vis(phone, '.pl-plusline');
    assert.strictEqual(await phone.locator('.pl-ro, [data-pl-guest]').count(), 0, 'nothing read-only any more');
    await look(phone, 'plan-lapsed');
    await planOn(phone, 'try-archery', '2027-07-10');   // planned while lapsed: kept in this browser only, for now
    await phone.waitForTimeout(2500);
    const after = env.DB.raw.prepare('SELECT data, rev FROM lists').get();
    assert.strictEqual(after.rev, before.rev, 'a lapsed account stores nothing');
  });
  await step('friend: buys a gift, gets the code on the account and can print the card', async () => {
    // this browser already holds a list (saved before accounts): it goes to the account only when she says so (day 20)
    await friend.goto(SITE + '/list/'); await friend.waitForFunction(() => window.DDRList);
    await friend.evaluate(() => window.DDRList.add('learn-the-ukulele'));
    await signIn(friend, BEA);
    await vis(friend, '[data-acct-first]');
    assert.match(await friend.textContent('[data-acct-first]'), /1 thing\).*bea\.e2e@example\.com/s);
    await look(friend, 'first-list-ask');
    await friend.click('[data-acct-first-add]');
    await friend.waitForFunction(() => document.querySelector('[data-acct-first]').hidden && document.querySelector('[data-acct-sync]').textContent.length > 0, null, { timeout: 15000 });
    await vis(friend, '[data-acct-gift-buy]'); await friend.click('[data-acct-gift-buy]');
    await friend.waitForURL(/checkout\.stripe\.com/);
    const id = friend.url().split('/').pop(); assert.strictEqual(S.sessions[id].mode, 'payment'); assert.strictEqual(S.sessions[id].price, 'price_gift');
    await friend.click('#pay');
    await friend.waitForURL(SITE + '/account/**');
    await vis(friend, '.acct-giftcode');
    giftCode = (await friend.textContent('.acct-giftcode')).trim();
    assert.match(giftCode, CODE);
    assert.ok(!friend.url().includes('gift='), 'the thanks flag is cleared from the address');
    // the names sit beside the code (21 Nov 2026)
    await friend.locator('[data-acct-gift-list] li').first().locator('input[data-gift-to]').fill('Alex');
    await friend.locator('[data-acct-gift-list] li').first().locator('input[data-gift-from]').fill('Bea');
    // §6x row 20: Give a plan. She adds a ready-made year under the code (keyboard for the save button)
    const li0 = friend.locator('[data-acct-gift-list] li').first();
    await li0.locator('.acct-gy summary').click();
    await li0.locator('input[name^="gy-int-"][value="explore"]').check();
    await li0.locator('input[name^="gy-each-"][value="taster"]').check();
    await li0.locator('[data-gy-save]').focus(); await friend.keyboard.press('Enter');
    await friend.waitForFunction(() => /Saved/.test((document.querySelector('[data-gy-state]') || {}).textContent || ''), null, { timeout: 15000 });
    assert.match(await li0.locator('.acct-gy-sum').textContent(), /Explore; each month, a taster/);
    assert.deepStrictEqual(JSON.parse(env.DB.raw.prepare('SELECT plan FROM gifts').get().plan), { interests: ['explore'], pace: 'most', goal: '', each: 'taster' });
    await look(friend, 'gift-bought');
    await friend.emulateMedia({ media: 'print' });
    await friend.evaluate(() => { window.print = () => {}; });
    await friend.locator('[data-acct-gift-list] button', { hasText: 'Print the card' }).first().click();
    await friend.waitForTimeout(300);
    if (SHOTS) await friend.screenshot({ path: path.join(SHOTS, String(++shot).padStart(2, '0') + '-friend-gift-card-print.png') });
    assert.strictEqual((await friend.textContent('.gift-card-print [data-gc-to]')).trim(), 'For Alex', 'the To name is on the card');
    assert.match(await friend.textContent('.gift-card-print [data-gc-from]'), /Bea/);
    assert.match(await friend.textContent('.gift-card-print [data-gc-plan]'), /a year to start from: Explore; each month, a taster/, 'the ready-made year is on the card');
    await friend.emulateMedia({ media: 'screen' });
    const g = env.DB.raw.prepare('SELECT code_hash, code_box FROM gifts').get();
    assert.ok(!g.code_box.includes(giftCode.replace(/-/g, '')), 'the code is not stored as plain text');
  });
  await step('phone: the first person redeems the code on /redeem/ (typed in lower case) and can plan again', async () => {
    await phone.goto(SITE + '/redeem/');
    await vis(phone, '#acct-code');
    await phone.fill('#acct-code', 'ABCD-EFGH-JKMN-PQRS'); await phone.click('[data-acct-redeem-form] button[type=submit]');
    await vis(phone, '#acct-code-err');
    await phone.fill('#acct-code', giftCode.toLowerCase()); await phone.click('[data-acct-redeem-form] button[type=submit]');
    await vis(phone, '[data-acct-code-ok]');
    assert.match(await phone.textContent('[data-acct-code-ok]'), /until .*2027/);
    await look(phone, 'gift-redeemed');
    // §6x row 20: the gift came with a ready-made year; opening it fills in Build my year with tasters every month
    await vis(phone, '[data-acct-gy-got]');
    assert.match(await phone.textContent('[data-acct-gy-got-sum]'), /Explore; each month, a taster/);
    assert.ok(!(await phone.textContent('[data-acct-gy-got]')).includes('Bea'), 'never who gave it');
    await phone.click('[data-acct-gy-open]');
    await phone.waitForURL(SITE + '/my-year/#gift');
    await vis(phone, '[data-yb-giftnote]');
    assert.ok(await phone.locator('input[name="yb-int"][value="explore"]').isChecked());
    const yr = await phone.evaluate(() => window.DDRList.load().year);
    assert.strictEqual(Object.keys(yr.months).length, 12); assert.ok(Object.values(yr.months).every(m => m.taster));
    await look(phone, 'gift-year-opened');
    await phone.click('[data-yb-form] button[type=submit]');
    await vis(phone, '[data-yb-out]');
    await look(phone, 'gift-year-built');
    await phone.goto(SITE + '/account/'); await vis(phone, '[data-acct-redeem]'); await phone.waitForTimeout(1500);
    assert.ok(await phone.locator('[data-acct-gy-got]').isHidden(), 'opened in this browser: not offered again here');
    await phone.evaluate(() => localStorage.removeItem('ddr-gift-year-opened')); await phone.reload();
    await vis(phone, '[data-acct-gy-got]');   // still there from /gift/received (another browser would see it)
    await planOn(phone, 'learn-the-ukulele', '2027-07-04');
    await phone.waitForTimeout(2500);
    const row = env.DB.raw.prepare('SELECT data FROM lists').all().map(r => r.data).find(d => d.includes('take-up-beekeeping'));
    assert.ok(row && row.includes('learn-the-ukulele') && row.includes('try-archery'), 'Plus again: the plan made while lapsed reaches the account too');
  });
  let groupTok = null;
  await step('§6x row 11: Plan together (trial): the member starts a group and makes a link; a free account joins with it; a used link is refused; leaving', async () => {
    await laptop.goto(SITE + '/account/'); await vis(laptop, '[data-acct-groups]');
    await laptop.click('[data-acct-groups] a[href="/groups/"]');
    await vis(laptop, '[data-grp-make]');
    assert.ok(await laptop.locator('[data-grp-none]').isVisible());
    await look(laptop, 'groups-empty');
    await laptop.fill('#grp-make-name', 'Saturday walkers'); await laptop.fill('#grp-make-display', 'Alex');
    await laptop.click('[data-grp-make-form] button[type=submit]');
    await vis(laptop, '.grp h3');
    assert.strictEqual(await laptop.textContent('.grp h3'), 'Saturday walkers');
    await laptop.locator('.grp-inv button', { hasText: 'Make an invitation link' }).click();
    await laptop.waitForFunction(() => { const i = document.querySelector('.grp-link input'); return i && i.value; }, null, { timeout: 15000 });
    const link = await laptop.inputValue('.grp-link input');
    assert.match(link, /^http:\/\/localhost:8000\/groups\/#i=[A-Za-z0-9_-]{43}$/, 'the token is after #');
    groupTok = link.split('#i=')[1];
    await look(laptop, 'groups-link');
    // Bea has no Plus of her own (she bought a gift, not a membership): a free account is enough to join
    await friend.goto(link);
    assert.ok(!friend.url().includes('#i='), 'token out of the address at once');
    await vis(friend, '[data-grp-join]');
    assert.match(await friend.textContent('[data-grp-join]'), /Saturday walkers.*Alex invited you/s);
    await look(friend, 'groups-invited');
    await friend.click('[data-grp-join-form] button[type=submit]');
    await vis(friend, '#grp-join-err');
    await friend.fill('#grp-join-display', 'Bea'); await friend.press('#grp-join-display', 'Enter');
    await vis(friend, '.grp h3');
    assert.match(await friend.textContent('.grp-people'), /Alex.*started the group.*Bea.*you/s);
    assert.ok(!(await friend.textContent('[data-grp-in]')).includes('@'), 'no email address on show');
    assert.ok(await friend.locator('[data-grp-make]').isHidden(), 'starting a group is not offered to a free account');
    assert.strictEqual(await friend.evaluate(() => localStorage.getItem('ddr_group_inv')), null, 'the invitation is not kept once used');
    await look(friend, 'groups-joined');
    await laptop.goto(SITE + '/groups/'); await vis(laptop, '.grp h3');
    assert.match(await laptop.textContent('.grp-people'), /Bea/);
    await look(laptop, 'groups-two');
    // §6x row 12: Alex shares one of his plans; Bea (free account) says she is in, ticks a step by keyboard and adds it to her year
    await vis(laptop, '.grp-plans select');
    const shareName = await laptop.locator('.grp-plans select option').first().textContent();
    await laptop.locator('.grp-plans form button[type=submit]').click();
    await vis(laptop, '.grp-plan h5');
    assert.match(await laptop.textContent('.grp-plan'), /You shared this.*In: Alex/s);
    const sharedRow = env.DB.raw.prepare('SELECT plan FROM group_plans').get();
    assert.ok(sharedRow && !/note|where|ticks/.test(sharedRow.plan), 'only the plan itself is kept');
    await friend.goto(SITE + '/groups/'); await vis(friend, '.grp-plan h5');
    assert.strictEqual((await friend.textContent('.grp-plan h5')).trim(), shareName.replace(/ \(.*$/, '').trim());
    assert.match(await friend.textContent('.grp-plan'), /Shared by Alex/);
    await friend.locator('[data-gp-in]').click();
    await friend.waitForFunction(() => /In: Alex, Bea.*You're in/.test((document.querySelector('.grp-who-in') || {}).textContent || ''), null, { timeout: 15000 });
    assert.strictEqual(await friend.evaluate(() => document.activeElement && document.activeElement.hasAttribute('data-gp-in')), true, 'focus stays on the button');
    await friend.locator('.grp-steps summary').click();
    const box = friend.locator('.grp-step-list input[type=checkbox]').first();
    await box.focus(); await friend.keyboard.press('Space');
    await friend.waitForFunction(() => /Ticked by you/.test((document.querySelector('.grp-step-list li') || {}).textContent || ''), null, { timeout: 15000 });
    assert.strictEqual(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM group_plan_ticks WHERE done = 1').get().n, 1);
    await look(friend, 'groups-plan');
    await friend.locator('.grp-plan-acts button', { hasText: 'Add to my year too' }).click();
    await friend.waitForFunction(() => /In your year too/.test((document.querySelector('.grp-plan-acts') || {}).textContent || ''), null, { timeout: 15000 });
    assert.ok(await friend.evaluate(() => DDRList.live(DDRList.load()).some(it => it.plan_made && (it.date || it.month))), 'an ordinary plan of her own');
    await laptop.locator('.grp-plans button', { hasText: 'Check for changes' }).click();
    await laptop.waitForFunction(() => /Ticked by Bea/.test((document.querySelector('.grp-plan') || {}).textContent || ''), null, { timeout: 15000 });
    assert.match(await laptop.textContent('.grp-who-in'), /In: Alex, Bea/);
    await look(laptop, 'groups-plan');
    await phone.goto(SITE + '/groups/'); await vis(phone, '.grp-plan h5'); await look(phone, 'groups');
    // §6x rows 13-14: messages. Bea writes, Alex sees it as new, answers about the plan, hides and reports; Bea deletes hers
    await friend.fill('.grp-talk textarea', 'Shall we go early? <b>x</b> https://dontdieretired.com/list/');
    await friend.locator('.grp-talk form button').click();
    await friend.waitForFunction(() => document.querySelectorAll('.grp-msg.is-you').length === 1, null, { timeout: 15000 });
    assert.strictEqual(await friend.locator('.grp-msg b').count(), 0, 'shown as text'); assert.strictEqual(await friend.locator('.grp-msg-t a').getAttribute('href'), '/list/');
    await laptop.goto(SITE + '/my-year/'); await laptop.waitForFunction(() => /1 new message in your groups/.test((document.querySelector('[data-my-grp]') || {}).textContent || ''), null, { timeout: 15000 });
    await laptop.click('[data-my-grp] a'); await vis(laptop, '.grp-msg'); assert.match(await laptop.textContent('.grp-talk h4'), /1 new/);
    await laptop.locator('.grp-about select').selectOption({ index: 1 }); await laptop.fill('.grp-talk textarea', 'Yes, eight o\'clock'); await laptop.locator('.grp-talk form button').click();
    await laptop.waitForFunction(() => /About /.test((document.querySelector('.grp-msg.is-you') || {}).textContent || ''), null, { timeout: 15000 });
    await look(laptop, 'groups-talk');
    await friend.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await friend.waitForFunction(() => /eight o.clock/.test((document.querySelector('.grp-msgs') || {}).textContent || ''), null, { timeout: 15000 }); await look(friend, 'groups-talk-m');
    await laptop.locator('.grp-msg:not(.is-you) summary').click(); laptop.once('dialog', d => d.accept()); await laptop.locator('.grp-msg button', { hasText: 'Report' }).click();
    await laptop.waitForFunction(() => /Reported/.test(document.querySelector('[data-grp-say]').textContent), null, { timeout: 15000 });
    laptop.once('dialog', d => d.accept()); await laptop.locator('.grp-msg button', { hasText: 'Stop seeing' }).click(); await vis(laptop, '.grp-hid'); assert.strictEqual(await laptop.locator('.grp-msg').count(), 1);
    await laptop.locator('.grp-hid button').click(); await laptop.waitForFunction(() => document.querySelectorAll('.grp-msg').length === 2, null, { timeout: 15000 });
    await friend.locator('.grp-msg.is-you summary').click(); friend.once('dialog', d => d.accept()); await friend.locator('.grp-msg.is-you button', { hasText: 'Delete' }).click();
    await friend.waitForFunction(() => document.querySelectorAll('.grp-msg').length === 1, null, { timeout: 15000 });
    // the same link again: used
    await friend.goto(link); await vis(friend, '[data-grp-bad]');
    // Bea leaves
    await friend.goto(SITE + '/groups/'); await vis(friend, '.grp h3');
    await friend.locator('.grp-change summary').click();
    friend.once('dialog', d => d.accept());
    await friend.locator('.grp-change button', { hasText: 'Leave the group' }).click();
    await vis(friend, '[data-grp-none]');
    assert.strictEqual(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM group_members').get().n, 1);
    assert.deepStrictEqual([env.DB.raw.prepare('SELECT COUNT(*) AS n FROM group_plan_in').get().n, env.DB.raw.prepare("SELECT COUNT(*) AS n FROM group_plan_ticks WHERE mid <> ''").get().n], [1, 0], 'her "I\'m in" went; her tick stays without her name');
  });
  await step('friend: the gift shows as used (never by whom); a second gift refunded unused can no longer be used', async () => {
    await friend.goto(SITE + '/account/');
    await friend.waitForFunction(() => /used on/.test((document.querySelector('[data-acct-gift-list]') || {}).textContent || ''), null, { timeout: 15000 });
    assert.ok(!(await friend.textContent('[data-acct-gift-list]')).includes(ALEX));
    await friend.click('[data-acct-gift-buy]'); await friend.waitForURL(/checkout\.stripe\.com/);
    gift2 = friend.url().split('/').pop(); await friend.click('#pay'); await friend.waitForURL(SITE + '/account/**');
    await friend.waitForFunction(() => /not used yet/.test((document.querySelector('[data-acct-gift-list]') || {}).textContent || ''), null, { timeout: 25000 });
    const code2 = (await friend.textContent('.acct-giftcode')).trim(); assert.match(code2, CODE);
    await refundGift(gift2);
    await friend.reload(); await friend.waitForFunction(() => /refunded/.test((document.querySelector('[data-acct-gift-list]') || {}).textContent || ''), null, { timeout: 15000 });
    assert.ok(!(await friend.textContent('[data-acct-gift-list]')).includes(code2), 'a refunded code is no longer shown');
    await laptop.goto(SITE + '/redeem/'); await vis(laptop, '#acct-code');
    await laptop.fill('#acct-code', code2); await laptop.click('[data-acct-redeem-form] button[type=submit]');
    await vis(laptop, '#acct-code-err');
    await look(friend, 'gifts-used-refunded');
  });
  await step('friend: pays monthly, then uses a gift: is walked through stopping the renewal and comes back with the code filled in; nothing is lost', async () => {
    await friend.goto(SITE + '/account/');
    await vis(friend, '[data-acct-buy=month]'); await friend.click('[data-acct-buy=month]');
    await friend.waitForURL(/checkout\.stripe\.com/); await friend.click('#pay'); await friend.waitForURL(SITE + '/account/**');
    await friend.waitForFunction(() => /renewing on|renews on/.test(document.querySelector('[data-acct-plus-state]').textContent), null, { timeout: 15000 });
    await friend.click('[data-acct-gift-buy]'); await friend.waitForURL(/checkout\.stripe\.com/); await friend.click('#pay'); await friend.waitForURL(SITE + '/account/**');
    await friend.waitForFunction(() => /not used yet/.test((document.querySelector('[data-acct-gift-list]') || {}).textContent || ''), null, { timeout: 25000 });
    const code3 = (await friend.textContent('.acct-giftcode')).trim(); assert.match(code3, CODE);
    await friend.fill('#acct-code', code3); await friend.click('[data-acct-redeem-form] button[type=submit]');
    await vis(friend, '[data-acct-stop]');
    assert.match(await friend.textContent('[data-acct-stop]'), /Cancel subscription.*Use my code/s);
    assert.ok(/\d{4}/.test(await friend.textContent('[data-acct-stop-until]')), 'the paid-up date is shown');
    await look(friend, 'gift-stop-renewal-ask');
    await friend.click('[data-acct-stop-go]');
    await friend.waitForURL(/billing\.stripe\.com/);
    await friend.click('#cancel');
    await friend.waitForURL(SITE + '/account/**');
    await friend.waitForFunction(() => /renewal is stopped/.test((document.querySelector('[data-acct-code-ok]') || {}).textContent || ''), null, { timeout: 25000 });
    assert.strictEqual((await friend.inputValue('#acct-code')).trim(), code3, 'the code is filled in again');
    assert.ok(!friend.url().includes('plus='), 'the flag is cleared from the address');
    assert.ok(/You have Planner Plus/.test(await friend.textContent('[data-acct-plus-state]')), 'Plus carries on after stopping the renewal');
    await look(friend, 'gift-stop-renewal-back');
    await friend.click('[data-acct-redeem-form] button[type=submit]');
    await friend.waitForFunction(() => /starts on/.test((document.querySelector('[data-acct-code-ok]') || {}).textContent || ''), null, { timeout: 15000 });
    assert.strictEqual(await friend.evaluate(() => { try { return sessionStorage.length; } catch (e) { return 0; } }), 0, 'nothing left in the tab');
  });
  await step('§6x rows 8-9: an address that is not on the trial list never sees reminders', async () => {
    await friend.goto(SITE + '/account/'); await vis(friend, '[data-acct-in]');
    await friend.waitForFunction(() => /Planner Plus/.test(document.querySelector('[data-acct-plus-state]').textContent), null, { timeout: 15000 });
    assert.ok(await friend.locator('[data-acct-remind]').isHidden());
  });
  await step('friend deletes their account: the gift they gave keeps working, their Stripe customer goes', async () => {
    const friendCus = env.DB.raw.prepare("SELECT stripe_customer c FROM users WHERE stripe_customer IS NOT NULL AND stripe_customer != ?").get(alexCus).c;
    await friend.locator('.acct-del summary').click();
    await friend.click('[data-acct-delete]');
    await friend.waitForFunction(() => !document.querySelector('[data-acct-in]') || document.querySelector('[data-acct-in]').hidden, null, { timeout: 15000 });
    assert.ok(S.deleted.includes(friendCus), 'the Stripe customer is deleted');
    await phone.goto(SITE + '/account/');
    await phone.waitForFunction(() => /gift until/.test(document.querySelector('[data-acct-plus-state]').textContent), null, { timeout: 15000 });
  });
  await step('nothing personal in any address the browsers asked for, and no token or code in a query', async () => {
    const bad = seen.filter(s => /alex\.e2e|bea\.e2e|%40example|@example/i.test(s.url) || (giftCode && s.url.toUpperCase().includes(giftCode.replace(/-/g, ''))) || s.url.includes(giftCode) || /[?&](t|token|code)=/i.test(s.url));
    assert.deepStrictEqual(bad.map(b => b.who + ' ' + b.url), []);
    assert.ok(!groupTok || seen.every(s => !s.url.includes(groupTok)), 'the invitation token never went in an address');
    assert.ok(stripeCalls.every(c => !/[?&]email=/.test(c.p)), 'no email in a Stripe address');
  });
  await browser.close(); servers.forEach(s => s.close());
  if (problems.length) { console.error('PROBLEMS:\n  ' + problems.join('\n  ')); process.exit(1); }
  console.log('end to end: all passed (' + seen.length + ' requests checked)');
})().catch(e => { console.error(e); process.exit(1); });

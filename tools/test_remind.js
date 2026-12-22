// Tests for Planner Plus email reminders (worker/src/remind.js through worker/src/accounts.js, RUNBOOK §6x rows 8-9).
// Run: node tools/test_remind.js. The Worker runs against the D1 stand-in (tools/d1_stub.js) with the real migrations and
// the real planner data (tools/planner.py), served by a stand-in for the site. Nothing is ever sent: Resend is a stand-in
// that keeps what would have gone.
process.removeAllListeners('warning'); process.on('warning', w => { if (w.name !== 'ExperimentalWarning') console.warn(w); });
const assert = require('assert');
const path = require('path');
const { execFileSync } = require('child_process');
const d1 = require('./d1_stub.js');
const P = require('../static/planner.js');
const L = require('../static/list-store.js');

const SITE = 'https://dontdieretired.com', API = 'https://api.dontdieretired.com';
const data = JSON.parse(execFileSync('python3', [path.join(__dirname, 'planner.py'), '--json'], { maxBuffer: 64 << 20 }).toString());
const { training: TRAINING, ...published } = data;
const byId = Object.fromEntries(data.activities.map(a => [a.id, a]));
const mails = [], site = { down: false, body: JSON.stringify(published) };
let resendOk = true;
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.startsWith('https://api.resend.com/')) { mails.push(JSON.parse(init.body)); return new Response('{"id":"m"}', { status: resendOk ? 200 : 500 }); }
  if (url.startsWith(SITE + '/planner/')) {
    if (site.down) return new Response('down', { status: 502 });
    if (url === SITE + '/planner/activities.json') return new Response(site.body);
    const m = /\/planner\/training\/([^/]+)\.json$/.exec(url);
    if (m && TRAINING[decodeURIComponent(m[1])]) return new Response(JSON.stringify(TRAINING[decodeURIComponent(m[1])]));
    return new Response('not found', { status: 404 });
  }
  throw new Error('unexpected fetch ' + url);
};

(async () => {
  const W = await import('../worker/src/accounts.js');
  const F = await import('../worker/src/feed.js');
  const R = await import('../worker/src/remind.js');
  let n = 0; const t = async (name, fn) => { F.forgetData(); site.down = false; resendOk = true; await fn(); n++; console.log('ok  ' + name); };
  const ROBIN = 'robin@example.com', OTHER = 'someone@example.com';
  const env = (o = {}) => ({ DB: d1(), SALT: 'test-salt-0123456789', SITE_ORIGIN: SITE, API_ORIGIN: API, MAIL_FROM: 'DDR <signin@dontdieretired.com>',
    REMIND_FROM: "Don't Die Retired <plans@dontdieretired.com>", REMIND_REPLY: 'hello@dontdieretired.com', RESEND_API_KEY: 'k', REMINDERS_LIVE: '0', REMINDERS_TRY_TO: ROBIN, ...o });
  const post = (e, route, body, h = {}) => W.handle(new Request(API + route, {
    method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.1', ...h }, body: JSON.stringify(body),
  }), e);
  const me = async (e, who) => (await (await W.handle(new Request(API + '/auth/me', { headers: { cookie: who.cookie } }), e)).json());
  const signIn = async (e, email) => {
    await post(e, '/auth/start', { email });
    const tok = mails[mails.length - 1].text.match(/#t=([A-Za-z0-9_-]{43})/)[1];
    const r = await post(e, '/auth/verify', { token: tok });
    const c = (r.headers.get('set-cookie') || '').match(new RegExp(W.COOKIE + '=([^;]*)'))[1];
    mails.length = 0;
    return { cookie: `${W.COOKIE}=${c}`, id: (await r.json()).account, email };
  };
  const TODAY = F.ukToday();
  const later = (d, k) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + k); return x.toISOString().slice(0, 10); };
  // a plan whose first step falls on a day we choose to run on
  const bee = byId['take-up-beekeeping'];
  const beeItem = { id: bee.id, cid: bee.id, status: 'planned', added: TODAY, updated_at: new Date().toISOString(), pos: 0, plan_made: TODAY, month: later(TODAY, 150).slice(0, 7) };
  const S = Object.assign({}, published, { training: TRAINING });
  const firstDay = P.combine([{ id: bee.id, title: bee.title, item: beeItem, activity: bee }], S, { today: TODAY }).steps.filter(s => s.strand !== 'day' && !s.week)[0].date;
  const morning = d => new Date(d + 'T09:30:00Z');   // 09:30 or 10:30 in the UK
  const listWith = items => { const d = L.empty(); items.forEach(i => d.items.push(Object.assign({}, i))); return L.clean(d); };
  const sync = (e, who, list) => post(e, '/list/sync', { list, fields: L.FIELDS }, { cookie: who.cookie });
  const turnOn = (e, who, steps = true, weekly = false) => post(e, '/remind/set', { steps, weekly }, { cookie: who.cookie });

  await t('mail(): nothing to say, no email; every line from the step or fixed wording; dates only when checked recently', () => {
    assert.strictEqual(R.mail({ deadlines: [], first: [], week: [] }, { stop: API + '/remind/stop/x', email: ROBIN }), null);
    const st = { text: 'Enter the ballot', why: 'Places go fast.', links: [{ label: 'Ballot page', url: 'https://example.org/ballot', region: 'uk' }, { label: 'Bad', url: 'javascript:alert(1)' }, { label: 'Plain', url: 'http://example.org/' }] };
    const base = { pid: 'x', title: 'Run <b>far</b>', step: st, days: 14, on: '2027-04-03', month: '', checked: '2026-12-01', url: 'https://example.org/dates', stale: false };
    const m = R.mail({ deadlines: [base], first: [], week: [] }, { site: SITE, stop: API + '/remind/stop/TOKEN', email: ROBIN });
    assert.strictEqual(m.subject, 'Coming up: Run <b>far</b>');
    assert.ok(m.text.includes('In 14 days: Saturday 3 April 2027.') && m.text.includes('checked on 1 December 2026') && m.text.includes('https://example.org/dates'));
    assert.ok(m.html.includes('Run &lt;b&gt;far&lt;/b&gt;') && !m.html.includes('<b>far'), 'titles are escaped');
    assert.ok(m.text.includes('Stop these emails: ' + API + '/remind/stop/TOKEN') && m.html.includes('href="' + API + '/remind/stop/TOKEN"'));
    assert.ok(m.text.includes(ROBIN) && m.text.includes(SITE + '/account/') && m.text.includes(SITE + '/my-year/'));
    const old = R.mail({ deadlines: [Object.assign({}, base, { stale: true, checked: '2026-01-05' })], first: [], week: [] }, { site: SITE, stop: 's', email: ROBIN });
    assert.ok(!old.text.includes('3 April') && !old.text.includes('In 14 days') && old.text.includes('check the dates on the organiser\'s page') && old.text.includes('5 January 2026'));
    const none = R.mail({ deadlines: [Object.assign({}, base, { checked: '' })], first: [], week: [] }, { site: SITE, stop: 's', email: ROBIN });
    assert.ok(!none.text.includes('3 April') && none.text.includes('Check the dates on the organiser\'s page'));
    const mo = R.mail({ deadlines: [Object.assign({}, base, { month: '2027-04', on: '2027-04-01', days: 3 })], first: [], week: [] }, { site: SITE, stop: 's', email: ROBIN });
    assert.ok(mo.text.includes('Some time in April 2027 (the organiser has not given the day yet)') && !mo.text.includes('1 April'));
    const f = R.mail({ deadlines: [], first: [{ pid: 'x', title: 'Beekeeping', step: st }], week: [] }, { site: SITE, stop: 's', email: ROBIN });
    assert.strictEqual(f.subject, 'Today: a first step for Beekeeping');
    assert.ok(f.text.includes('Beekeeping: Enter the ballot') && f.text.includes('Why now: Places go fast.') && f.text.includes('Ballot page (UK): https://example.org/ballot'));
    assert.ok(!f.text.includes('javascript:') && !f.html.includes('javascript:') && !f.text.includes('http://example.org'), 'only https links');
    const w = R.mail({ deadlines: [], first: [], week: [{ pid: 'x', title: 'Paint the shed', kind: 'day', date: '2027-01-06', label: '6 January 2027', by_month: false, step: null, more: 0 }] }, { site: SITE, stop: 's', email: ROBIN });
    assert.strictEqual(w.subject, 'Your week ahead'); assert.ok(w.text.includes('Wednesday 6 January 2027: Paint the shed: the day itself'));
  });

  await t('the account page: only trial addresses see reminders before Robin switches them on; consent kept; both off deletes the row', async () => {
    const e = env(), robin = await signIn(e, ROBIN), other = await signIn(e, OTHER);
    assert.deepStrictEqual((await me(e, robin)).remind, { ready: true, open: true, plus: true, steps: false, weekly: false, sent: null, watch: false, told: [] });
    assert.strictEqual((await me(e, other)).remind.ready, false, 'not shown to anyone else');
    const no = await turnOn(e, other); assert.strictEqual(no.status, 403); assert.strictEqual((await no.json()).error, 'not open');
    assert.strictEqual((await turnOn(e, other, false, false)).status, 200, 'turning off always works');
    for (const bad of [{ steps: 'yes', weekly: false }, { steps: true }, { steps: true, weekly: false, email: 'x@y.z' }]) assert.strictEqual((await post(e, '/remind/set', bad, { cookie: robin.cookie })).status, 400);
    assert.strictEqual((await post(e, '/remind/set', { steps: true, weekly: true })).status, 401, 'signed in only');
    assert.strictEqual((await W.handle(new Request(API + '/remind/set', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json', cookie: robin.cookie }, body: '{"steps":true,"weekly":true}' }), e)).status, 403, 'our pages only');
    const r = await turnOn(e, robin, true, true); assert.deepStrictEqual(await r.json(), { ok: true, steps: true, weekly: true });
    const row = e.DB.raw.prepare('SELECT * FROM reminders WHERE user_id = ?').get(robin.id);
    assert.ok(row.consent === R.CONSENT && row.consent_at > 0 && /^[0-9a-f]{64}$/.test(row.unsub) && row.gen.length >= 32);
    await turnOn(e, robin, false, true);
    const row2 = e.DB.raw.prepare('SELECT * FROM reminders WHERE user_id = ?').get(robin.id);
    assert.ok(row2.steps === 0 && row2.weekly === 1 && row2.unsub === row.unsub, 'a change keeps the stop link');
    assert.strictEqual((await turnOn(e, robin, false, false)).status, 200);
    assert.strictEqual(e.DB.raw.prepare('SELECT COUNT(*) AS c FROM reminders').get().c, 0);
    // live: everyone; no email sender: nobody
    const live = env({ REMINDERS_LIVE: '1', REMINDERS_TRY_TO: ' ' }), o2 = await signIn(live, OTHER);
    assert.strictEqual((await me(live, o2)).remind.ready, true);
    const nokey = env(); const r3 = await signIn(nokey, ROBIN); nokey.RESEND_API_KEY = '';
    assert.strictEqual((await me(nokey, r3)).remind.ready, false);
    assert.strictEqual(mails.length, 0, 'nothing sent by any of this');
  });

  await t('Plus only, once the paywall is on: a member may turn reminders on; an account without Plus may not, and gets none', async () => {
    const e = env({ PLUS_PAYWALL: '1', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x' }), robin = await signIn(e, ROBIN);
    assert.strictEqual((await me(e, robin)).remind.ready, false);
    assert.strictEqual((await turnOn(e, robin)).status, 403);
    e.DB.raw.prepare(`INSERT INTO memberships (subscription, user_id, status, plan, period_end, cancel_at_end, updated, mode) VALUES ('sub_1', ?, 'active', 'year', ?, 0, 0, 'test')`).run(robin.id, Math.floor(Date.now() / 1000) + 86400 * 300);
    assert.strictEqual((await me(e, robin)).remind.ready, true);
    assert.strictEqual((await sync(e, robin, listWith([beeItem]))).status, 200);
    assert.strictEqual((await turnOn(e, robin)).status, 200);
    // membership ends: the day's run sends nothing
    e.DB.raw.prepare(`UPDATE memberships SET status = 'canceled'`).run();
    const res = await R.run(e, morning(firstDay));
    assert.deepStrictEqual(res, { looked: 1, sent: 0 }); assert.strictEqual(mails.length, 0);
  });

  await t('the daily run: a first step on its day, once a day, between 07:00 and noon UK, trial addresses only; headers to stop in one click', async () => {
    const e = env(), robin = await signIn(e, ROBIN), other = await signIn(e, OTHER);
    for (const who of [robin, other]) await sync(e, who, listWith([beeItem]));
    await turnOn(e, robin);
    // someone else's row (as if they had turned it on before, or once reminders were live): nothing goes to them
    e.DB.raw.prepare(`INSERT INTO reminders (user_id, steps, weekly, consent, consent_at, gen, unsub) VALUES (?, 1, 1, 'r1', 0, 'g', 'u')`).run(other.id);
    assert.deepStrictEqual(await R.run(e, new Date(firstDay + 'T05:30:00Z')), { looked: 0, sent: 0 }, 'before 07:00 UK: nothing');
    assert.deepStrictEqual(await R.run(e, new Date(firstDay + 'T13:00:00Z')), { looked: 0, sent: 0 }, 'after noon UK: nothing');
    const r1 = await R.run(e, morning(firstDay));
    assert.deepStrictEqual(r1, { looked: 1, sent: 1 });
    assert.strictEqual(mails.length, 1);
    const m = mails[0];
    assert.deepStrictEqual(m.to, [ROBIN]); assert.strictEqual(m.from, "Don't Die Retired <plans@dontdieretired.com>"); assert.strictEqual(m.reply_to, 'hello@dontdieretired.com');
    assert.ok(m.subject === 'Today: a first step for ' + bee.title, m.subject);
    const stop = /<(https:\/\/api\.dontdieretired\.com\/remind\/stop\/([A-Za-z0-9_-]{43}))>/.exec(m.headers['List-Unsubscribe']);
    assert.ok(stop && m.headers['List-Unsubscribe-Post'] === 'List-Unsubscribe=One-Click' && m.text.includes(stop[1]) && m.html.includes(stop[1]));
    assert.ok(!stop[1].includes(robin.id) && !stop[1].includes('robin'), 'nothing personal in the link');
    const firstStep = bee.start[0];
    assert.ok(m.text.includes(firstStep), 'the activity\'s own first step');
    assert.deepStrictEqual(await R.run(e, morning(firstDay)), { looked: 0, sent: 0 }, 'once a day');
    assert.strictEqual(mails.length, 1);
    assert.strictEqual((await me(e, robin)).remind.sent, firstDay);
    // the next day: nothing due, nothing sent (but the account is looked at)
    assert.deepStrictEqual(await R.run(e, morning(later(firstDay, 1))), { looked: 1, sent: 0 });
    assert.strictEqual(mails.length, 1);
    // live: everyone who turned it on
    const e2 = env({ REMINDERS_LIVE: '1', REMINDERS_TRY_TO: '' }), o2 = await signIn(e2, OTHER);
    await sync(e2, o2, listWith([beeItem])); await turnOn(e2, o2);
    assert.deepStrictEqual(await R.run(e2, morning(firstDay)), { looked: 1, sent: 1 }); assert.deepStrictEqual(mails[mails.length - 1].to, [OTHER]);
    // not live and no trial address, or no email sender: the run does nothing at all
    const e3 = env({ REMINDERS_TRY_TO: '' }); assert.deepStrictEqual(await R.run(e3, morning(firstDay)), { looked: 0, sent: 0 });
  });

  await t('§6x row 17: the morning after a plan\'s day, "Did it happen?", once, only with the r2 wording agreed, never once marked done', async () => {
    const e = env(), robin = await signIn(e, ROBIN);
    const dayPlan = Object.assign({}, beeItem, { month: '', date: later(TODAY, 40) });
    await sync(e, robin, listWith([dayPlan]));
    await turnOn(e, robin);
    assert.strictEqual(e.DB.raw.prepare(`SELECT consent FROM reminders`).get().consent, 'r3');
    const after = later(dayPlan.date, 1);
    mails.length = 0;
    assert.deepStrictEqual(await R.run(e, morning(after)), { looked: 1, sent: 1 });
    const m = mails[0];
    assert.strictEqual(m.subject, 'Did it happen? ' + bee.title);
    assert.ok(m.text.includes('if it happened, mark it done in My year') && m.text.includes(SITE + '/list/' + bee.id + '/'), 'the activity page for carrying on');
    assert.ok(!/amazon|tag=/.test(m.text + m.html), 'no affiliate links');
    // the next morning: not again
    assert.deepStrictEqual(await R.run(e, morning(later(after, 1))), { looked: 1, sent: 0 });
    // agreed to the r1 wording only: no "Did it happen?"
    e.DB.raw.prepare(`UPDATE reminders SET consent = 'r1', last_day = NULL, sent_day = NULL`).run();
    mails.length = 0;
    assert.deepStrictEqual(await R.run(e, morning(after)), { looked: 1, sent: 0 });
    // marked done: nothing
    e.DB.raw.prepare(`UPDATE reminders SET consent = 'r2', last_day = NULL, sent_day = NULL`).run();
    await sync(e, robin, listWith([Object.assign({}, dayPlan, { status: 'done', done_on: dayPlan.date, updated_at: new Date(Date.now() + 5000).toISOString() })]));
    assert.deepStrictEqual(await R.run(e, morning(after)), { looked: 1, sent: 0 });
    // a month plan: the 1st of the next month
    const mo = R.mail({ deadlines: [], first: [], week: [], after: [{ pid: 'x', title: 'Paint\r\nthe shed', label: 'May 2027', cid: '' }] }, { site: SITE, stop: 's', email: ROBIN });
    assert.ok(mo.subject === 'Did it happen? Paint the shed' && !mo.text.includes('carry on'), 'the reader\'s own thing: no activity page; one line');
  });

  await t('the daily run: a failed send is not retried that day; the site unreachable sends nothing; a list with nothing dated sends nothing', async () => {
    const e = env(), robin = await signIn(e, ROBIN);
    await sync(e, robin, listWith([beeItem])); await turnOn(e, robin);
    site.down = true;
    assert.deepStrictEqual(await R.run(e, morning(firstDay)), { looked: 1, sent: 0 }); assert.strictEqual(mails.length, 0);
    site.down = false; F.forgetData();
    e.DB.raw.prepare('UPDATE reminders SET last_day = NULL').run();
    resendOk = false;
    assert.deepStrictEqual(await R.run(e, morning(firstDay)), { looked: 1, sent: 0 });
    assert.strictEqual((await me(e, robin)).remind.sent, null);
    resendOk = true; mails.length = 0;
    assert.deepStrictEqual(await R.run(e, morning(firstDay)), { looked: 0, sent: 0 }, 'not again the same day');
    const e2 = env(), r2 = await signIn(e2, ROBIN);
    await sync(e2, r2, listWith([{ id: 'want-1', cid: bee.id, status: 'want', added: TODAY, pos: 0 }])); await turnOn(e2, r2, true, true);
    assert.deepStrictEqual(await R.run(e2, morning(firstDay)), { looked: 1, sent: 0 });
  });

  await t('the stop link: opening it changes nothing; its button, or a mail app\'s one-click POST, turns everything off; unknown links say so', async () => {
    const e = env(), robin = await signIn(e, ROBIN);
    await sync(e, robin, listWith([beeItem])); await turnOn(e, robin, true, true);
    await R.run(e, morning(firstDay));
    const url = /<([^>]+)>/.exec(mails[0].headers['List-Unsubscribe'])[1];
    const g = await W.handle(new Request(url, { headers: { 'cf-connecting-ip': '198.51.100.7' } }), e);
    assert.strictEqual(g.status, 200); const html = await g.text();
    assert.ok(html.includes('<form method="post">') && html.includes('Stop plan reminders') && g.headers.get('content-security-policy').includes("default-src 'none'"));
    assert.strictEqual((await me(e, robin)).remind.steps, true, 'a GET never stops anything');
    // one-click from the mail provider: form body, no origin, no cookie
    const p = await W.handle(new Request(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' }), e);
    assert.strictEqual(p.status, 200); assert.ok((await p.text()).includes('Plan reminders are off'));
    assert.deepStrictEqual((await me(e, robin)).remind, { ready: true, open: true, plus: true, steps: false, weekly: false, sent: null, watch: false, told: [] });
    const again = await W.handle(new Request(url, { method: 'POST' }), e);
    assert.strictEqual(again.status, 404);
    assert.strictEqual((await W.handle(new Request(API + '/remind/stop/short'), e)).status, 404);
    // too many unknown links from one network
    let last; for (let i = 0; i < 32; i++) last = await W.handle(new Request(API + '/remind/stop/' + 'A'.repeat(42) + 'B', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), e);
    assert.strictEqual(last.status, 429);
    // turning on again makes a new stop link; the old one stays dead
    await turnOn(e, robin);
    assert.strictEqual((await W.handle(new Request(url, { method: 'POST' }), e)).status, 404);
  });

  await t('send me today\'s email now: to the member\'s own address only, today\'s reminders with the week ahead, limited', async () => {
    const e = env(), robin = await signIn(e, ROBIN), other = await signIn(e, OTHER);
    assert.strictEqual((await post(e, '/remind/try', {}, { cookie: robin.cookie })).status, 409, 'turned off: nothing');
    assert.strictEqual((await post(e, '/remind/try', {}, { cookie: other.cookie })).status, 403, 'not open to others');
    const own = { id: 'own-1', title: 'Paint the shed', status: 'planned', added: TODAY, updated_at: new Date().toISOString(), pos: 1, date: later(TODAY, 2) };
    await sync(e, robin, listWith([own])); await turnOn(e, robin, false, true);
    const r = await post(e, '/remind/try', {}, { cookie: robin.cookie });
    assert.deepStrictEqual(await r.json(), { ok: true });
    assert.strictEqual(mails.length, 1); assert.deepStrictEqual(mails[0].to, [ROBIN]);
    assert.ok(mails[0].text.includes('Paint the shed: the day itself') && mails[0].subject === 'Your week ahead');
    // it was today's email: the morning run does not send it again
    assert.strictEqual((await me(e, robin)).remind.sent, TODAY);
    assert.deepStrictEqual(await R.run(e, morning(TODAY)), { looked: 0, sent: 0 });
    await post(e, '/remind/try', {}, { cookie: robin.cookie }); await post(e, '/remind/try', {}, { cookie: robin.cookie });
    assert.strictEqual((await post(e, '/remind/try', {}, { cookie: robin.cookie })).status, 429);
    // nothing due: nothing sent, and the page is told so
    const e2 = env(), r2 = await signIn(e2, ROBIN);
    await sync(e2, r2, listWith([Object.assign({}, own, { date: later(TODAY, 40) })])); await turnOn(e2, r2, true, true);
    mails.length = 0;
    assert.deepStrictEqual(await (await post(e2, '/remind/try', {}, { cookie: r2.cookie })).json(), { ok: true, empty: true });
    assert.strictEqual(mails.length, 0);
  });

  await t('deleting the account deletes its reminders; the hourly tidy removes any left without an account', async () => {
    const e = env(), robin = await signIn(e, ROBIN);
    await turnOn(e, robin);
    assert.strictEqual((await post(e, '/auth/delete', { confirm: true }, { cookie: robin.cookie })).status, 200);
    assert.strictEqual(e.DB.raw.prepare('SELECT COUNT(*) AS c FROM reminders').get().c, 0);
    e.DB.raw.prepare(`INSERT INTO reminders (user_id, steps, weekly, consent, consent_at, gen, unsub) VALUES ('gone', 1, 0, 'r1', 0, 'g', 'u')`).run();
    await W.tidy(e);
    assert.strictEqual(e.DB.raw.prepare('SELECT COUNT(*) AS c FROM reminders').get().c, 0);
  });

  await t('review: a changed SALT gives new emails a stop link that works; one-line titles; stale dates never shown in the week note; others not looked at before going live', async () => {
    const e = env(), robin = await signIn(e, ROBIN);
    await sync(e, robin, listWith([beeItem])); await turnOn(e, robin);
    e.SALT = 'a-different-salt-9876543210';
    await R.run(e, morning(firstDay));
    const url = /<([^>]+)>/.exec(mails[mails.length - 1].headers['List-Unsubscribe'])[1];
    assert.strictEqual((await W.handle(new Request(url, { method: 'POST' }), e)).status, 200, 'the new link works');
    const st = { text: 'Line one\nSubject: x\tz', why: '', links: [] };
    const m = R.mail({ deadlines: [], first: [{ pid: 'x', title: 'A\r\nBcc: someone', step: st }], week: [] }, { site: SITE, stop: 's', email: ROBIN });
    assert.ok(!/[\r\n\t]/.test(m.subject) && m.text.includes('A Bcc: someone: Line one Subject: x z'));
    const w = R.mail({ deadlines: [], first: [], week: [{ pid: 'x', title: 'Big race', kind: 'due', date: '2027-01-06', label: '', by_month: false, step: { text: 'Big race: ballot opens (some time in January 2027)' }, more: 0, stale: true, url: 'https://example.org/e' }] }, { site: SITE, stop: 's', email: ROBIN });
    assert.ok(!w.text.includes('January') && !w.text.includes('6 January') && w.text.includes('https://example.org/e'));
    const md = R.mail({ deadlines: [{ pid: 'x', title: 'Big race', step: { text: 'Big race: ballot (some time in April 2027: the organiser has not given the day yet)' }, days: 14, on: '2027-04-01', month: '2027-04', checked: '2026-01-01', url: 'https://example.org/e', stale: true }], first: [], week: [] }, { site: SITE, stop: 's', email: ROBIN });
    assert.ok(!md.text.includes('April'), 'a stale month is not named');
    // a member who is not a trial address is never looked at before reminders go live
    const e2 = env(), o = await signIn(e2, OTHER);
    e2.DB.raw.prepare(`INSERT INTO reminders (user_id, steps, weekly, consent, consent_at, gen, unsub) VALUES (?, 1, 1, 'r1', 0, 'g', 'u')`).run(o.id);
    assert.deepStrictEqual(await R.run(e2, morning(firstDay)), { looked: 0, sent: 0 });
    assert.strictEqual(e2.DB.raw.prepare('SELECT last_day FROM reminders').get().last_day, null);
    assert.deepStrictEqual((await me(e2, o)).remind, { ready: false, open: false, plus: true, steps: true, weekly: true, sent: null, watch: false, told: [] });
  });
  await t('§6x row 19: a watch is told once when dates checked since asking appear; only with r3 wording and dates on; kept tidy; gone with reminders', async () => {
    // the site's data with one activity's dates checked today (so the test does not age) and a far next date
    const gnr = JSON.parse(JSON.stringify(byId['run-great-north-run']));
    const next = later(TODAY, 200);
    gnr.dates.next = next; gnr.dates.next_src = { label: 'Organiser', url: 'https://example.org/gnr', checked: TODAY }; gnr.dates.book = null;
    const pub = JSON.parse(site.body); pub.activities = pub.activities.map(a => (a.id === gnr.id ? gnr : a));
    const keep = site.body; site.body = JSON.stringify(pub);
    try {
      const e = env(), robin = await signIn(e, ROBIN);
      const yday = later(TODAY, -1);
      const watching = { id: gnr.id, cid: gnr.id, status: 'want', added_at: new Date().toISOString(), updated_at: new Date().toISOString(), pos: 0, watch: { on: yday, race: '', known: [] } };
      await sync(e, robin, listWith([watching]));
      await turnOn(e, robin, true, false);
      assert.strictEqual((await me(e, robin)).remind.watch, true);
      mails.length = 0;
      assert.deepStrictEqual(await R.run(e, morning(TODAY)), { looked: 1, sent: 1 });
      const m = mails[0];
      assert.strictEqual(m.subject, 'Dates are out: ' + gnr.title);
      assert.ok(m.text.includes('The next date, ' + new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(new Date(next + 'T00:00:00Z'))) && m.text.includes(gnr.dates.note) && m.text.includes('https://example.org/gnr'));
      assert.ok(m.text.includes('We will not email you about this watch again') && m.text.includes(SITE + '/list/' + gnr.id + '/#plan'));
      assert.ok(!/amazon|tag=/.test(m.text + m.html), 'no affiliate links');
      assert.strictEqual(e.DB.raw.prepare('SELECT wkey FROM watch_told').get().wkey, gnr.id + '||' + yday);
      assert.deepStrictEqual((await me(e, robin)).remind.told, [{ k: gnr.id + '||' + yday, day: TODAY }], 'the pages can say when it was told');
      // the next morning: not again
      assert.deepStrictEqual(await R.run(e, morning(later(TODAY, 1))), { looked: 1, sent: 0 });
      // the date was already on show when they asked: nothing
      const e2 = env(), r2 = await signIn(e2, ROBIN);
      await sync(e2, r2, listWith([Object.assign({}, watching, { watch: { on: yday, race: '', known: [next] } })])); await turnOn(e2, r2);
      assert.deepStrictEqual(await R.run(e2, morning(TODAY)), { looked: 1, sent: 0 });
      // a failed send: the note is taken back, so it is told the next day
      const e5 = env(), r5 = await signIn(e5, ROBIN);
      await sync(e5, r5, listWith([watching])); await turnOn(e5, r5);
      resendOk = false;
      assert.deepStrictEqual(await R.run(e5, morning(TODAY)), { looked: 1, sent: 0 });
      assert.strictEqual(e5.DB.raw.prepare('SELECT COUNT(*) AS c FROM watch_told').get().c, 0);
      resendOk = true;
      assert.deepStrictEqual(await R.run(e5, morning(later(TODAY, 1))), { looked: 1, sent: 1 });
      // the r2 wording, or only the week ahead on: no watch emails
      const e4 = env(), r4 = await signIn(e4, ROBIN);
      await sync(e4, r4, listWith([watching])); await turnOn(e4, r4, false, true);
      assert.strictEqual((await me(e4, r4)).remind.watch, false);
      assert.deepStrictEqual(await R.run(e4, morning(TODAY)), { looked: 1, sent: 0 });
      await turnOn(e4, r4, true, false); e4.DB.raw.prepare(`UPDATE reminders SET consent = 'r2', last_day = NULL`).run();
      assert.strictEqual((await me(e4, r4)).remind.watch, false);
      assert.deepStrictEqual(await R.run(e4, morning(TODAY)), { looked: 1, sent: 0 });
      // watch stopped and asked again: a new key; the old row is tidied when the account is next looked at
      await sync(e, robin, listWith([Object.assign({}, watching, { updated_at: new Date(Date.now() + 5000).toISOString(), watch: { on: TODAY, race: '', known: [] } })]));
      e.DB.raw.prepare('UPDATE reminders SET last_day = NULL').run(); mails.length = 0;
      assert.deepStrictEqual(await R.run(e, morning(later(TODAY, 2))), { looked: 1, sent: 1 });
      assert.deepStrictEqual(e.DB.raw.prepare('SELECT wkey FROM watch_told').all().map(x => x.wkey), [gnr.id + '||' + TODAY]);
      // turning reminders off, the stop link, or deleting the account removes the record
      await turnOn(e, robin, false, false);
      assert.strictEqual(e.DB.raw.prepare('SELECT COUNT(*) AS c FROM watch_told').get().c, 0);
      e.DB.raw.prepare(`INSERT INTO watch_told (user_id, wkey, day) VALUES (?, 'x||2026-01-01', '2026-01-01'), ('gone', 'y||2026-01-01', '2026-01-01')`).run(robin.id);
      await W.tidy(e); assert.strictEqual(e.DB.raw.prepare('SELECT COUNT(*) AS c FROM watch_told').get().c, 0, 'tidy: no reminders, no told notes');
      assert.strictEqual((await post(e, '/auth/delete', { confirm: true }, { cookie: robin.cookie })).status, 200);
      assert.strictEqual(e.DB.raw.prepare('SELECT COUNT(*) AS c FROM watch_told').get().c, 0);
    } finally { site.body = keep; }
  });
  console.log(n + ' reminder tests passed');
})().catch(e => { console.error(e); process.exit(1); });

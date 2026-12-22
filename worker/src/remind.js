// §6x rows 8-9 (20 Dec 2026): email reminders for Planner Plus members (Robin, 17 Dec 2026).
//
// Opt-in only, on the account page: (1) an organiser's entry or booking date 14 days and 3 days before it, and each plan's
// first step on its own day; (2) a Monday note of the week ahead. What is due is worked out by the browser's own planner
// (static/planner.js → DDRPlan.reminders(), tested in tools/test_planner.js), from the plans kept on the account, so an
// email can never say something My year does not. Every email has a stop link (one press on our page) and the
// List-Unsubscribe headers that let mail apps stop them in one click (RFC 8058); either turns both kinds off.
//
// Nothing is sent until Robin has tried it: the Worker sends only when REMINDERS_LIVE is "1" (set by the deploy from the
// repository variable PLUS_REMINDERS=live), or to the addresses in the Worker secret REMINDERS_TRY_TO (Robin's own, from
// the repository secret of the same name). Until then the account page shows the section only to those addresses.
//
// The daily run: the hourly cron (index.js) calls run() between 07:00 and 11:59 UK time; each account is looked at once a
// day (claimed before anything is sent, so a run that overlaps another can never send twice), at most BATCH an hour.
// Plus only (the same rule as the calendar feed: feed.js → feedOk), checked on the day.
//
// Nothing personal in any URL: the stop link carries 43 random-looking characters (an HMAC of a random value with SALT).
import DDRList from '../../static/list-store.js';
import DDRPlan from '../../static/planner.js';
import * as Feed from './feed.js';

export const CONSENT = 'r3';   // raise when the wording on the account page (templates/account.html → data-acct-remind) changes
// r2 (21 Dec 2026, §6x row 17): "Dates and first steps" also covers a note the morning after a plan's day. Members who
// agreed to r1 wording are not sent that note until they save their choices again (they then see the new wording).
export const AFTER_FROM = 'r2';
// r3 (22 Dec 2026, §6x row 19): "Dates and first steps" also covers dates coming out for things the member asked us to
// watch. Members who agreed to earlier wording are not sent those until they save their choices again.
export const WATCH_FROM = 'r3';
export const WATCH_MAX = 40;   // watches looked at per account per day (a list could hold more; the oldest asked first)
const consentNo = v => { const m = /^r(\d+)$/.exec(String(v || '')); return m ? +m[1] : 0; };   // review: r10 is after r2
export const BATCH = 60;       // accounts looked at per hourly run (five runs a day: up to 300 accounts; raise with care)
export const HOURS = [7, 12];  // UK hours: from 07:00, before 12:00
const LIMIT_SET_HOUR = 30, LIMIT_TRY_HOUR = 3, LIMIT_STOP_MISS_HOUR = 30;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const now = () => Math.floor(Date.now() / 1000);

function b64url(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
async function sha256(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
async function stopToken(env, userId, gen) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SALT), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('remind-stop|' + userId + '|' + gen))));
}
const api = env => String(env.API_ORIGIN || 'https://api.dontdieretired.com').replace(/\/$/, '');
export function ukHour(at = new Date()) {
  return +new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hourCycle: 'h23' }).format(at);
}

// May this address be sent reminders? Everyone once Robin has switched them on; before that, only the trial addresses.
export function tryList(env) { return String(env.REMINDERS_TRY_TO || '').split(/[\s,;]+/).map(s => s.trim().toLowerCase()).filter(Boolean); }
const isLocal = o => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o || '');
const devMail = env => env.DEV_MAIL === '1' && isLocal(env.SITE_ORIGIN);
export function sendable(env, email) {
  if (!env.RESEND_API_KEY && !devMail(env)) return false;
  return env.REMINDERS_LIVE === '1' || tryList(env).includes(String(email || '').toLowerCase());
}

// ---- the email ----
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plainLine = s => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();   // one line: no breaks or tabs (review)
const httpsOnly = u => (/^https:\/\/[^\s<>"]+$/.test(String(u || '')) ? String(u) : '');
const dayName = s => new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(new Date(s + 'T00:00:00Z'));
const fullDate = s => dayName(s) + ' ' + DDRPlan.longDate(s);
const LINKS = 3;   // links shown with a step (never affiliate ones: an email carries none)

/* mail(r, { site, stop, email, today }) → { subject, text, html } or null when there is nothing to say.   PURE.
   r is DDRPlan.reminders()'s answer. Every line about a plan is the step's own words (text, why, links) or the fixed
   wording here; dates are shown only when the day we checked them is recent (r.deadlines[i].stale is false). */
export function mail(r, o) {
  const site = String(o.site || 'https://dontdieretired.com').replace(/\/$/, '');
  const D = r.deadlines || [], F = r.first || [], W = r.week || [], A = r.after || [], Wt = r.watch || [];
  if (!D.length && !F.length && !W.length && !A.length && !Wt.length) return null;
  const T = [], H = [];
  const para = (t, h) => { T.push(t, ''); H.push('<p style="margin:0 0 14px">' + (h == null ? esc(t) : h) + '</p>'); };
  const head = t => { T.push(t.toUpperCase(), ''); H.push('<h2 style="font-size:20px;margin:26px 0 10px">' + esc(t) + '</h2>'); };
  const link = (label, url) => { const u = httpsOnly(url); return u ? { t: label + ': ' + u, h: '<a href="' + esc(u) + '">' + esc(label) + '</a>' } : null; };
  para('Hello,');
  para(Wt.length && !D.length && !F.length && !A.length && !W.length ? 'Dates are out for something you asked us to watch.'
    : W.length && !D.length && !F.length && !A.length ? "Here is your week ahead, from the plans in My year." : 'A reminder from the plans in My year.');
  // §6x row 19: dates out for a watched activity or race. Every line is the sourced data's own words, the date, the day we
  // checked it and the organiser's page; told once per watch (the caller records it).
  if (Wt.length) {
    head('Dates are out');
    Wt.forEach(x => {
      const name = plainLine(x.race_name ? x.race_name + ' (' + x.title + ')' : x.title);
      para(name + ': you asked us on ' + DDRPlan.longDate(x.on) + ' to tell you when dates were out. Here is what the organiser\'s page showed when we checked.',
        '<strong>' + esc(name) + '</strong>: you asked us on ' + esc(DDRPlan.longDate(x.on)) + ' to tell you when dates were out. Here is what the organiser\'s page showed when we checked.');
      (x.facts || []).forEach(f => {
        const when = f.on ? fullDate(f.on) : f.month ? 'Some time in ' + DDRPlan.monthYear(f.month) + ' (no day given yet)' : '';
        const lead = f.kind === 'next' ? 'The next date' : f.kind === 'book' ? 'Booking or ballot' : 'Entry';
        para(lead + (when ? ', ' + when : '') + ': ' + plainLine(f.text) + ' (checked ' + DDRPlan.longDate(f.checked) + ')');
        const org = link("The organiser's page", f.url); if (org) para(org.t, org.h);
      });
      para('Dates can change, so check the organiser\'s page before you enter or book. We will not email you about this watch again.');
      const pl = /^[a-z0-9-]{1,80}$/.test(x.cid || '') ? link('Plan it in My year', site + '/list/' + x.cid + '/' + (/^[a-z0-9-]{1,80}$/.test(x.race || '') ? '?race=' + x.race : '') + '#plan') : null;
      if (pl) para(pl.t, pl.h);
    });
  }
  if (A.length) {
    head('Did it happen?');
    A.forEach(a => {
      const t = plainLine(a.title), when = plainLine(a.label);
      para(t + (when ? ' (' + when + ')' : '') + ': if it happened, mark it done in My year. If it did not, pick a new day there.',
        '<strong>' + esc(t) + '</strong>' + (when ? ' (' + esc(when) + ')' : '') + ': if it happened, mark it done in My year. If it did not, pick a new day there.');
      const c = /^[a-z0-9-]{1,80}$/.test(a.cid || '') ? link('Liked it? More about it, and what to try next', site + '/list/' + a.cid + '/') : null;
      if (c) para(c.t, c.h);
    });
  }
  if (D.length) {
    head(D.length > 1 ? 'Dates coming up' : 'A date coming up');
    D.forEach(d => {
      // review: a stale month-only date's own text names the month, so it is not shown then
      const what = d.stale && d.month ? "an entry or booking date from the organiser's page" : plainLine(d.step.text), org = link("The organiser's page", d.url);
      para(plainLine(d.title) + ': ' + what, '<strong>' + esc(plainLine(d.title)) + '</strong>: ' + esc(what));
      let t;
      if (!d.checked) t = 'Check the dates on the organiser\'s page before you rely on them.';
      else if (d.stale) t = 'We last checked this date on ' + DDRPlan.longDate(d.checked || '') + ', more than two months ago, so check the dates on the organiser\'s page before you rely on them.';
      else if (d.month) t = 'Some time in ' + DDRPlan.monthYear(d.month) + ' (the organiser has not given the day yet), from about ' + (d.days === 14 ? 'two weeks' : 'three days') + ' from now. The organiser\'s page showed this when we checked on ' + DDRPlan.longDate(d.checked) + '; dates can change, so check before you enter.';
      else t = 'In ' + (d.days === 14 ? '14 days' : '3 days') + ': ' + fullDate(d.on) + '. That is what the organiser\'s page showed when we checked on ' + DDRPlan.longDate(d.checked) + '; dates can change, so check before you enter.';
      para(t);
      if (org) para(org.t, org.h);
    });
  }
  if (F.length) {
    head(F.length > 1 ? 'First steps for today' : 'A first step for today');
    F.forEach(f => {
      const s = f.step;
      para(plainLine(f.title) + ': ' + plainLine(s.text), '<strong>' + esc(plainLine(f.title)) + '</strong>: ' + esc(plainLine(s.text)));
      if (s.why) para('Why now: ' + plainLine(s.why));
      (s.links || []).filter(l => !l.aff).map(l => link(plainLine(l.label) + (l.region === 'uk' ? ' (UK)' : l.region === 'us' ? ' (US)' : ''), l.url)).filter(Boolean).slice(0, LINKS).forEach(x => para(x.t, x.h));
    });
  }
  if (W.length) {
    head('This week');
    W.forEach(w => {
      // review: an organiser's date we last checked over two months ago is not given here either, only where to check it
      const when = w.stale ? 'This week' : w.kind === 'day' && w.by_month ? 'This month' : fullDate(w.date);
      const what = w.kind === 'day' ? (w.label ? 'the day itself (' + plainLine(w.label) + ')' : 'the day itself')
        : w.stale ? "an entry or booking date from the organiser's page. We last checked it more than two months ago, so check the dates there: " + (httpsOnly(w.url) || "the organiser's page")
        : plainLine(w.step && w.step.text);
      const more = w.more ? ' (and ' + w.more + ' more step' + (w.more === 1 ? '' : 's') + ' this week)' : '';
      para(when + ': ' + plainLine(w.title) + ': ' + what + more, esc(when) + ': <strong>' + esc(plainLine(w.title)) + '</strong>: ' + esc(what) + esc(more));
    });
  }
  const my = site + '/my-year/';
  para('See your plans and tick steps off in My year: ' + my, 'See your plans and tick steps off in <a href="' + esc(my) + '">My year</a>.');
  const acc = site + '/account/';
  T.push('--', "You get this because you turned on plan reminders on your Don't Die Retired account (" + plainLine(o.email) + '). Change them on your account page: ' + acc,
    'Stop these emails: ' + o.stop, "Don't Die Retired · " + site);
  H.push('<hr style="border:0;border-top:1px solid #ddd;margin:28px 0 14px"><p style="margin:0 0 10px;font-size:14px;color:#555">You get this because you turned on plan reminders on your Don\'t Die Retired account (' + esc(plainLine(o.email)) + '). Change them on your <a href="' + esc(acc) + '">account page</a>, or <a href="' + esc(o.stop) + '">stop these emails</a>.</p>'
    + '<p style="margin:0;font-size:14px;color:#555">Don\'t Die Retired · <a href="' + esc(site) + '">dontdieretired.com</a></p>');
  const subject = Wt.length && !A.length && !D.length && !F.length ? (Wt.length > 1 ? 'Dates are out for things you are watching' : 'Dates are out: ' + plainLine(Wt[0].race_name || Wt[0].title))
    : A.length && !D.length && !F.length ? (A.length > 1 ? 'Did they happen? Your recent plans' : 'Did it happen? ' + plainLine(A[0].title)) : D.length ? (D.length > 1 ? 'Dates coming up in your plans' : 'Coming up: ' + plainLine(D[0].title))
    : F.length ? (F.length > 1 ? 'Today: first steps in your plans' : 'Today: a first step for ' + plainLine(F[0].title)) : 'Your week ahead';
  const html = '<!doctype html><html lang="en-GB"><body style="margin:0;padding:24px 16px;background:#fff;color:#1b1b1f;font:17px/1.5 Georgia,serif">'
    + '<div style="max-width:560px;margin:0 auto">' + H.join('') + '</div></body></html>';
  return { subject: subject.slice(0, 150), text: T.join('\n') + '\n', html };
}

// §6x row 19: the watches an email is about to tell, noted before it goes (review: a failed note after a send would mean
// the same news again tomorrow), and taken back if the email could not be sent
const markTold = (env, userId, keys, today) => env.DB.batch(keys.map(k => env.DB.prepare(`INSERT OR IGNORE INTO watch_told (user_id, wkey, day) VALUES (?, ?, ?)`).bind(userId, k, today)));
const unmarkTold = (env, userId, keys, today) => env.DB.batch(keys.map(k => env.DB.prepare(`DELETE FROM watch_told WHERE user_id = ? AND wkey = ? AND day = ?`).bind(userId, k, today)));
export const forgetTold = (env, userId) => env.DB.prepare(`DELETE FROM watch_told WHERE user_id = ?`).bind(userId);

async function sendMail(env, to, m, stop, again = true) {
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.REMIND_FROM || env.MAIL_FROM, to: [to], ...(env.REMIND_REPLY ? { reply_to: env.REMIND_REPLY } : {}),
        subject: m.subject, text: m.text, html: m.html,
        headers: { 'List-Unsubscribe': '<' + stop + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }),
    });
    // review: Resend limits how fast we may send; wait a little and try once more
    if (r.status === 429 && again) { await new Promise(res => setTimeout(res, 1200)); return sendMail(env, to, m, stop, false); }
    if (!r.ok) console.error('reminders: email not sent, status', r.status);
    return r.ok;
  } catch (e) { console.error('reminders: email not sent', e && e.message); return false; }
}

// What is due for one account today, and the email for it (null: nothing to say, or the plans could not be read).
async function build(env, row, today, opts = {}) {
  const l = await env.DB.prepare(`SELECT data FROM lists WHERE user_id = ?`).bind(row.user_id).first();
  let stored = null; if (l) { try { stored = JSON.parse(l.data); } catch { stored = null; } }
  const all = DDRList.live(DDRList.merge(stored, null)), items = all.filter(it => it.date || it.month);
  // §6x row 19: watches count only with "Dates and first steps" on and the r3 wording agreed
  const watching = row.steps && consentNo(row.consent) >= consentNo(WATCH_FROM)
    ? all.filter(it => it.watch).sort((a, b) => (a.watch.on < b.watch.on ? -1 : a.watch.on > b.watch.on ? 1 : 0)).slice(0, WATCH_MAX) : [];
  // review: the told notes for watches no longer on the list are dropped every time the account is looked at (all its
  // watches, whatever the consent, so turning dates off for a while never makes old news new again)
  const allKeys = new Set(all.filter(it => it.watch).map(it => it.cid + '|' + (it.watch.race || '') + '|' + it.watch.on));
  const toldRows = ((await env.DB.prepare(`SELECT wkey FROM watch_told WHERE user_id = ?`).bind(row.user_id).all()).results || []).map(x => x.wkey);
  const gone = toldRows.filter(k => !allKeys.has(k));
  if (gone.length) await env.DB.batch(gone.map(k => env.DB.prepare(`DELETE FROM watch_told WHERE user_id = ? AND wkey = ?`).bind(row.user_id, k)));
  if (!items.length && !watching.length) return { mail: null };
  const P = await Feed.plannerFor(env, items);
  const r = DDRPlan.reminders(items, P.settings, P.byId, { today, steps: !!row.steps, weekly: !!row.weekly, anyDay: !!opts.anyDay,
    after: !!row.steps && consentNo(row.consent) >= consentNo(AFTER_FROM) });
  // the watches with dates to tell, less those already told (watch_told)
  const told = new Set(toldRows);
  const fresh = DDRPlan.watched(watching, P.byId, { today }).filter(x => !told.has(x.key));
  r.watch = fresh;
  const tok = await stopToken(env, row.user_id, row.gen), stop = api(env) + '/remind/stop/' + tok;
  // review: if SALT has ever changed, the stop link worked out now differs from the one stored: store the new one, so the
  // link in this email works (links in older emails then lead to a page that says to use the account page)
  const hash = await sha256(tok);
  if (row.unsub !== hash) await env.DB.prepare(`UPDATE reminders SET unsub = ? WHERE user_id = ?`).bind(hash, row.user_id).run();
  return { mail: mail(r, { site: env.SITE_ORIGIN, stop, email: row.email, today }), stop, told: fresh.map(x => x.key) };
}

// ---- the daily run (from the hourly cron) ----
export async function run(env, at = new Date()) {
  const h = ukHour(at);
  if (h < HOURS[0] || h >= HOURS[1] || !env.DB || !env.SALT) return { looked: 0, sent: 0 };
  const live = env.REMINDERS_LIVE === '1', trial = tryList(env);
  if (!env.RESEND_API_KEY || (!live && !trial.length)) return { looked: 0, sent: 0 };
  const today = Feed.ukToday(at);
  // review: before going live, only the trial addresses' rows are looked at, so others never take up places in the batch
  const only = live ? '' : ' AND u.email IN (' + trial.map(() => '?').join(', ') + ')';
  const rows = (await env.DB.prepare(`SELECT r.user_id, r.steps, r.weekly, r.consent, r.gen, r.unsub, u.email FROM reminders r JOIN users u ON u.id = r.user_id
      WHERE (r.last_day IS NULL OR r.last_day < ?) AND (r.steps = 1 OR r.weekly = 1)${only} ORDER BY r.last_day LIMIT ?`).bind(today, ...(live ? [] : trial), BATCH).all()).results || [];
  let looked = 0, sent = 0;
  for (const row of rows) {
    // claim the account for today first: a second run at the same time finds it taken and sends nothing
    const c = await env.DB.prepare(`UPDATE reminders SET last_day = ? WHERE user_id = ? AND (last_day IS NULL OR last_day < ?) RETURNING user_id`).bind(today, row.user_id, today).first();
    if (!c) continue;
    looked++;
    if (!(live || trial.includes(String(row.email).toLowerCase()))) continue;
    if (!(await Feed.feedOk(env, row.user_id))) continue;   // Plus only, on the day
    let b;
    try { b = await build(env, row, today); } catch (e) { console.error('reminders: plans could not be read today', e && e.message); continue; }
    if (!b.mail) continue;
    if (b.told.length) { try { await markTold(env, row.user_id, b.told, today); } catch (e) { console.error('reminders: watch not noted, not sent', e && e.message); continue; } }
    if (await sendMail(env, row.email, b.mail, b.stop)) {
      sent++;
      await env.DB.prepare(`UPDATE reminders SET sent_day = ? WHERE user_id = ?`).bind(today, row.user_id).run();
    } else if (b.told.length) { try { await unmarkTold(env, row.user_id, b.told, today); } catch (e) { console.error('reminders: watch note not taken back', e && e.message); } }
  }
  return { looked, sent };
}

// ---- the account page ----
// for /auth/me: whether this account may turn reminders on, and what it has on. Never the stop link.
export async function state(env, s, plusOk) {
  const r = await env.DB.prepare(`SELECT steps, weekly, consent, sent_day FROM reminders WHERE user_id = ?`).bind(s.id).first();
  // §6x row 19 (review): the watches already told about, so the pages say "we emailed you on …" rather than promise again
  const told = r ? ((await env.DB.prepare(`SELECT wkey, day FROM watch_told WHERE user_id = ? ORDER BY day DESC LIMIT 50`).bind(s.id).all()).results || []).map(x => ({ k: x.wkey, day: x.day })) : [];
  // ready: may turn them on now; open: reminders are being sent to this address; plus: the account has Plus (review: the
  // page words each case on its own)
  const open = sendable(env, s.email);
  // watch: watches are emailed (dates and first steps on, with the r3 wording agreed: §6x row 19)
  return { ready: open && plusOk, open, plus: !!plusOk, steps: !!(r && r.steps), weekly: !!(r && r.weekly), sent: (r && r.sent_day) || null,
    watch: !!(r && r.steps) && consentNo(r.consent) >= consentNo(WATCH_FROM), told };
}

// POST /remind/set {steps: bool, weekly: bool}: the member's choice, with the consent wording's version and time
export async function set(env, s, body, h) {
  if (!body || typeof body.steps !== 'boolean' || typeof body.weekly !== 'boolean' || Object.keys(body).length !== 2) return h.json(env, { error: 'choice' }, 400);
  if (await h.over(env, 'remindset', s.id, LIMIT_SET_HOUR)) return h.json(env, { error: 'slow down' }, 429);
  if (!body.steps && !body.weekly) {
    await env.DB.batch([env.DB.prepare(`DELETE FROM reminders WHERE user_id = ?`).bind(s.id), forgetTold(env, s.id)]);
    return h.json(env, { ok: true, steps: false, weekly: false });
  }
  if (!sendable(env, s.email)) return h.json(env, { error: 'not open' }, 403);
  if (!(await Feed.feedOk(env, s.id))) return h.json(env, { error: 'plus' }, 403);
  const gen = b64url(crypto.getRandomValues(new Uint8Array(24)));
  const unsub = await sha256(await stopToken(env, s.id, gen));
  // a row is written only while the account exists; an existing row keeps its stop link (links in sent emails keep working)
  const r = await env.DB.prepare(`INSERT INTO reminders (user_id, steps, weekly, consent, consent_at, gen, unsub) SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)
      ON CONFLICT(user_id) DO UPDATE SET steps = excluded.steps, weekly = excluded.weekly, consent = excluded.consent, consent_at = excluded.consent_at RETURNING steps, weekly`)
    .bind(s.id, body.steps ? 1 : 0, body.weekly ? 1 : 0, CONSENT, now(), gen, unsub, s.id).first();
  if (!r) return h.json(env, { error: 'signed out' }, 401);
  return h.json(env, { ok: true, steps: !!r.steps, weekly: !!r.weekly });
}

// POST /remind/try: today's email, sent now to the member's own address, so they can see what they will get. Today's
// reminders as they stand, with the week ahead whatever the day. Nothing is sent when nothing is due.
export async function trial(env, s, h) {
  if (!sendable(env, s.email)) return h.json(env, { error: 'not open' }, 403);
  if (!(await Feed.feedOk(env, s.id))) return h.json(env, { error: 'plus' }, 403);
  const row = await env.DB.prepare(`SELECT user_id, steps, weekly, consent, gen, unsub FROM reminders WHERE user_id = ?`).bind(s.id).first();
  if (!row) return h.json(env, { error: 'off' }, 409);
  if (await h.over(env, 'remindtry', s.id, LIMIT_TRY_HOUR)) return h.json(env, { error: 'slow down' }, 429);
  let b;
  try { b = await build(env, Object.assign({}, row, { email: s.email }), Feed.ukToday(), { anyDay: true }); } catch (e) { return h.json(env, { error: 'busy' }, 503); }
  if (!b.mail) return h.json(env, { ok: true, empty: true });
  if (devMail(env)) return h.json(env, { ok: true, dev_mail: b.mail });
  const today = Feed.ukToday();
  if (b.told.length) { try { await markTold(env, s.id, b.told, today); } catch (e) { return h.json(env, { error: 'busy' }, 503); } }
  if (!(await sendMail(env, s.email, b.mail, b.stop))) { if (b.told.length) { try { await unmarkTold(env, s.id, b.told, today); } catch (e) { /* logged by D1 */ } } return h.json(env, { error: 'send' }, 502); }
  // review: this was today's email, so the morning run does not send it again (at most one a day)
  await env.DB.prepare(`UPDATE reminders SET last_day = ?, sent_day = ? WHERE user_id = ?`).bind(today, today, s.id).run();
  return h.json(env, { ok: true });
}

// GET /remind/stop/<token>: a page with one button; POST (that button, or a mail app's one-click unsubscribe): both kinds
// off. GET never changes anything, so a mail scanner opening the link cannot stop someone's reminders.
function page(status, title, body) {
  const html = '<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">'
    + '<title>' + esc(title) + " · Don't Die Retired</title><style>body{margin:0;padding:32px 16px;font:18px/1.5 Georgia,serif;color:#1b1b1f;background:#fff}main{max-width:34rem;margin:0 auto}"
    + 'h1{font-size:1.6rem;line-height:1.2}button,.btn{display:inline-block;min-height:44px;padding:10px 20px;font:inherit;color:#fff;background:#b23a48;border:0;border-radius:6px;cursor:pointer;text-decoration:none}'
    + 'a{color:#b23a48}:focus-visible{outline:3px solid #1b1b1f;outline-offset:3px}@media (prefers-color-scheme:dark){body{background:#17171a;color:#f2f0eb}a{color:#f0a3ad}:focus-visible{outline-color:#f2f0eb}}</style></head>'
    + "<body><main><p><a href=\"https://dontdieretired.com/\">Don't Die Retired</a></p><h1>" + esc(title) + '</h1>' + body + '</main></body></html>';
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'x-robots-tag': 'noindex, nofollow', 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" } });
}
export async function stop(env, req, tok, h) {
  const site = String(env.SITE_ORIGIN).replace(/\/$/, '');
  const gone = () => page(404, 'This link no longer works', '<p>Your plan reminders may already be off, or the account has been deleted. You can turn reminders on or off on your <a href="' + esc(site) + '/account/">account page</a>.</p>');
  if (!TOKEN.test(tok)) return gone();
  const row = await env.DB.prepare(`SELECT user_id FROM reminders WHERE unsub = ?`).bind(await sha256(tok)).first();
  if (!row) {
    if (await h.over(env, 'remindmiss', h.netKey(req.headers.get('cf-connecting-ip')), LIMIT_STOP_MISS_HOUR)) return page(429, 'Please try again later', '<p>Too many tries from your network. Try again in an hour, or turn reminders off on your <a href="' + esc(site) + '/account/">account page</a>.</p>');
    return gone();
  }
  if (req.method === 'POST') {
    await env.DB.batch([env.DB.prepare(`DELETE FROM reminders WHERE user_id = ?`).bind(row.user_id), forgetTold(env, row.user_id)]);
    return page(200, 'Plan reminders are off', '<p>We will not send you any more plan reminders. Your plans are as they were. You can turn reminders on again on your <a href="' + esc(site) + '/account/">account page</a>.</p>');
  }
  return page(200, 'Stop plan reminders?', '<p>This turns off all plan reminders by email for your account: dates coming up, first steps, dates out for things you are watching, and the Monday note. Your plans stay as they are.</p>'
    + '<form method="post"><button type="submit">Stop plan reminders</button></form><p>Or change them on your <a href="' + esc(site) + '/account/">account page</a>.</p>');
}

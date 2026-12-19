// §6x row 7 (19 Dec 2026): the anonymous planner counter. Cloudflare Web Analytics counts pages only, so the site's
// planner pages post a bare event name here when someone does something worth counting (static/list-store.js →
// DDRList.count). We add one to that day's total and keep nothing else: no account (the browser sends no cookie and
// we never look for one), no network address, no list content. The abuse limit uses the same keyed-hash throttle as
// sign-in (no address stored; gone within about three hours). There is no web address that shows the totals and they
// are not published (the repo is public): Robin reads them in the Cloudflare dashboard (RUNBOOK §6x row 7 log).
// Totals are indicative: unticking and ticking again counts again, and the origin check stops browsers, not scripts.

// What each name means (RUNBOOK §6x "Counting for January"):
//   plan_add   a new dated plan saved (an activity that had no plan gets a day or a month)
//   year_built Build my year for me pressed
//   step_done  a plan step ticked done (not kit "Got it" ticks)
//   item_done  a thing marked done
//   ics        a calendar file saved
//   return_7d  a browser that saved its first counted plan came back on a later day within 7 days (sent once per browser)
//   plus_start a Planner Plus checkout opened (counted by the Worker itself, not sent by pages)
export const EVENTS = ['plan_add', 'year_built', 'step_done', 'item_done', 'ics', 'return_7d', 'plus_start'];
export const SENT_BY_PAGES = EVENTS.filter(e => e !== 'plus_start');
export const LIMIT_NET_HOUR = 300;     // counts from one network per hour (a busy session ticks a few dozen steps)
export const LIMIT_ALL_HOUR = 20000;   // counts from everyone per hour: a flood cannot spend the database writes sign-in and sync need
export const KEEP_DAYS = 400;

const today = () => new Date().toISOString().slice(0, 10);

// the browser asked not to be tracked (Global Privacy Control or Do Not Track): the Worker counts nothing for it either
export const optedOut = req => req.headers.get('sec-gpc') === '1' || req.headers.get('dnt') === '1';

// add one to today's total; never throws (a count must never break the thing being counted)
export async function bump(env, event) {
  if (!EVENTS.includes(event) || !env.DB) return false;
  try {
    await env.DB.prepare(`INSERT INTO counts (day, event, n) VALUES (?, ?, 1) ON CONFLICT(day, event) DO UPDATE SET n = n + 1`).bind(today(), event).run();
    return true;
  } catch (e) { return false; }
}

// POST /count {e: "<event>"} from our own pages (the origin and JSON checks are done in accounts.js before this)
export async function count(env, req, body, h) {
  const e = body && typeof body.e === 'string' ? body.e : '';
  if (!SENT_BY_PAGES.includes(e) || Object.keys(body).length !== 1) return h.json(env, { error: 'event' }, 400);
  if (optedOut(req)) return h.json(env, { ok: true });
  if (await h.over(env, 'count', h.netKey(req.headers.get('cf-connecting-ip')), LIMIT_NET_HOUR)) return h.json(env, { error: 'slow down' }, 429);
  if (await h.over(env, 'count-all', '', LIMIT_ALL_HOUR)) return h.json(env, { error: 'busy' }, 503);
  await bump(env, e);
  return h.json(env, { ok: true });
}

// run on its own after the main clean-up, so a problem here can never stop sign-in links and sessions being tidied
export async function tidy(env) {
  const cut = new Date(Date.now() - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  try { await env.DB.prepare(`DELETE FROM counts WHERE day < ?`).bind(cut).run(); } catch (e) {}
}

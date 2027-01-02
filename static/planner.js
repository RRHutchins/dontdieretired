/* My year: the plan generator (RUNBOOK §6s, day 2).
   DDRPlan.build(activity, settings, { date | month, today }) turns one activity and the reader's date (or month) into
   dated get-ready steps, each with the reason for its timing. PURE: no storage, no network, no clock unless `today`
   is left out. Tests: node tools/test_planner.js.

   Where the words come from (house rule: nothing freehand):
   - what to do: the activity's own sourced fields (start, links, book, kit, safety) and content/dates.yaml;
   - when and why: content/planner.yaml → steps and notes (passed in as `settings`, from dist/planner/activities.json);
   - training: only the guidance engine. A "start the N-week plan" step whose length is the engine's (never below its
     minimum), then (day 6) every session of the engine's plan for that length and starting level, dated
     (settings.training, from tools/engine.py export; opts.level = starter | active | advanced, default active).

   `activity` and `settings` are the shapes tools/planner.py writes to dist/planner/activities.json
   (settings = that file's { kinds, steps, notes }). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.DDRPlan = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const VERSION = 1;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const LEVELS = ['starter', 'active', 'advanced'];   // the engine's starting levels (RUNBOOK §6r)
  const STRAND_ORDER = { book: 0, learn: 1, train: 2, travel: 3, kit: 4, safety: 5, day: 6, after: 7 };

  /* ---- dates, all as UTC midnight so no daylight-saving surprises ---- */
  const parse = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); if (!m) return null; const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.getUTCDate() === +m[3] ? d : null; };
  const iso = d => d.toISOString().slice(0, 10);
  const addDays = (d, n) => new Date(d.getTime() + n * 86400000);
  const diffDays = (a, b) => Math.round((b.getTime() - a.getTime()) / 86400000);   // b - a
  const longDate = d => d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
  const monthYear = d => MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
  /* More than one day (Robin, 7 Nov 2026): a plan on a day may also have a last day, `until`, up to MAX_SPAN days later.
     Everything gets ready by the first day; the stay is one block. "14 to 18 August 2027", "30 July to 2 August 2027". */
  const MAX_SPAN = 30;
  function spanLabel(a, b) {
    if (a.getUTCFullYear() !== b.getUTCFullYear()) return longDate(a) + ' to ' + longDate(b);
    if (a.getUTCMonth() !== b.getUTCMonth()) return a.getUTCDate() + ' ' + MONTHS[a.getUTCMonth()] + ' to ' + longDate(b);
    return a.getUTCDate() + ' to ' + longDate(b);
  }
  // the last day, if it is a real date after the first and no more than MAX_SPAN days on; else ''
  const okUntil = (date, until) => { const a = parse(date), b = parse(until); if (!a || !b) return ''; const n = diffDays(a, b); return n >= 1 && n <= MAX_SPAN ? until : ''; };
  function todayUTC(today) {
    if (today) return typeof today === 'string' ? parse(today) : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    const n = new Date(); return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()));   // the reader's own calendar day
  }

  // [5,6,7,8,9] → "May to September"; [12,1,2] → "December to February"; [6,12] → "June and December"
  function monthsText(ms) {
    if (!ms || !ms.length) return '';
    const set = new Set(ms), prev = m => (m === 1 ? 12 : m - 1), next = m => (m === 12 ? 1 : m + 1);
    if (set.size === 12) return 'all year';
    const runs = [];
    for (let s = 1; s <= 12; s++) {
      if (!set.has(s) || set.has(prev(s))) continue;
      let e = s; while (set.has(next(e))) e = next(e);
      runs.push(s === e ? MONTHS[s - 1] : MONTHS[s - 1] + ' to ' + MONTHS[e - 1]);
    }
    return runs.length === 1 ? runs[0] : runs.slice(0, -1).join(', ') + ' and ' + runs[runs.length - 1];
  }
  const lc = t => t.charAt(0).toLowerCase() + t.slice(1);   // engine names start "A first…", "The…", "Climbing…"
  const fill = (t, v) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));

  // "start", "start+7", "lead*0.5", or a number of days from the date
  function offset(at, leadDays) {
    if (typeof at === 'number') return at;
    const s = String(at);
    if (s === 'start') return -leadDays;
    let m = /^start\+(\d+)$/.exec(s); if (m) return -leadDays + +m[1];
    m = /^lead\*(0(?:\.\d+)?|1(?:\.0+)?)$/.exec(s); if (m) return -Math.round(leadDays * +m[1]);
    throw new Error('planner: cannot read step time ' + s);
  }

  // A start step that is about booking, entering or enrolling is shown in the Book strand; the rest are Learn.
  // A start step that is itself training advice (only checked when the engine supplies the training).
  const TRAINING = /\b(train|training|build (?:up|your)|back-to-back)\b/i;
  const BOOKISH = /\b(book|enter|register|apply|enrol|enroll|sign up|reserve|buy (?:a |your )?tickets?)\b/i;

  /* The suggested date for an activity: this year's fixed date if dates.yaml has one far enough ahead, else the start of
     the next best month that leaves the full run-up, else (any time) the full run-up from today.
     `why` says which: fixed | season | any (the words are content/planner.yaml → notes.suggest_*).
     A published date closer than the usual run-up but at least SOON_MIN days away (and, for an engine event, no sooner
     than its minimum training) is still offered, with soon: true (notes.suggest_fixed_soon; the plan's steps are then
     squeezed), so Up Helly Aa or a New Year's Day dip planned in late November means this winter, not the next
     (28 Nov 2026: before this, the plan box offered January 2028). */
  const SOON_MIN = 7, SOON_LEAD = 28;
  function suggest(a, opts) {
    const today = todayUTC(opts && opts.today), lead = a.lead_weeks * 7;
    if (a.dates && a.dates.next) {
      const n = parse(a.dates.next), d = n ? diffDays(today, n) : -1;
      if (n && d >= lead) return { date: a.dates.next, why: 'fixed' };
      if (n && d >= SOON_MIN && (!a.event || d >= a.event.min_weeks * 7)) return { date: a.dates.next, why: 'fixed', soon: true };
    }
    const months = (a.dates && a.dates.months) || a.when || [];
    if (!months.length) return { date: iso(addDays(today, Math.max(lead, 7))), why: 'any' };
    const first = i => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + i, 1));
    const inSeason = i => months.includes(first(i).getUTCMonth() + 1);
    let full = -1;
    for (let i = 0; i < 36; i++) if (inSeason(i) && diffDays(today, first(i)) >= lead) { full = i; break; }
    /* This season, not next (28 Nov 2026, second run): in late November, Christmas markets, wreaths, carol services and
       gingerbread houses were offered for next Christmas, as 1 December was closer than their run-up. For a short-lead
       activity (a run-up of SOON_LEAD days or less: things that can be arranged at short notice), when the answer above
       would skip a run of its own months that is still ahead, offer the first month of that run that has not begun and
       either starts at least SOON_MIN days away or ends at least the full run-up away, as a month with soon: true
       (notes.suggest_season_soon), the steps squeezed into the days before it as for any near date. Months only, never a
       day we picked: season lines are often narrower than a month ("late November to Christmas Day"). Not for longer
       run-ups or engine events: festivals, races and treks with a 6 to 12 week run-up often sell out or close entries
       months ahead (a squeezed Glastonbury, Inca Trail or Channel relay would mislead), so those keep the next season
       with the full run-up. A run that leads straight into that month is not skipped. */
    const run = [];
    for (let i = 0; i < (full < 0 ? 24 : full); i++) {
      if (!inSeason(i)) { if (run.length) break; continue; }
      if (diffDays(today, first(i)) >= 0) run.push(i);
    }
    let skipped = run.length > 0 && full < 0;
    if (run.length) for (let k = run[run.length - 1] + 1; k < full; k++) if (!inSeason(k)) { skipped = true; break; }
    if (skipped && lead <= SOON_LEAD && !a.event) for (const i of run) {
      const d = diffDays(today, first(i)), end = diffDays(today, first(i + 1)) - 1;
      if (d >= SOON_MIN || end >= Math.max(lead, SOON_MIN)) return { month: iso(first(i)).slice(0, 7), why: 'season', soon: true };
    }
    if (full >= 0) return { month: iso(first(full)).slice(0, 7), why: 'season' };
    return { date: iso(addDays(today, lead)), why: 'any' };
  }

  /* When an activity could go in the member's year (Robin, 25 Nov 2026: "activities interested in, in a list, and
     potential calendar time"). PURE. suggest()'s answer, moved on to the next of its own months that has nothing planned
     yet when that month is taken (busy = Set of 'YYYY-MM'). A fixed date is never moved. An any-time activity moves to
     the first free month after it, as "some time in" that month. → { date | month, why, free } */
  function fit(a, busy, opts) {
    const s = suggest(a, opts), b = busy || new Set(), m0 = (s.month || s.date).slice(0, 7);
    if (s.why === 'fixed' || !b.has(m0)) return Object.assign(s, { free: !b.has(m0) });
    const months = s.why === 'season' ? ((a.dates && a.dates.months) || a.when || []) : null, start = parse(m0 + '-01');
    for (let i = 1; i < 25; i++) {
      const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1)), k = iso(d).slice(0, 7);
      if ((!months || months.includes(d.getUTCMonth() + 1)) && !b.has(k)) return { month: k, why: s.why, free: true };
    }
    return Object.assign(s, { free: false });
  }

  /* Suggested for you (Robin, 25 Nov 2026: "suggested activities that DDR identifies that fit by type, dates that fit").
     PURE. ideas(activities, listItems, { today, busy, country, n }) → [{ id, title, when, free, with, kind }]
     kind 'goes': goes well with something on the member's list (its `goes`: related first, then the same collection),
       with = the list activity it goes with; ranked by how close the link is, then a free month, then the soonest.
     kind 'season': nothing to go on yet (an empty list): activities with a season or a published date coming up in the
       next six months, gentle or moderate, in an order that changes each month.
     Never more than one step harder or longer than the list activity it goes with (an empty list: gentle or moderate,
     nothing that takes a year), and at most two picks from one
     category or in one month.
     Never anything already on the list; never an activity for the other country when the member's country is known. */
  /* How it went (RUNBOOK §6x row 25). PURE. taste(acts, items) → { near: { id: weight }, cat: { category: weight } } from the
     reader's one tap on things they have done: "more like this" lifts what goes with it and, a little, its topic; "not for
     me" lowers the same. Capped, so one tap never takes over a year, and "glad I tried it" changes nothing. */
  function taste(acts, items) {
    const by = {}, near = {}, cat = {}; acts.forEach(a => { by[a.id] = a; });
    const put = (o, k, v, cap) => { o[k] = Math.max(-cap, Math.min(cap, (o[k] || 0) + v)); };
    (items || []).forEach(it => {
      const a = it && !it.deleted && it.status === 'done' && it.cid && by[it.cid], v = !a ? 0 : it.felt === 'more' ? 1 : it.felt === 'no' ? -1 : 0;
      if (!v) return;
      put(cat, a.category, v, 2); (a.goes || []).slice(0, 12).forEach((g, i) => put(near, g, v * (i < 4 ? 3 : 1.5), 4));
    });
    return { near, cat };
  }
  function ideas(acts, items, opts) {
    const o = opts || {}, n = o.n || 6, byId = {}; acts.forEach(a => { byId[a.id] = a; });
    const have = new Set((items || []).map(it => it.cid).filter(Boolean));
    const ok = a => a && !have.has(a.id) && (!o.country || !a.country || a.country === o.country);
    // never more than one step harder (gentle, moderate, demanding) or one step longer (an afternoon, days, weeks, months,
    // a year) than the thing on the list it goes with: a first indoor row does not lead to rowing an ocean
    const LV = { gentle: 0, moderate: 1, demanding: 2 }, lv = a => (a.effort in LV ? LV[a.effort] : 1);
    const TM = { afternoon: 0, days: 1, weeks: 2, months: 3, year: 4 }, tm = a => (a.time in TM ? TM[a.time] : 2);
    const score = {}, from = {};
    (items || []).forEach(it => {
      const src = it.cid && byId[it.cid]; if (!src || (it.status === 'done' && it.felt !== 'more')) return;
      (src.goes || []).slice(0, 12).forEach((g, i) => {
        if (!ok(byId[g]) || lv(byId[g]) > lv(src) + 1 || tm(byId[g]) > tm(src) + 1) return;
        const w = i < 3 ? 3 : 1; score[g] = (score[g] || 0) + w;
        if (!from[g] || w > from[g].w) from[g] = { w, id: src.id };
      });
    });
    const liked = taste(acts, items); Object.keys(score).forEach(g => { if ((liked.near[g] || 0) < 0) delete score[g]; else score[g] += (liked.cat[byId[g].category] || 0); });
    let ids = Object.keys(score); const kind = ids.length ? 'goes' : 'season';
    if (kind === 'season') ids = acts.filter(a => ok(a) && a.kind !== 'habit' && lv(a) <= 1 && tm(a) <= 3 && ((a.dates && a.dates.next) || (a.when || []).length && a.when.length < 12)).map(a => a.id);
    const t0 = todayUTC(o.today), horizon = iso(new Date(Date.UTC(t0.getUTCFullYear(), t0.getUTCMonth() + 6, 1))).slice(0, 7);
    const salt = iso(t0).slice(0, 7), mix = id => { let h = 0; const s = id + salt; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
    let out = ids.map(id => {
      const a = byId[id], f = fit(a, o.busy, o), m = (f.month || f.date).slice(0, 7);
      return { id, title: a.title, category: a.category, when: f.date ? { date: f.date } : { month: f.month }, why: f.why, free: f.free, soon: !!f.soon, with: from[id] ? from[id].id : '', kind,
        rank: (score[id] || 0) + (f.free ? 2 : 0) + (f.why !== 'any' ? 1 : 0), m };
    });
    if (kind === 'season') out = out.filter(x => x.m < horizon && x.why !== 'any').sort((x, y) => (x.m < y.m ? -1 : x.m > y.m ? 1 : mix(x.id) - mix(y.id)));
    else out.sort((x, y) => y.rank - x.rank || (x.m < y.m ? -1 : x.m > y.m ? 1 : x.title < y.title ? -1 : 1));
    const per = {}, perM = {}, pick = [];   // spread out: at most two from one category, and two in one month
    for (const x of out) {
      if (pick.length >= n) break;
      if ((per[x.category] || 0) >= 2 || (perM[x.m] || 0) >= 2) continue;
      per[x.category] = (per[x.category] || 0) + 1; perM[x.m] = (perM[x.m] || 0) + 1; delete x.rank; delete x.m; pick.push(x);
    }
    // always one surprise: when the picks follow the reader's list, the last is something in season from a topic not on it
    if (kind === 'goes' && n > 3 && (items || []).filter(it => it.cid && byId[it.cid]).length >= 3) {   // (with one or two things, their own company comes first)
      const seen = new Set((items || []).map(it => it.cid && byId[it.cid] && byId[it.cid].category).concat(pick.map(x => x.category)));
      const s = acts.filter(a => ok(a) && !seen.has(a.category) && !['money', 'tech', 'earn', 'ai'].includes(a.category) && a.kind !== 'habit' && lv(a) <= 1 && tm(a) <= 1 && (liked.cat[a.category] || 0) >= 0 && (a.when || []).length && a.when.length < 12)
        .map(a => ({ a, f: fit(a, o.busy, o) })).filter(x => (x.f.month || x.f.date).slice(0, 7) < horizon && x.f.why !== 'any').sort((x, y) => mix(x.a.id) - mix(y.a.id))[0];
      if (s) pick[Math.min(pick.length, n - 1)] = { id: s.a.id, title: s.a.title, category: s.a.category, when: s.f.date ? { date: s.f.date } : { month: s.f.month }, why: s.f.why, free: s.f.free, soon: !!s.f.soon, with: '', kind: 'surprise' };
    }
    return pick;
  }

  /* ---------- Build my year for me (RUNBOOK §6x rows 4-5; Robin, 17 Dec 2026) ----------
     PURE. suggestYear(activities, answers, { today, seed, items }) proposes a year, month by month: one real activity per
     month (or fewer for "a few big things"), each with the reason it was picked; nothing is invented, and where nothing
     fits a month's settings honestly the month says so and offers the nearest fit (never a padded pick).
     answers (yearAnswers() cleans any input): { interests: [category], country: 'GB' | 'US' | '', area: a `places` key or '',
       pace: 'few' | 'most' | 'weekly', goal: '' | 'challenge' | 'trip' | 'skill', start: 'YYYY-MM',
       months: { 'YYYY-MM': { where, spend, time, taster, off } } }
       where: any (in my country) | home (close to home: not tied to a place, or tied to one in my area) | daytrip (tied to
         my area, an afternoon or a few days) | away (tied to a place elsewhere in my country, a few days or weeks) | abroad
       spend: any | free (cost: free) | u20 (cost: free, or a `try:` price read on the provider's page in the last six
         months, at most £20 for the UK / $25 for the US, both for elsewhere) | low (cost free or low: under £100 / $130) |
         mid (anything up to £500 / $650)
       time: any | afternoon | weekend (an afternoon or a few days, min_days 3 at most);  taster: one-off, an afternoon or a day, a first try
       (an experience or skill with a `try:` price or cost free or low);  off: nothing that month. An afternoon or a taster
       with where "any" must also be untied or in the reader's area (reach()), since it has to be done in that time.
     Every pick has a season that includes its month (or none), a run-up that fits before it (an engine event never below its
     minimum training), and is not already planned or done on the list. Month picks are gentle or moderate, never a habit,
     a year-long thing or an engine event: those come only as the big goal (challenge: an engine event, else a demanding
     event or experience; trip: a few days or weeks somewhere; skill: learning over months) or, for "every week", one weekly
     habit from the first open month. Variety: a topic repeats only after the others (sport no more than a third of the
     picks unless it is the only interest); money, tech, work and AI only when picked as interests.
     What the reader said about things they have done (taste(), above) nudges the choice; `why` says 'more' when it did.
     → { start, months: [{ month, set, off, rest, pick, none, nearest, relaxed, seen }], goal, habit }
       pick = { id, when: { date } | { month }, why: [codes] } with codes list | interest | fixed | season | any | near | asked
       | goal | habit | try | other (a topic the reader did not pick, chosen for variety). Same input, same output: ties are broken by a hash of seed, id and month. */
  const YW = { where: ['any', 'home', 'daytrip', 'away', 'abroad'], spend: ['any', 'free', 'u20', 'low', 'mid'], time: ['any', 'afternoon', 'weekend'] };
  const YPACE = ['few', 'most', 'weekly'], YGOAL = ['', 'challenge', 'trip', 'skill'];
  const YNICHE = ['money', 'tech', 'earn', 'ai'];   // useful, but not "things to look forward to" unless asked for
  const BAND = { free: 0, low: 1, mid: 2, high: 3 };
  const YM = /^\d{4}-(0[1-9]|1[0-2])$/, YAREA = /^([a-z][a-z-]{1,29}|[A-Z]{2,3}|CA-[A-Z]{2})$/;
  const addMonth = (m, n) => { const y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + n; return (y + Math.floor(mo / 12)) + '-' + String(((mo % 12) + 12) % 12 + 1).padStart(2, '0'); };
  const hashOf = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };
  function monthSet(v) {
    const o = v && typeof v === 'object' ? v : {};
    return { where: YW.where.includes(o.where) ? o.where : 'any', spend: YW.spend.includes(o.spend) ? o.spend : 'any', time: YW.time.includes(o.time) ? o.time : 'any', taster: o.taster === true, off: o.off === true };
  }
  const isDefault = s => s.where === 'any' && s.spend === 'any' && s.time === 'any' && !s.taster && !s.off;
  function yearAnswers(raw, opts) {
    const r = raw && typeof raw === 'object' ? raw : {}, t = todayUTC(opts && opts.today), now = iso(t).slice(0, 7);
    const dflt = t.getUTCDate() > 15 ? addMonth(now, 1) : now;
    const start = typeof r.start === 'string' && YM.test(r.start) && r.start >= now && r.start <= addMonth(now, 12) ? r.start : dflt;
    const months = {};
    if (r.months && typeof r.months === 'object' && !Array.isArray(r.months)) Object.keys(r.months).filter(k => YM.test(k)).sort().slice(0, 24).forEach(k => { const s = monthSet(r.months[k]); if (!isDefault(s)) months[k] = s; });
    return {
      interests: [...new Set((Array.isArray(r.interests) ? r.interests : []).filter(x => typeof x === 'string' && /^[a-z]{2,12}$/.test(x)))].slice(0, 12),
      country: r.country === 'GB' || r.country === 'US' ? r.country : '', area: typeof r.area === 'string' && YAREA.test(r.area) ? r.area : '',
      pace: YPACE.includes(r.pace) ? r.pace : 'most', goal: YGOAL.includes(r.goal) ? r.goal : '', start, months,
    };
  }
  /* ---------- Give a plan (RUNBOOK §6x row 20, 23 Dec 2026) ----------
     PURE. A gift of Planner Plus can carry a ready-made year: the giver's choices for Build my year, kept with the gift in
     the accounts Worker (worker/src/gifts.js cleanPlan() keeps exactly this shape) and opened by whoever uses the code.
     giftPlan(raw) → { interests: [topic ids], pace, goal, each } or null when nothing was chosen. `each` is what every month
     should be like: any | taster | free | u20 | home | away. No names, place or dates: the months are the receiver's own,
     from the day they open it, and their country is their own.
     giftYear(plan, { today, country, keep }) → Build my year answers (yearAnswers' shape) with all twelve months set to `each`. */
  const GIFT_TOPICS = ['move', 'eat', 'think', 'money', 'earn', 'connect', 'travel', 'tech', 'ai', 'explore', 'curious'];   // site.yaml → categories but stories (tests check)
  const GIFT_EACH = { any: {}, taster: { taster: true }, free: { spend: 'free' }, u20: { spend: 'u20' }, home: { where: 'home' }, away: { where: 'away' } };
  function giftPlan(raw) {
    const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const out = {
      interests: [...new Set((Array.isArray(r.interests) ? r.interests : []).filter(x => GIFT_TOPICS.includes(x)))].slice(0, 12),
      pace: YPACE.includes(r.pace) ? r.pace : 'most', goal: YGOAL.includes(r.goal) ? r.goal : '',
      each: typeof r.each === 'string' && Object.prototype.hasOwnProperty.call(GIFT_EACH, r.each) ? r.each : 'any',
    };
    return out.interests.length || out.pace !== 'most' || out.goal || out.each !== 'any' ? out : null;
  }
  // opts.keep: the receiver's own saved answers, whose country and area are kept (the giver's choices never set a place)
  function giftYear(plan, opts) {
    const g = giftPlan(plan) || { interests: [], pace: 'most', goal: '', each: 'any' }, k = (opts && opts.keep) || {};
    const base = yearAnswers({ interests: g.interests, pace: g.pace, goal: g.goal, country: k.country || (opts && opts.country), area: k.country ? k.area : '' }, opts), months = {};
    if (g.each !== 'any') for (let i = 0; i < 12; i++) months[addMonth(base.start, i)] = monthSet(GIFT_EACH[g.each]);
    return Object.assign(base, { months });
  }
  const tied = a => (a.places || []).length > 0 || !!a.where;
  // min_days: the fewest days in a row the activity itself takes, from its own text (a 6-day trail, a 2-day course, a stay).
  // Over 1 is never a day trip or a taster; over 3 is not "a weekend at most" (RUNBOOK §6x log, 26 Dec 2026: the Great Glen
  // Way, five days at least, came up as a Scot's day trip, and Queen Mary 2's seven nights as a New Yorker's)
  const oneDay = a => !(a.min_days > 1), weekendFits = a => !(a.min_days > 3);
  // yplaces: for an activity named_in one country, its places there (tools/planner.py); the others are alternatives its page gives
  const inArea = (a, A) => !!A.area && (a.yplaces || a.places || []).includes(A.area);
  // Areas with no sea coast (UK regions, US states and DC, Canadian provinces on content/map_shapes.json; the Great Lakes
  // are not the sea). Something done only at the sea (`coast`, from its own text) is not close to home there, nor an
  // afternoon or a taster (RUNBOOK §6x log, 27 Dec 2026: rockpooling and sea fishing were "close to home" in Iowa and
  // the West Midlands). With no area given, nothing changes: we cannot tell.
  const INLAND = ['west-midlands', 'london', 'AR', 'AZ', 'CO', 'DC', 'IA', 'ID', 'IL', 'IN', 'KS', 'KY', 'MI', 'MN', 'MO', 'MT', 'ND', 'NE', 'NM', 'NV', 'OH', 'OK', 'PA', 'SD', 'TN', 'UT', 'VT', 'WI', 'WV', 'WY', 'CA-AB', 'CA-SK'];
  const seaFar = (a, A) => !!a.coast && INLAND.includes(A.area);
  // "Abroad" with "A weekend at most": somewhere a short hop away, not long-haul (RUNBOOK §6x log, 28 Dec 2026: a Londoner's
  // weekends abroad were Mardi Gras, Shoshone Falls and a Door County fish boil). From the UK, elsewhere in Europe; from the
  // US, Canada's provinces (not the three northern territories, reached by long flights) and Mexico. Judged on the
  // activity's own `places`; anything without one is left out (we cannot tell). With no country given, nothing changes.
  const NEAR = {
    GB: ['IRL', 'IMN', 'FRA', 'BEL', 'NLD', 'LUX', 'DEU', 'CHE', 'AUT', 'ITA', 'ESP', 'PRT', 'NOR', 'SWE', 'DNK', 'FIN', 'ISL', 'POL', 'CZE', 'HUN', 'SVN', 'HRV', 'GRC', 'MLT'],
    US: ['CA-BC', 'CA-AB', 'CA-SK', 'CA-MB', 'CA-ON', 'CA-QC', 'CA-NB', 'CA-NS', 'CA-PE', 'CA-NL', 'MEX'],
  };
  const nearAbroad = (a, C) => !NEAR[C] || (a.yplaces || a.places || []).some(p => NEAR[C].includes(p));
  const homeRegion = (a, C) => !C || (a.regions || []).some(r => r === 'anywhere' || r === (C === 'GB' ? 'uk' : 'us'));
  function whereOk(a, w, A) {
    const C = A.country, pcs = a.pcs || [];
    if (w === 'home') return inArea(a, A) || (!tied(a) && homeRegion(a, C) && !seaFar(a, A));
    if (w === 'daytrip') return inArea(a, A) && (a.time === 'afternoon' || a.time === 'days') && oneDay(a);
    if (w === 'away') return tied(a) && !inArea(a, A) && (!C || pcs.includes(C)) && (a.time === 'days' || a.time === 'weeks');
    // abroad: not something done over months or a year (a London walk done section by section is for Londoners, not a
    // trip from Florida: RUNBOOK §6x log, 29 Dec 2026)
    if (w === 'abroad') return tied(a) && a.time !== 'months' && a.time !== 'year' && (C ? !pcs.includes(C) : pcs.some(c => c !== 'GB' && c !== 'US'));
    if (w === 'area') return inArea(a, A);   // only as a nearest fit for a day trip: in the reader's area, of any length
    return tied(a) ? (!C || pcs.includes(C)) : homeRegion(a, C);
  }
  function tryUnder(a, C, t) {   // a taster price read on the provider's page in the last six months, at most £20 / $25
    const x = a.try; if (!x || !parse(x.checked) || diffDays(parse(x.checked), t) > 183) return false;
    const g = typeof x.gbp === 'number' && x.gbp <= 20, u = typeof x.usd === 'number' && x.usd <= 25;
    return C === 'GB' ? g : C === 'US' ? u : g && u;
  }
  function spendOk(a, sp, A, t) {
    if (sp === 'free') return a.cost === 'free';
    if (sp === 'u20') return a.cost === 'free' || tryUnder(a, A.country, t);
    if (sp === 'low') return (BAND[a.cost] ?? 3) <= 1;
    if (sp === 'mid') return (BAND[a.cost] ?? 3) <= 2;
    return true;
  }
  // An afternoon, or a taster, has to be reachable in that time: with "anywhere in my country" it means something not tied
  // to a place, or tied to the reader's own area (as "close to home"); a day trip, an away adventure or abroad, asked for,
  // stay as asked (RUNBOOK §6x log, 25 Dec 2026: a Texan's afternoon taster was a concert in California)
  const reach = (s, mode) => s.where === 'any' && mode !== 'habit' && (s.time === 'afternoon' || (s.taster && mode === 'month'));
  const timeOk = (a, tm) => tm === 'afternoon' ? a.time === 'afternoon' : tm === 'weekend' ? (a.time === 'afternoon' || a.time === 'days') && weekendFits(a) : true;
  const tasterOk = a => (a.time === 'afternoon' || a.time === 'days') && oneDay(a) && (a.kind === 'experience' || a.kind === 'skill') && (!!a.try || a.cost === 'free' || a.cost === 'low');
  // when it could happen in month M: its published date if that falls in M, else "some time in" M when M is one of its
  // months (or it has none); null if M is out of season or the run-up does not fit before it
  // A: the reader's answers (optional). For someone in the area an afternoon is tied to, its shorter local run-up
  // (`lead_local`, from tools/planner.py: no published date, no event, no lead_weeks of its own) applies, as it does to
  // an afternoon tied to no place (RUNBOOK §6x log, 29 Dec 2026, evening: a Floridian building a year on New Year's Day
  // had no January or February day trip, as every Florida afternoon kept a six-week run-up)
  const leadFor = (a, A) => (A && typeof a.lead_local === 'number' && inArea(a, A) ? a.lead_local : (a.lead_weeks || 0)) * 7;
  function inMonth(a, M, t, A) {
    const ms = (a.dates && a.dates.months) || a.when || [], lead = leadFor(a, A), first = parse(M + '-01'), last = addDays(parse(addMonth(M, 1) + '-01'), -1);
    if (a.dates && a.dates.next && a.dates.next.slice(0, 7) === M) {
      const n = diffDays(t, parse(a.dates.next));
      return n >= lead || (n >= SOON_MIN && (!a.event || n >= a.event.min_weeks * 7)) ? { when: { date: a.dates.next }, why: 'fixed' } : null;
    }
    if (ms.length && !ms.includes(+M.slice(5))) return null;
    const ok = a.event ? diffDays(t, first) >= a.event.min_weeks * 7 : diffDays(t, first) >= lead || (lead <= SOON_LEAD && diffDays(t, last) >= Math.max(lead, SOON_MIN));
    return ok ? { when: { month: M }, why: ms.length ? 'season' : 'any' } : null;
  }
  function goalOk(a, g) {
    if (g === 'challenge') return !!a.event || (a.effort === 'demanding' && a.kind === 'event');
    if (g === 'trip') return tied(a) && (a.time === 'days' || a.time === 'weeks') && a.kind !== 'habit' && a.effort !== 'demanding';
    if (g === 'skill') return a.kind === 'skill' && (a.time === 'months' || a.time === 'year');
    return false;
  }
  function yearCtx(acts, answers, opts) {
    const o = opts || {}, t = todayUTC(o.today), A = yearAnswers(answers, { today: t });
    const items = (o.items || []).filter(it => it && !it.deleted && it.cid);
    const taken = new Set(items.filter(it => it.date || it.month || it.status === 'done').map(it => it.cid));
    const want = new Set(items.filter(it => !it.date && !it.month && it.status !== 'done').map(it => it.cid));
    // a stop on a route (or the route) already planned or done counts as taken too (part_of, 1 Jan 2027)
    return { t, A, liked: taste(acts, items), acts: acts.filter(a => a && a.id && !taken.has(a.id) && !(a.with || []).some(x => taken.has(x))), want, seed: String(o.seed == null ? '' : o.seed), byId: Object.fromEntries(acts.map(a => [a.id, a])) };
  }
  // the best activity for month M under settings s (ctx.used and exclude left out), or null
  function pickMonth(ctx, M, s, mode, cats, exclude, keepScore) {
    const { A, t } = ctx, only = A.interests.length === 1, nInt = A.interests.length;
    let best = null;
    for (const a of ctx.acts) {
      if (exclude.has(a.id) || (a.with || []).some(x => exclude.has(x))) continue;   // never a route and a stop on it (USS Constitution on the Freedom Trail)
      if (mode === 'month') {
        if (a.kind === 'habit' || a.time === 'year' || a.effort === 'demanding' || a.event) continue;
        if (YNICHE.includes(a.category) && !A.interests.includes(a.category)) continue;
        if (a.category === 'move' && !(only && A.interests[0] === 'move') && (cats.move || 0) + 1 > Math.ceil(Math.max(cats._n + 1, 3) / 3)) continue;
      } else if (mode === 'habit') {
        if (a.kind !== 'habit' || a.effort === 'demanding' || (YNICHE.includes(a.category) && !A.interests.includes(a.category))) continue;
      } else if (!goalOk(a, mode)) continue;
      if (!whereOk(a, s.where, A) || (reach(s, mode) && ((tied(a) && !inArea(a, A)) || seaFar(a, A))) || (s.where === 'abroad' && (s.time === 'weekend' || s.near) && !nearAbroad(a, A.country)) || !spendOk(a, s.spend, A, t) || (mode !== 'habit' && !timeOk(a, s.time)) || (s.taster && mode === 'month' && !tasterOk(a))) continue;
      const w = inMonth(a, M, t, A); if (!w) continue;
      const why = [], liked = A.interests.includes(a.category);
      let sc = 0;
      if (ctx.want.has(a.id)) { sc += 4; why.push('list'); }
      if (liked) { sc += 5; why.push('interest'); } else if (nInt && mode === 'month') why.push('other');   // a topic not picked, there for variety
      why.push(w.why);
      if (w.why === 'fixed') sc += 3; else if (w.why === 'season' && ((a.dates && a.dates.months) || a.when).length <= 6) sc += 2;
      if (inArea(a, A)) { sc += 2; why.push('near'); }
      sc += (ctx.liked.near[a.id] || 0) + (ctx.liked.cat[a.category] || 0); if ((ctx.liked.near[a.id] || 0) > 0) why.push('more');
      if (A.pace === 'few' && mode === 'month' && (a.time === 'days' || a.time === 'weeks')) sc += 2;
      if (s.taster && a.try) { sc += 1; why.push('try'); }
      if (mode === 'challenge' && a.event) sc += diffDays(t, parse(M + '-01')) >= a.event.weeks * 7 ? 8 : 6;   // a training plan from the engine, ideally its full length
      if (mode === 'month') sc -= (liked ? (only ? 0 : nInt > 1 ? 3 : 0) : 4) * (cats[a.category] || 0);
      sc += hashOf(ctx.seed + '|' + a.id + '|' + M) * 1.5;
      if (!isDefault(s)) why.push('asked');
      if (!best || sc > best.sc || (sc === best.sc && a.id < best.id)) best = { id: a.id, when: w.when, why, sc };
    }
    if (best && !keepScore) delete best.sc;
    return best;
  }
  /* When nothing fits, the nearest fit loosens one setting, and only as far as it must (RUNBOOK §6x log, 29 Dec 2026: a
     Floridian's empty under-$25 day trip in January was offered a Death Cafe, something not even a trip):
     spend goes up one band at a time (free, under £20 / $25, under £100 / $130, under £500 / $650, any), so the nearest
     is the cheapest thing that fits everything else; a weekend abroad first tries a longer stay a short hop away; a day
     trip first tries something in the reader's area that takes longer than a day, then close to home. `relaxed` names
     the setting loosened (spend | taster | time | area | where), `loose` the value used. */
  const SPEND_UP = ['free', 'u20', 'low', 'mid', 'any'];
  function relaxSteps(s) {
    const out = [];
    if (s.spend !== 'any') SPEND_UP.slice(SPEND_UP.indexOf(s.spend) + 1).forEach(v => out.push(['spend', { spend: v }]));
    if (s.taster) out.push(['taster', { taster: false }]);
    if (s.time !== 'any') { if (s.where === 'abroad' && s.time === 'weekend') out.push(['time', { time: 'any', near: true }]); out.push(['time', { time: 'any' }]); }
    if (s.where === 'daytrip') out.push(['area', { where: 'area' }], ['where', { where: 'home' }]);
    else if (s.where !== 'any') out.push(['where', { where: 'any' }]);
    return out;
  }
  function fillMonth(ctx, M, s, cats, exclude) {
    const pick = pickMonth(ctx, M, s, 'month', cats, exclude);
    if (pick) return { pick, none: false, nearest: null, relaxed: '' };
    // nothing fits honestly: say so, and offer the nearest fit (never kept by itself)
    for (const [k, ch] of relaxSteps(s)) {
      const n = pickMonth(ctx, M, Object.assign({}, s, ch), 'month', cats, exclude);
      if (n) return { pick: null, none: true, nearest: n, relaxed: k, loose: ch[k === 'area' ? 'where' : k] };
    }
    return { pick: null, none: true, nearest: null, relaxed: '' };
  }
  function suggestYear(acts, answers, opts) {
    const ctx = yearCtx(acts || [], answers, opts), A = ctx.A;
    const list = Array.from({ length: 12 }, (_, i) => addMonth(A.start, i));
    const sets = Object.fromEntries(list.map(M => [M, monthSet(A.months[M])]));
    const open = list.filter(M => !sets[M].off), used = new Set(), cats = { _n: 0 };
    const take = (p, count) => { used.add(p.id); if (count) { const c = ctx.byId[p.id].category; cats[c] = (cats[c] || 0) + 1; cats._n++; } };
    let goal = null, goalM = '';
    if (A.goal) {
      // the best goal over the whole year (each month's own settings apply), not just the first month with one
      let bestSc = -Infinity;
      for (const M of open) { const g = pickMonth(ctx, M, sets[M], A.goal, cats, used, true); if (g && g.sc > bestSc) { bestSc = g.sc; goal = g; goalM = M; } }
      if (goal) { delete goal.sc; goal.why = ['goal'].concat(goal.why.filter(x => x !== 'asked')); take(goal, true); }
    }
    let habit = null;
    if (A.pace === 'weekly' && open.length) {
      const M = open[0], h = pickMonth(ctx, M, Object.assign({}, sets[M], { time: 'any', taster: false }), 'habit', cats, used);
      if (h) { habit = Object.assign(h, { when: { month: M }, why: ['habit'].concat(h.why.filter(x => x !== 'fixed' && x !== 'season' && x !== 'any' && x !== 'asked')) }); take(h, false); }
    }
    let targets = new Set(open);
    if (A.pace === 'few') {   // a few big things: four months, about a season apart (the big goal counts as one)
      const idx = list.map((M, i) => i).filter(i => i % 3 === 1 && !sets[list[i]].off);
      let pick = idx.map(i => list[i]);
      if (goalM) { const gi = list.indexOf(goalM); const near = pick.slice().sort((x, y) => Math.abs(list.indexOf(x) - gi) - Math.abs(list.indexOf(y) - gi))[0]; pick = pick.filter(M => M !== near); }
      targets = new Set(pick);
    }
    const months = list.map(M => {
      const s = sets[M], row = { month: M, set: s, off: s.off, rest: false, pick: null, none: false, nearest: null, relaxed: '', seen: [] };
      if (s.off) return row;
      if (M === goalM) { row.pick = goal; row.seen = [goal.id]; return row; }
      if (!targets.has(M)) { row.rest = true; return row; }
      const f = fillMonth(ctx, M, s, cats, used);
      Object.assign(row, f);
      if (f.pick) { take(f.pick, true); row.seen = [f.pick.id]; }
      if (f.nearest) used.add(f.nearest.id);   // offered for this month only, so not picked again for another
      return row;
    });
    return { start: A.start, answers: A, months, goal: goal ? goalM : '', habit };
  }
  /* Swap one month's pick for the next best that fits the same month and settings, never one already in the year or
     already shown for that month. PURE: returns a new result (the other months unchanged); swapNone when nothing else fits. */
  function swapYear(acts, answers, result, month, opts) {
    const ctx = yearCtx(acts || [], answers, opts), i = result.months.findIndex(r => r.month === month);
    if (i < 0 || result.months[i].off || result.months[i].rest) return result;
    const row = result.months[i], cats = { _n: 0 }, used = new Set(row.seen);
    result.months.forEach((r, j) => { const p = r.pick; if (p) { used.add(p.id); if (j !== i && ctx.byId[p.id]) { const c = ctx.byId[p.id].category; cats[c] = (cats[c] || 0) + 1; cats._n++; } } if (r.nearest) used.add(r.nearest.id); });
    if (result.habit) used.add(result.habit.id);
    const isGoal = result.goal === month && row.pick && (row.pick.why || []).includes('goal');
    let next;
    if (isGoal) { const g = pickMonth(ctx, month, row.set, ctx.A.goal, cats, used); next = g ? { pick: Object.assign(g, { why: ['goal'].concat(g.why.filter(x => x !== 'asked')) }), none: false, nearest: null, relaxed: '' } : null; }
    else { const p = pickMonth(ctx, month, row.set, 'month', cats, used); next = p ? { pick: p, none: false, nearest: null, relaxed: '' } : null; }
    const months = result.months.slice();
    months[i] = next ? Object.assign({}, row, next, { seen: row.seen.concat(next.pick.id), swapNone: false }) : Object.assign({}, row, { swapNone: true });
    return Object.assign({}, result, { months });
  }
  /* The year's mix, in bands only (never a money total): how many picks in each cost band, and how many away or abroad. */
  function yearMix(result, acts, kept) {
    const byId = {}; (acts || []).forEach(a => { byId[a.id] = a; });
    const A = result.answers || {}, out = { free: 0, low: 0, mid: 0, high: 0, away: 0, abroad: 0, n: 0 };
    const picks = result.months.map(r => r.pick).filter(Boolean).concat(result.habit ? [result.habit] : []).filter(p => !kept || kept(p));
    picks.forEach(p => {
      const a = byId[p.id]; if (!a) return;
      out.n++; if (a.cost in out) out[a.cost]++;
      if (tied(a)) { const pcs = a.pcs || []; if (A.country && !pcs.includes(A.country)) out.abroad++; else if (!inArea(a, A)) out.away++; }
    });
    return out;
  }

  /* Where it is and getting there (RUNBOOK §6t, Planner Plus day 8). PURE. The same links serve the free "plan it
     yourself" box and the paid plan. The place is the activity's own sourced `where`, else what the member typed
     (opts.place); with neither, `needs` is true and the page asks. Every link is one of content/planner.yaml → trip.links,
     a search the reader runs themselves; the place goes into it URL-encoded and nothing else does (no home address:
     the map asks for, or uses, the reader's own starting point).
     trip(activity, settings, { place, when, from, to, date, until, by_month }) (from/to: a stay's first and last days, in
     words; date/until: the plan's days, YYYY-MM-DD) → { needs, label, sourced, note, source, away, head, where: [links],
     getting: [links], help, stay: { open, help, links, more }, eat: { help, links } }
     Day 9: a trip away (a stay over more than one day, or an activity tied to a place, not a weekly habit) gets "Where to
     stay": dated hotel searches for those nights (the first to the last day; a single day, that night; a month, no
     dates), and the hostels and campsites; open for a stay, folded ("Staying the night?") for a single day. Everything
     but a habit gets "Where to eat": map searches near the place. Nothing names a place to stay or eat. */
  const cleanPlace = t => String(t == null ? '' : t).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  function trip(a, settings, opts) {
    opts = opts || {};
    const T = settings.trip || {}, w = a.where || null, own = cleanPlace(opts.place);
    const away = !!opts.until || (!!a.place_tied && a.kind !== 'habit');
    const out = { needs: false, label: '', sourced: false, note: '', source: null, away, head: (away && T.head_away) || T.head || '', where: [], getting: [], help: '',
      stay: null, eat: null, near: null };
    if (w) {
      out.label = [w.venue, w.town, w.postcode].filter(Boolean).join(', '); out.sourced = true; out.note = w.note || '';
      out.source = { label: w.source.label, url: w.source.url, checked: w.source.checked };
    } else if (own) out.label = own;
    else { out.needs = true; return out; }
    const country = (w && w.country) || a.country || '';
    const cq = (T.country_q || {})[country];
    const q = cq && out.label.toLowerCase().indexOf(cq.toLowerCase()) < 0 ? out.label + ', ' + cq : out.label;
    // the nights for a hotel search: first to last day of a stay, the night of a single day, none for a month
    const d0 = !opts.by_month && parse(opts.date), d1 = d0 && opts.until && parse(opts.until) > d0 ? parse(opts.until) : null;
    const nights = d0 ? { in: iso(d0), out: iso(d1 || addDays(d0, 1)) } : null;
    const near = T.near_q || {};
    const put = u => u.replace(/\{(q(?:_[a-z]+)?|in|out)\}/g, (m, k) => k === 'q' ? encodeURIComponent(q) : k === 'in' || k === 'out' ? (nights ? nights[k] : m)
      : near[k.slice(2)] ? encodeURIComponent(near[k.slice(2)] + ' ' + q) : m);
    if (away && T.stay) out.stay = { open: !!d1, help: d1 ? fill(T.stay_help_span, { from: opts.from || longDate(d0), to: opts.to || longDate(d1) })
      : nights ? fill(T.stay_help_day, { day: longDate(d0) }) : T.stay_help_month, links: [], more: [] };
    if (a.kind !== 'habit' && T.eat) out.eat = { help: fill(T.eat_help, { place: out.label }), links: [] };
    if (away && T.near) out.near = { head: fill(T.near_tours, { place: out.label }), help: T.near_tours_help, links: [] };
    (T.links || []).forEach(l => {
      if (l.countries !== 'any' && !(country && l.countries.indexOf(country) >= 0)) return;
      // a link for part of a country (YHA: England and Wales; Hostelling Scotland): only for an activity tied to one of
      // those areas (so a Northern Ireland trip gets neither); an activity tied to no area keeps it
      if (l.areas && (a.places || []).length && !(a.places || []).some(p => l.areas.indexOf(p) >= 0)) return;
      const sec = l.section || 'getting';
      if ((sec === 'stay' && !out.stay) || (sec === 'eat' && !out.eat) || (sec === 'near' && !out.near)) return;
      // affiliate ids only on the tour searches (tools/planner.py refuses one anywhere else)
      const link = { id: l.id, label: l.label, url: put(nights && l.url_dated ? l.url_dated : l.url), why: l.why, region: 'any', aff: sec === 'near' && l.aff ? l.aff : null };
      if (sec === 'where') out.where.push(link); else if (sec === 'stay') out.stay[l.more ? 'more' : 'links'].push(link);
      else if (sec === 'eat') out.eat.links.push(link); else if (sec === 'near') out.near.links.push(link); else out.getting.push(link);
    });
    out.help = opts.from && opts.to && T.getting_help_span ? fill(T.getting_help_span, { from: opts.from, to: opts.to }) : fill(T.getting_help, { when: opts.when || T.when_none });
    return out;
  }

  /* While you're there and Goes well with (RUNBOOK §6t, Planner Plus day 10).   PURE.
     extras(activity, settings, { plan, items, acts, today }) → { nearby: [entry], goes: [entry] }
     plan: this activity's plan (build()); items: the reader's list items by id (from static/list-store.js); acts: planner
     entries by id (activities.json, or the few a page carries). An entry is { id, title, area, url, when, with, planned,
     pick }: `when` is what Add to my year saves ({ date } or { month }), or null with `pick` saying why the reader should
     choose on its own page ('event': it has training; 'fixed': it happens on set dates; 'long': it takes more than an
     afternoon, so more than a free day on a trip; 'date': no date here works). Only an afternoon's activity goes on a trip.
     `planned` is the label of a date or month the reader already gave it (then nothing is offered, so nothing is
     overwritten). Nearby (only for a trip away): activities tied to the same area, each on a free day of THIS trip
     (a stay: its second day on, the first day last; one day: that day; a month: that month), with `with` = this
     activity's id so My year does not flag it as a clash with the trip; for a one-day event with training, the day after
     it, never the event day (`after: true` on the result). Goes well with: each on its own suggested date. */
  function whenLabel(it) {
    if (!it) return '';
    if (it.date) { const u = okUntil(it.date, it.until); return u ? spanLabel(parse(it.date), parse(u)) : longDate(parse(it.date)); }
    return it.month ? monthYear(parse(it.month + '-01')) : '';
  }
  /* Do what they did (RUNBOOK §6x row 22). PURE. storyPlan(activity, listItem, { today }) → what a story page offers for
     the activity tied to it (its "Have a go yourself" activity, `story:`/`guide:` in challenges.yaml), in one press:
     state 'done'  marked done on the reader's list: nothing to plan;
           'in'    already has a day or month (when, label; past: true once it has gone by): shown, never replaced;
           'train' an engine event: its training depends on how active the reader is, which only its own page asks, so the
                   story links there instead of guessing a level;
           'plan'  one press saves suggest()'s answer, the same day or month the activity's own "Plan this" fills in
                   (why fixed | season | any, soon as suggest() gives it). Nothing is stored here. */
  function storyPlan(a, item, opts) {
    if (!a) return null;
    if (item && item.status === 'done') return { state: 'done' };
    if (item && (parse(item.date) || /^\d{4}-\d{2}$/.test(item.month || ''))) {
      const today = todayUTC(opts && opts.today), last = item.date ? parse(okUntil(item.date, item.until) || item.date) : new Date(Date.UTC(+item.month.slice(0, 4), +item.month.slice(5, 7), 0));
      return { state: 'in', when: item.date ? { date: item.date } : { month: item.month }, label: whenLabel(item), past: diffDays(today, last) < 0 };
    }
    if (a.event) return { state: 'train' };
    const s = suggest(a, opts), when = s.date ? { date: s.date } : { month: s.month };
    return { state: 'plan', when, why: s.why, soon: !!s.soon, label: s.date ? longDate(parse(s.date)) : monthYear(parse(s.month + '-01')) };
  }
  function tripWhen(plan, items, self, target, after) {
    if (plan.by_month) return { month: plan.date.slice(0, 7) };
    const taken = new Set();
    Object.keys(items || {}).forEach(k => {
      const it = items[k]; if (!it || it.deleted || k === self || k === target || !it.date) return;
      const end = okUntil(it.date, it.until) || it.date;
      for (let d = it.date; d <= end; d = iso(addDays(parse(d), 1))) taken.add(d);
    });
    const days = [];
    if (plan.until) for (let d = iso(addDays(parse(plan.date), 1)); d <= plan.until; d = iso(addDays(parse(d), 1))) days.push(d);
    if (after) days.push(iso(addDays(parse(plan.date), 1)));   // a one-day event with training: the day after, never race day
    else days.push(plan.date);
    return { date: days.find(d => !taken.has(d)) || days[0] };
  }
  function extras(a, settings, opts) {
    opts = opts || {};
    const plan = opts.plan, items = opts.items || {}, acts = opts.acts || {}, today = iso(todayUTC(opts.today));
    const out = { nearby: [], goes: [] };
    if (!plan || plan.status !== 'ok') return out;
    // A one-day physical event with training (a race, a long walk): the day is the event, so a nearby half-day goes on the
    // day after it instead (`after`: the pages then say so, trip.near_help_after).
    if (a.event && !plan.until && !plan.by_month) out.after = true;
    const entry = (id, area, nearby) => {
      const t = acts[id]; if (!t) return null;
      const e = { id, title: t.title, area: area || '', url: '/list/' + id + '/', when: null, with: nearby ? a.id : '', planned: whenLabel(items[id]), pick: '' };
      if (e.planned) return e;
      if (t.event) { e.pick = 'event'; return e; }
      if (nearby) {
        if (t.dates || t.kind === 'event') { e.pick = 'fixed'; return e; }
        if (t.time !== 'afternoon') { e.pick = 'long'; return e; }   // weeks, months or a year: more than a free day on a trip
        e.when = tripWhen(plan, items, a.id, id, out.after);
      } else {
        const sg = suggest(t, { today });
        if (t.kind === 'event' && sg.why === 'any') { e.pick = 'fixed'; return e; }
        e.when = sg.date ? { date: sg.date } : { month: sg.month };
      }
      // only a date its own plan can work from (not gone by; no training needed, as checked above)
      const b = build(t, settings, Object.assign({ today }, e.when));
      if (b.status !== 'ok') { e.when = null; e.pick = 'date'; }
      return e;
    };
    const away = !!plan.until || (!!a.place_tied && a.kind !== 'habit');
    // the months the trip covers; a nearby activity whose season misses all of them is not offered "while you're there"
    const tripMonths = new Set();
    for (let d = plan.date; d <= (plan.until || plan.date); d = iso(addDays(parse(d), 1))) tripMonths.add(+d.slice(5, 7));
    if (out.after) tripMonths.add(+iso(addDays(parse(plan.date), 1)).slice(5, 7));
    const inSeason = t => !t || !(t.when || []).length || t.when.some(m => tripMonths.has(m));
    if (away) (a.nearby || []).forEach(n => { if (!inSeason(acts[n[0]])) return; const e = entry(n[0], n[1], true); if (e) out.nearby.push(e); });
    (a.goes || []).forEach(id => { if (out.nearby.some(e => e.id === id)) return; const e = entry(id, '', false); if (e) out.goes.push(e); });
    return out;
  }

  /* "Plan it yourself" (RUNBOOK §6t, Planner Plus day 15): the free links, with no dates and nothing saved.   PURE.
     diy(activity, settings, { place, acts }) → { finders, links, trip, nearby, goes }: the official finders for a place
     (23 Nov 2026), the activity's own links (book it, find
     out more), trip() with no dates (the map, journey planners, hotel and food searches, tour searches), and the nearby
     and goes-with activities as links to their own pages (no Add to my year: that is Planner Plus). */
  function diy(a, settings, opts) {
    opts = opts || {};
    const acts = opts.acts || {}, t = trip(a, settings, { place: opts.place });
    const link = (id, area) => (acts[id] ? { id, title: acts[id].title, area: area || '', url: '/list/' + id + '/' } : null);
    const nearby = t.away ? (a.nearby || []).map(n => link(n[0], n[1])).filter(Boolean) : [];
    const goes = (a.goes || []).filter(id => !nearby.some(e => e.id === id)).map(id => link(id)).filter(Boolean);
    return { finders: (a.finders || []).slice(), links: (a.links || []).slice(), trip: t, nearby, goes };
  }

  const RACE_KEPT_FROM = '2026-12-19';   // §6x row 6: plans made from this day keep the race they are for
  const BEGUN_FROM = '2026-12-31';   // a plan made before this keeps its month's 1st as the day (its stored moves stay valid)
  function build(a, settings, opts) {
    opts = opts || {};
    const S = settings.steps, N = settings.notes, today = todayUTC(opts.today);
    let anchor, byMonth = false;
    if (opts.month) { const m = /^(\d{4})-(\d{2})$/.exec(opts.month); anchor = m && parse(m[1] + '-' + m[2] + '-01'); byMonth = !!anchor; }
    else anchor = parse(opts.date);
    if (!anchor) throw new Error('planner: give a date (YYYY-MM-DD) or a month (YYYY-MM)');
    const until = byMonth || a.kind === 'habit' ? '' : okUntil(iso(anchor), opts.until);
    const plan = { version: VERSION, activity: a.id, title: a.title, kind: a.kind, date: iso(anchor), until, by_month: byMonth,
      label: byMonth ? monthYear(anchor) : until ? spanLabel(anchor, parse(until)) : longDate(anchor), made: iso(today), lead_weeks: a.lead_weeks,
      status: 'ok', notes: [], safety: a.safety || '', steps: [] };
    const label = plan.label;
    // a month that has already begun counts as now, not as gone
    if (diffDays(today, byMonth ? new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0)) : anchor) < 0) {
      plan.status = 'past'; plan.notes.push(N.past); return plan;
    }
    // §6x improvement (30 Dec 2026): a month that has already begun (a January plan kept on New Year's Day, or on the
    // 12th) had every step on the 1st, so all of them were "today" or already gone by. Its steps now run from today to a
    // day in the rest of the month: the full run-up if it fits, at most `begun_days` (planner.yaml month_begun_days) and
    // never past the month's last day. plan.date becomes that day (still in the month, so the month reads as before;
    // My year shows a month plan's day as "Some time this month"), so everything that sorts steps before or after the
    // day (moves, Life happened, the calendar file) keeps working. plan.begun marks it.
    const leadDays0 = a.lead_weeks * 7;
    if (byMonth && diffDays(today, anchor) <= 0 && iso(today) >= BEGUN_FROM) {
      const last = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0));
      const room = Math.min(leadDays0, settings.begun_days || 14, Math.max(0, diffDays(today, last)));
      anchor = addDays(today, room);
      plan.date = iso(anchor); plan.begun = true;
    }
    const leadDays = leadDays0, avail = Math.max(0, diffDays(today, anchor));
    const squeeze = avail < leadDays ? avail / leadDays : 1;

    // Training: only from the engine, never shorter than its minimum.
    let trainWeeks = 0;
    if (a.event) {
      const w = Math.floor(avail / 7);
      if (w < a.event.min_weeks) {
        plan.status = 'too_soon';
        plan.earliest = iso(addDays(today, a.event.min_weeks * 7));
        plan.notes.push(fill(N.too_soon, { event: a.event.name, weeks: a.event.min_weeks, earliest: longDate(addDays(today, a.event.min_weeks * 7)) }));
        return plan;   // no plan at all rather than one without enough training
      }
      // the engine's full length for this starting point: its default, or longer where the engine says the default would
      // build too fast from there ("choose more weeks"); only with its dated data and a day, as that is where it shows
      const lv = LEVELS.includes(opts.level) ? opts.level : 'active', TRd = settings.training && settings.training[a.event.id];
      const full = TRd && !byMonth && TRd.full ? Math.max(a.event.weeks, TRd.full[lv] || 0) : a.event.weeks;
      trainWeeks = Math.min(full, w);
      if (trainWeeks < a.event.weeks) plan.notes.push(fill(N.train_short, { event: a.event.name, usual: a.event.weeks, weeks: trainWeeks, min: a.event.min_weeks }));
      if (full > a.event.weeks) {
        plan.notes.push(fill(trainWeeks < full ? N.train_level_short : N.train_level_long, { level: lc(N['level_' + lv]), full, usual: a.event.weeks, earliest: longDate(addDays(today, full * 7)) }));
        if (trainWeeks < full) plan.fuller = iso(addDays(today, full * 7));
      }
    }
    if (plan.begun && avail > 0) plan.notes.push(fill(squeeze < 1 && !a.event ? N.month_begun_squeezed : N.month_begun, { month: label, day: longDate(anchor), weeks: a.lead_weeks }));
    else if (squeeze < 1 && !a.event) plan.notes.push(fill(N.squeezed, { weeks: a.lead_weeks }));
    const when = (a.dates && a.dates.months) || a.when || [];
    // never on the organiser's own published date: that is the date, whatever our reading of the season (29 Nov 2026)
    const onNext = !byMonth && a.dates && a.dates.next && a.dates.next === plan.date;
    if (when.length && !onNext && !when.includes(anchor.getUTCMonth() + 1)) {
      plan.notes.push(fill(N.outside, { date: label, months: monthsText(when), season: a.season || (a.dates && a.dates.note) || '' }).replace(/,? by our reading of its season: ""\./, '.'));
    }

    const vars = { title: a.title, date: label };
    const steps = plan.steps;
    // before the date: squeezed into the time there is, never before today, never after the day before
    const place = (at, flexible) => {
      let off = offset(at, leadDays);
      if (off < 0) { off = Math.round(off * squeeze); if (off >= 0) off = avail > 0 ? -1 : 0; if (-off > avail) off = -avail; }
      return { date: iso(addDays(anchor, off)), flexible };
    };
    const add = (id, strand, at, flexible, s) => steps.push(Object.assign({ id, strand }, place(at, flexible), s));
    const links = ls => (ls || []).map(l => ({ label: l.label, url: l.url, region: l.region || 'any', why: l.why || '', aff: l.aff || (/amazon\./.test(l.url) ? 'amazon' : null) }));
    const strands = new Set(a.strands);

    // 1. The activity's own three start steps, in order. The first is the first day of the plan, the second a week on.
    //    The last: on the day for a one-off afternoon or a habit (it is what you do then); after the start for a longer
    //    course or project (it is the next stretch); in the run-up for anything else. An activity's `start_at` (one of first, second,
    //    ongoing, after_start, day for each step) overrides this.
    //    With an engine plan, a start step about training is not dated on its own: it goes with the engine's training step,
    //    because the engine's plan is the training (house rule).
    const st = a.start || [];
    const lastOnDay = a.time === 'afternoon' || a.kind === 'habit';
    const lastAfter = !lastOnDay && (a.kind === 'skill' || a.kind === 'project');
    const startStrand = t => (strands.has('book') && BOOKISH.test(t) ? 'book' : 'learn');
    let dayDetail = '', travelOwn = false;
    const trainNotes = [];
    // §6x row 18 (22 Dec 2026): a plan made from one event's page leaves out the start steps about choosing an event (start_pick)
    const forRace = !!(opts.race && (a.races || []).some(r => r.id === opts.race));
    st.forEach((t, i) => {
      if (forRace && (a.start_pick || []).indexOf(i) >= 0) return;
      if (a.event && i > 0 && TRAINING.test(t)) { trainNotes.push(t); return; }   // kept, with the engine's training step
      const last = i === st.length - 1;
      const name = a.start_at ? a.start_at[i] : i === 0 ? 'first' : i === 1 ? 'second' : last && lastOnDay ? 'day' : last && lastAfter ? 'after_start' : 'ongoing';
      if (name === 'day') { dayDetail = dayDetail ? dayDetail + ' ' + t : t; return; }
      // 'travel': shown with getting there (e.g. "reserve your train and somewhere to stay"), at the same point in the run-up
      // it then stands in for the general "Sort out getting there" step, so the plan does not say the same thing twice
      if (name === 'travel') travelOwn = true;
      // the first step carries the official finders ("Find one near you", 23 Nov 2026) ahead of the activity's own links
      add('start-' + i, name === 'travel' ? 'travel' : startStrand(t), S[name].at, i > 0, Object.assign({ text: t, why: S[name].why, links: i === 0 ? links(a.finders).concat(links(a.links)) : [] },
        i === 0 && (a.finders || []).length && settings.trip && settings.trip.find_detail ? { detail: settings.trip.find_detail } : {}, name === 'travel' && settings.trip ? { detail: settings.trip.step_detail } : {}));
    });
    // 2. Fixed yearly dates (dates.yaml)
    if (a.dates) add('dates', 'book', S.dates.at, false, { text: S.dates.text, detail: a.dates.note, why: S.dates.why, links: [{ label: a.dates.source.label, url: a.dates.source.url, region: 'any', why: '', aff: null }] });
    // 2b. The organiser's booking window for this year's date (dates.yaml → book; Planner Plus, 17 Nov 2026). The start
    //     step it names is dated by the window, not the run-up: on the day it opens (or today, if open already), never
    //     after its last day (see below for a window with only a last day). Fixed, so My year never moves it. The steps before it, and the dates check, come a week earlier.
    //     A window that has already closed puts the step on today with a note that says so.
    const BW = a.dates && a.dates.book, ws = BW && !byMonth && BW.for === plan.date ? steps.find(s => s.id === 'start-' + BW.step) : null;
    if (ws) {
      const t0 = iso(today);
      // with only a last day: keep the run-up's date if it is in time; if not, a week from today (so a place that may
      // fill is not left to the last day), or the last day if that is sooner
      const wkOn = iso(addDays(today, 7));
      let d = BW.from ? (BW.from > t0 ? BW.from : t0) : ws.date <= BW.by ? ws.date : BW.by < wkOn ? BW.by : wkOn;
      if (BW.by && d > BW.by) d = BW.by;
      if (d < t0) { d = t0; plan.notes.push(fill(N.book_closed, { step: ws.text, by: longDate(parse(BW.by)) })); }
      Object.assign(ws, { date: d, flexible: false, why: S.book_window.why, detail: [ws.detail, BW.note].filter(Boolean).join(' '),
        links: ws.links.concat([{ label: BW.source.label, url: BW.source.url, region: 'any', why: '', aff: null }]) });
      // §6x rows 8-9: the organiser's own date this step is about (the window opening, or else its last day), for email reminders
      const dl = BW.from && BW.from >= t0 ? { on: BW.from, month: BW.from_month ? BW.from.slice(0, 7) : '' } : BW.by && BW.by >= t0 ? { on: BW.by, month: '' } : null;
      if (dl) ws.deadline = Object.assign(dl, { checked: BW.source.checked || '', url: BW.source.url });
      let wk = iso(addDays(parse(d), -7)); if (wk < t0) wk = t0;
      steps.forEach(s => { const m = /^start-(\d+)$/.exec(s.id); if ((s.id === 'dates' || (m && +m[1] < BW.step)) && s.date > wk) s.date = wk; });
    }
    // 2c. "Plan this race" (2 Dec 2026; §6x row 6, 18 Dec 2026). A plan made from a race page keeps the race's id (opts.race,
    //     the list item's `race`): that race's entry and ballot dates from the organiser's page become fixed booking steps on
    //     their own dates, between today and the plan's day (or the end of its month), each saying when we checked it. A date
    //     the organiser gives only as a month sits on the first of that month (or today, if the month has begun) and says the
    //     day is not given yet. A race with no such dates gets one step, at the start, to check the entry dates on the
    //     organiser's page (not when the activity has its own dates.yaml step, which already does that with its source). We
    //     never estimate a date. Plans saved before the race was kept still match a race by its day, as they did.
    //     Ids are entry-<yyyymmdd or yyyymm>-<n among that day's dates>, so a reader's ticks stay with the date.
    if (a.races && S.race_date) {
      const t0 = iso(today), R = opts.race ? a.races.find(r => r.id === opts.race) || null : null;
      const end = byMonth ? iso(new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0))) : iso(anchor);
      // a plan saved before 19 Dec 2026 (no race kept) still matches a race by its day, but only when one race alone has that
      // day; a new plan without a race, or with an id we no longer list, gets no race's dates (review, 18 Dec)
      const sameDay = byMonth || opts.race || iso(today) >= RACE_KEPT_FROM ? [] : a.races.filter(r => r.day && r.day === iso(anchor));
      const rs = R ? [R] : sameDay.length === 1 ? sameDay : [];
      let dated = 0, checked = false;
      rs.forEach(r => {
        const org = { label: fill((r.word === 'route' && N.route_org) || N.race_org, { race: r.name }), url: r.url, region: 'any', why: '', aff: null }, seen = {};
        let n = 0;
        (r.dates || []).forEach(d => {
          let date, key, text;
          if (d.date) {
            if (d.date < t0 || d.date > end) return;
            date = d.date; key = d.date.replace(/-/g, ''); text = fill(S.race_date.text, { race: r.name, what: d.what });
          } else if (d.month && S.race_month) {
            const first = d.month + '-01', last = iso(new Date(Date.UTC(+d.month.slice(0, 4), +d.month.slice(5, 7), 0)));
            if (last < t0 || first > end) return;
            date = first < t0 ? t0 : first; key = d.month.replace(/-/g, ''); text = fill(S.race_month.text, { race: r.name, what: d.what, month: monthYear(parse(first)) });
          } else return;
          seen[key] = (seen[key] || 0) + 1; n++; dated++;
          steps.push({ id: 'entry-' + key + '-' + (seen[key] - 1), strand: 'book', date, flexible: false, text,
            detail: S.race_date.detail ? fill(S.race_date.detail, { checked: longDate(parse(d.checked)) }) : '', why: d.date ? S.race_date.why : S.race_month.why,
            links: [{ label: org.label, url: d.url, region: 'any', why: '', aff: null }],
            // §6x rows 8-9: the organiser's date, with the day we checked it, for email reminders
            deadline: { on: d.date || d.month + '-01', month: d.date ? '' : d.month, checked: d.checked || '', url: d.url } });
        });
        // today, not the start of the run-up: for a race months away, entries can close long before training begins
        if (!n && R && !a.dates && S.race_check) { const RC = (r.word === 'route' && S.route_check) || S.race_check; checked = true; steps.push({ id: 'entry-check', strand: 'book', date: t0, flexible: false, text: fill(RC.text, { race: r.name }), why: fill(RC.why, { word: r.word || 'race' }), links: [org] }); }   // a walk (word 'route') has no entries: check closures and bookings
      });
      if (R) {
        plan.race = { id: R.id, name: R.name, word: R.word || 'race', day: R.day || '' };
        plan.notes.push(fill(dated ? N.race_for : checked ? ((R.word === 'route' && N.route_for_check) || N.race_for_check) : N.race_for_own, { race: R.name }));
        if (R.day && (byMonth ? R.day.slice(0, 7) !== iso(anchor).slice(0, 7) : R.day !== iso(anchor))) plan.notes.push(fill(N.race_day_differs, { race: R.name, day: longDate(parse(R.day)) }));
      }
    }
    // 2d. Books worth reading (2 Dec 2026): one early step in the learn strand, each book linked as an Amazon search
    if ((a.reading || []).length && S.reading && strands.has('learn')) {
      add('reading', 'learn', S.reading.at, true, { text: S.reading.text, why: S.reading.why,
        links: a.reading.map(b => ({ label: b.title + ' (' + b.author + ')', url: b.amazon, region: 'any', why: b.what, aff: 'amazon' })) });
    }
    // 2e. Someone who has done it (2 Dec 2026): the activity's real accounts, halfway through the run-up
    if ((a.inspire || []).length && S.inspire && strands.has('learn')) {
      add('inspire', 'learn', S.inspire.at, true, { text: S.inspire.text, why: S.inspire.why,
        links: a.inspire.map(x => ({ label: x.person + ': ' + x.title + ' (' + x.outlet + ')', url: x.url, region: 'any', why: x.line, aff: null })) });
    }
    // 3. Booking options the activity lists
    if (a.book && a.book.length) add('book', 'book', S.book.at, false, { text: S.book.text, why: S.book.why, links: links(a.book) });
    // 4. Training, from the engine only. With the engine's dated data (settings.training[event], from tools/engine.py
    //    export) and a day, every session is a dated step; for a month, or if the data could not be loaded, the plan
    //    shows only when to start and says why.
    if (a.event && trainWeeks) {
      const level = LEVELS.includes(opts.level) ? opts.level : 'active', W = trainWeeks;
      const TR = settings.training && settings.training[a.event.id];
      const tp = TR && !byMonth ? TR.plans[level + '-' + W] : null;
      if (TR && !byMonth && !tp) throw new Error('planner: the engine has no ' + level + ' plan of ' + W + ' weeks for ' + a.event.id);
      // the engine's week runs Monday to Sunday with the key session on Saturday (slot 5) and the challenge closing the
      // last week; here slot 5 is the reader's own day of the week, and the rest keep their places around it
      const at = (w, slot) => iso(addDays(anchor, -(W - w) * 7 + (slot - 5)));
      steps.push({ id: 'train-start', strand: 'train', date: tp ? at(1, 0) : iso(addDays(anchor, -W * 7)), flexible: false,
        text: fill(S.train_start.text, { weeks: W, event: lc(a.event.name) }), detail: [a.event.prerequisite].concat(trainNotes).filter(Boolean).join(' '),
        why: fill(S.train_start.why, { weeks: W, event: lc(a.event.name) }), links: [], event: a.event.id, weeks: W });
      if (byMonth) plan.notes.push(N.train_month);
      else if (!TR) plan.notes.push(N.train_offline);
      if (tp) {
        const T = TR.t, dn = [0, 1, 2, 3, 4, 5, 6].map(i => DAY_NAMES[addDays(anchor, i - 5).getUTCDay()]);
        const fd = x => String(x).replace(/\{d(\d)\}/g, (m, i) => dn[+i]);
        const tr = plan.train = { event: a.event.id, level, weeks: W, key: TR.key, start: TR.levels[level], draft: TR.draft, intro: fd(TR.intro),
          warn: tp.warn != null ? T[tp.warn] : '', parts: TR.parts.map(x => [fd(x[0]), fd(x[1])]), before: TR.before.slice(), safety: TR.safety.slice(),
          sources: TR.sources.map(x => Object.assign({}, x)), list: [] };
        if (tr.warn) plan.notes.push(tr.warn);
        tp.weeks.forEach((wk, i) => {
          const w = i + 1, ss = [];
          wk[2].forEach(x => {
            const st = { id: 't' + w + '-' + x[0], strand: 'train', date: at(w, x[0]), flexible: false, text: fd(T[x[2]]), detail: fd(T[x[3]]), why: fd(T[x[4]]), links: [], week: w, role: x[1] };
            if (st.date < plan.date) { steps.push(st); ss.push(st.date); }
          });
          tr.list.push({ w, head: fd(T[wk[0]]), bullets: wk[1].map(b => fd(T[b])), from: ss[0] || '', to: ss[ss.length - 1] || '' });
        });
      }
    }
    // 5. Getting there, only for something tied to a place
    if (strands.has('travel') && a.place_tied && !travelOwn) add('travel', 'travel', S.travel.at, true, { text: S.travel.text, detail: settings.trip ? settings.trip.step_detail : '', why: S.travel.why, links: [] });
    // 6. Kit the activity lists: after the first session for a course, two weeks before anything else
    if (a.kit && a.kit.length) {
      // `kit_early` (29 Nov 2026): the kit is needed for the start steps themselves (making a jar of marmalade to enter),
      // so it comes with the first steps, not two weeks before the day
      const k = a.kit_early && S.kit_early ? S.kit_early : a.kind === 'skill' ? S.kit_after : S.kit_before;
      add('kit', 'kit', k.at, true, Object.assign({ text: k.text, why: k.why, links: [], items: a.kit.map(x => Object.assign({ key: kitKey(x.name), name: x.name, why: x.why, url: x.url, aff: /amazon\./.test(x.url) ? 'amazon' : null }, x.type ? { type: x.type } : {})) },
        a.picks && a.picks.options && a.picks.options.length ? { picks: a.picks } : {}));   // row 17: the reviewers' picks travel with the kit list
    }
    // 7. Safety, every line kept
    //    (for a month plan the step is "before you start": there is no single day to be the day before)
    const SF = byMonth && S.safety_month ? S.safety_month : S.safety;
    if (a.safety) add('safety', 'safety', SF.at, false, { text: SF.text, detail: a.safety, why: SF.why, links: [] });
    // 8. The day (or the month)
    const D = byMonth ? (plan.begun && avail > 0 && S.day_month_begun ? S.day_month_begun : S.day_month) : until && S.day_span ? S.day_span : S.day;
    steps.push(Object.assign({ id: 'day', strand: 'day', date: iso(anchor), flexible: false, text: fill(D.text, vars), detail: dayDetail, why: fill(D.why, Object.assign({ day: longDate(anchor) }, vars)), links: [] }, until ? { until } : {}));
    // 9. After: a look back for a habit, a check a month into a longer project
    if (a.kind === 'habit') add('look-back', 'after', S.look_back.at, true, { text: S.look_back.text, why: S.look_back.why, links: [] });
    if (a.kind === 'project' && !a.event && (a.time === 'months' || a.time === 'year')) add('take-stock', 'after', S.take_stock.at, true, { text: S.take_stock.text, why: S.take_stock.why, links: [] });

    steps.forEach((s, i) => { s._i = i; });
    steps.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0) || (STRAND_ORDER[x.strand] - STRAND_ORDER[y.strand]) || x._i - y._i);
    steps.forEach(s => { delete s._i; if (!s.detail) delete s.detail; });
    plan.starts = steps.length ? steps[0].date : plan.date;
    return plan;
  }


  /* ---------------- My year (RUNBOOK §6s, day 4): all of a reader's plans together ----------------
     window(plan, step, today): the days a flexible step may move to. A step before the day stays between the day the plan
     was made (or today, if later) and the day before; a step after the day stays after it (up to 90 days). null = it
     cannot move (not flexible, or already gone by). */
  function window_(plan, st, today) {
    if (!st.flexible || st.date < today) return null;
    const day = plan.date, end = plan.until || day;
    if (st.date < day) { const min = plan.made > today ? plan.made : today, max = iso(addDays(parse(day), -1)); return min <= max ? { min, max } : null; }
    if (st.date > day) { const min = iso(addDays(parse(end), 1)); return { min: min > today ? min : today, max: iso(addDays(parse(end), 90)) }; }
    return null;
  }
  // Where a stored move may land, whatever today is: inside the plan's own run-up, or within 90 days after the day.
  function allowed(plan, st, to) {
    if (!st.flexible || !parse(to)) return false;
    if (st.date < plan.date) return to >= plan.made && to < plan.date;
    if (st.date > plan.date) { const end = plan.until || plan.date; return to > end && to <= iso(addDays(parse(end), 90)); }
    return false;
  }
  // The reader's own marks on one saved plan (ticks and moves, from static/list-store.js). Returns new steps, sorted.
  function applyMarks(plan, item, settings, opts) {
    const N = settings.notes, ticks = (item && item.ticks) || {}, moves = (item && item.moves) || {};
    const steps = plan.steps.map(st => {
      const o = Object.assign({}, st, { done: !!(ticks[st.id] && ticks[st.id].done) });
      // kit items ticked one by one ("Got it", 17 Dec 2026): stored as ticks keyed kit-<name>, so no new data; the kit
      // step counts as done once every item on it is got
      // The step's own Done box (older plans had only that) counts for every item ticked before it or never: so a kit
      // step ticked Done before items could be ticked shows everything got, and unticking it puts them back on the list
      // unless an item was ticked since (review, 17 Dec 2026). The step is Done exactly when every item is got.
      if (st.items && st.items.length) {
        const stp = ticks[st.id];
        o.items = st.items.map(x => {
          const own = x.key && ticks[x.key];
          const got = own && (!stp || (own.at || '') >= (stp.at || '')) ? !!own.done : stp ? !!stp.done : false;
          return Object.assign({}, x, { got });
        });
        o.done = o.items.every(x => x.got);
      }
      const to = moves[st.id] && moves[st.id].date;
      if (to && to !== st.date && st.flexible && allowed(plan, st, to)) {
        o.moved = { from: st.date, by: 'you', why: fill(N.moved_you, { from: longDate(parse(st.date)) }) };
        o.date = to;
      }
      return o;
    });
    return sortSteps(steps);
  }
  function sortSteps(steps) {
    steps.forEach((s, i) => { s._i = i; });
    steps.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0) || (STRAND_ORDER[x.strand] - STRAND_ORDER[y.strand]) || x._i - y._i);
    steps.forEach(s => { delete s._i; });
    return steps;
  }

  /* kitKey(name) → the id a kit item's "Got it" tick is stored under: 'kit-' + the name without brackets, as a slug of
     at most 36 characters (list-store.js step ids are [a-z0-9-]{1,40}). The same thing in two plans has the same key. */
  function kitKey(name) {
    const slug = String(name || '').toLowerCase().replace(/\s*\(.*?\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36).replace(/-+$/, '');
    return 'kit-' + (slug || 'item');
  }
  /* kitList(steps, { today }) → [{ key, name, why, url, aff, type, got, by, need: [{ pid, title, by, got }] }]   PURE.
     My year's kit list (Robin, 17 Dec 2026: "kit lists on the planner; planning should be seamless"): every item in the
     "Get your kit" steps of plans still to come (the plan's day, or the end of its stay or month, not yet past; not
     marked done), gathered by item so a head torch two plans need is listed once with both. `by` is the earliest
     kit-step date among the plans that still need it. Things still to get first, soonest first; things got after. */
  function kitList(steps, opts) {
    const today = iso(todayUTC(opts && opts.today)), end = {}, out = {};
    (steps || []).forEach(s => {
      if (s.strand !== 'day') return;
      const last = s.until || (s.by_month ? iso(new Date(Date.UTC(+s.date.slice(0, 4), +s.date.slice(5, 7), 0))) : s.date);
      if (!end[s.pid] || last > end[s.pid]) end[s.pid] = last;
    });
    (steps || []).forEach(s => {
      if (s.strand !== 'kit' || s.pdone || !s.items || !s.items.length || !end[s.pid] || end[s.pid] < today) return;
      s.items.forEach(x => {
        const k = x.key || kitKey(x.name);
        const o = out[k] || (out[k] = { key: k, type: x.type || null, need: [] });
        if (!o.type && x.type) o.type = x.type;
        o.need.push({ pid: s.pid, title: s.ptitle, by: s.date, got: !!x.got, name: x.name, why: x.why, url: x.url, aff: x.aff || null });
      });
    });
    const list = Object.keys(out).map(k => {
      const o = out[k];
      o.need.sort((a, b) => (a.by < b.by ? -1 : a.by > b.by ? 1 : a.pid < b.pid ? -1 : 1));
      o.got = o.need.every(n => n.got);
      const open = o.need.filter(n => !n.got), lead = (open.length ? open : o.need)[0];
      // the name, reason and shop search are the plan's own that comes first (review: two activities can word the same
      // thing differently, e.g. "Binoculars (8x42)"); each plan keeps its own reason in `need`
      o.by = lead.by; o.name = lead.name; o.why = lead.why; o.url = lead.url; o.aff = lead.aff;
      return o;
    });
    return list.sort((a, b) => (a.got - b.got) || (a.by < b.by ? -1 : a.by > b.by ? 1 : 0) || (a.name < b.name ? -1 : 1));
  }

  /* kitItemsHtml(items, words, { esc, aff, pid, tick }) → the kit list inside a "Get your kit" step, used by the activity
     page and My year alike. Each item: the shop search (affiliate, disclosed by the page), the activity's own reason,
     "Compare what N reviews recommend" where a reviewers' comparison exists (/kit/<type>/, RUNBOOK §6w), and, on a saved
     plan, a "Got it" box (data-kit-got = the item's key, data-kit-pid = the plan). PURE: strings only. */
  function kitItemsHtml(items, W, o) {
    const esc = o.esc, rel = x => (x.aff ? 'sponsored nofollow noopener' : 'noopener');
    return '<ul class="pl-links pl-kit' + (o.cls ? ' ' + o.cls : '') + '">' + (items || []).map(x => '<li' + (x.got ? ' class="is-got"' : '') + '><a href="' + esc(x.aff && o.aff ? o.aff(x.url, x.aff) : x.url) + '" target="_blank" rel="' + rel(x) + '">' + esc(x.name) + '</a>'
      + (o.under ? o.under(x) : '')   // My year's kit list: when, and for which plans (HTML the caller has escaped)
      + (x.whys ? x.whys.map(w => '<span class="pl-lwhy">' + esc(w) + '</span>').join('') : '<span class="pl-lwhy">' + esc(x.why) + '</span>')
      + (x.type ? '<a class="pl-kitcmp" href="/kit/' + esc(x.type.id) + '/">' + esc(fill(W.kit_compare, { n: x.type.n, name: x.type.name.toLowerCase() })) + '</a>' : '')
      + (o.tick && x.key ? '<label class="pl-got"><input type="checkbox" data-kit-got="' + esc(x.key) + '" data-kit-pid="' + esc(o.pid || '') + '"' + (x.got ? ' checked' : '') + '> ' + esc(W.kit_got) + '<span class="sr-only">: ' + esc(x.name) + '</span></label>' : '')
      + '</li>').join('') + '</ul>';
  }

  /* combine(entries, settings, { today }) → { plans, steps, clashes }   PURE.
     entries: [{ id, title, item, activity }]: item is the list item (date | month, plan_made, ticks, moves, status),
     activity the planner entry for a catalogue activity, or null (the reader's own, or no longer listed).
     - Every saved plan is rebuilt with today = the day it was made, then the reader's ticks and moves are applied.
     - Clashes are flagged, never fixed for the reader: two things on the same day; two training plans that overlap.
     - Flexible steps (never training, safety, booking dates or the day itself) are moved automatically, and each says why:
       off the day of another of the reader's plans, and off a day where several plans already have more than
       settings.busy steps. They move to the nearest day that is free, inside their own plan's run-up. A step the reader
       moved or ticked, or one already gone by, stays where it is. */
  function combine(entries, settings, opts) {
    const N = settings.notes, today = iso(todayUTC(opts && opts.today)), BUSY = settings.busy || 3;
    const plans = [], steps = [], clashes = [];
    (entries || []).forEach(e => {
      const it = e.item || {};
      if (!it.date && !it.month) return;
      const until = it.date ? okUntil(it.date, it.until) : '';
      const p = { id: e.id, title: e.title, cid: e.activity ? e.activity.id : null, date: it.date || '', until, month: it.month || '', status: it.status || 'planned',
        label: it.date ? (until ? spanLabel(parse(it.date), parse(until)) : longDate(parse(it.date))) : monthYear(parse(it.month + '-01')), plan: null,
        with: typeof it.with === 'string' ? it.with : '', away: !!until || !!(e.activity && e.activity.place_tied && e.activity.kind !== 'habit') };
      if (e.activity && it.plan_made) {
        const b = build(e.activity, settings, Object.assign({ today: it.plan_made, level: it.level, race: typeof it.race === 'string' ? it.race : '' }, it.date ? { date: it.date, until } : { month: it.month }));
        if (b.status === 'ok' && !b.until) p.until = '';   // e.g. a habit: no stay
        if (b.status === 'ok') p.label = b.label;
        p.plan = b;
        if (b.status === 'ok') applyMarks(b, it, settings, { today }).forEach(st => steps.push(Object.assign(st, { pid: e.id, ptitle: e.title, by_month: b.by_month }, it.status === 'done' ? { pdone: true } : {})));
      } else {
        // a date or month on the list with no saved plan: shown as the day only
        steps.push(Object.assign({ id: 'day', strand: 'day', date: it.date || it.month + '-01', flexible: false, text: e.title, why: '', links: [], done: false, pid: e.id, ptitle: e.title, by_month: !it.date, bare: true }, until ? { until } : {}));
      }
      plans.push(p);
    });
    plans.sort((a, b) => ((a.date || a.month + '-01') < (b.date || b.month + '-01') ? -1 : (a.date || a.month + '-01') > (b.date || b.month + '-01') ? 1 : a.id < b.id ? -1 : 1));
    // Planner Plus day 10: something added from a trip's "While you're there" belongs to that trip while it still falls
    // inside it (same days, or the same month); otherwise it stands on its own again
    const endOf = p => p.until || p.date;
    plans.forEach(p => {
      const t = p.with && p.with !== p.id ? plans.find(x => x.id === p.with) : null;
      const inside = t && (p.date ? !!t.date && p.date >= t.date && p.date <= endOf(t) : !!p.month && (t.month || t.date.slice(0, 7)) === p.month);
      p.with = inside ? t.id : '';
      if (inside) steps.forEach(s => { if (s.pid === p.id && s.strand === 'day') s.with = fill(N.with_trip, { title: t.title }); });
    });
    const sameTrip = (x, y) => x.with === y.id || y.with === x.id || (!!x.with && x.with === y.with);
    const live = plans.filter(p => p.status !== 'done');
    const titles = ps => { const t = ps.map(p => p.title); return t.length < 3 ? t.join(' and ') : t.slice(0, -1).join(', ') + ' and ' + t[t.length - 1]; };

    // Clash: two (or more) things on the same day
    const byDay = {};
    live.filter(p => p.date && !p.until && p.date >= today).forEach(p => { (byDay[p.date] = byDay[p.date] || []).push(p); });
    // things on one trip together are not a clash with each other (only with something else on that day)
    const tripsOn = ps => new Set(ps.map(p => (p.with && ps.some(x => x.id === p.with) ? p.with : p.id))).size;
    Object.keys(byDay).sort().forEach(d => { const ps = byDay[d]; if (tripsOn(ps) > 1) clashes.push({ kind: 'day', date: d, ids: ps.map(p => p.id), text: fill(N.clash_day, { titles: titles(ps), date: longDate(parse(d)) }) }); });
    // Clash: a stay of more than one day that overlaps another of the reader's days or stays
    const dated = live.filter(p => p.date && endOf(p) >= today);
    for (let i = 0; i < dated.length; i++) for (let j = i + 1; j < dated.length; j++) {
      const a = dated[i], b = dated[j];
      if ((!a.until && !b.until) || sameTrip(a, b)) continue;
      const from = a.date > b.date ? a.date : b.date, to = endOf(a) < endOf(b) ? endOf(a) : endOf(b);
      if (from <= to) clashes.push({ kind: 'span', date: from, from, to, ids: [a.id, b.id], text: fill(N.clash_span, { a: a.title, b: b.title, adates: a.label, bdates: b.label }) });
    }
    // Clash: two training plans at once (the engine builds each one on its own)
    const trains = live.filter(p => p.plan && p.plan.status === 'ok').map(p => ({ p, st: steps.find(s => s.pid === p.id && s.strand === 'train') })).filter(x => x.st);
    for (let i = 0; i < trains.length; i++) for (let j = i + 1; j < trains.length; j++) {
      const a = trains[i], b = trains[j];
      const from = a.st.date > b.st.date ? a.st.date : b.st.date, to = a.p.plan.date < b.p.plan.date ? a.p.plan.date : b.p.plan.date;
      if (from <= to && to >= today) clashes.push({ kind: 'train', from, to, ids: [a.p.id, b.p.id], text: fill(N.clash_train, { a: a.p.title, b: b.p.title, from: longDate(parse(from > today ? from : today)), to: longDate(parse(to)) }) });
    }

    // Planner Plus day 10: a trip away over the training sessions of another plan, or ending the day before its key
    // session (the engine's long session). Said as a fact; the reader decides.
    const sessions = id => steps.filter(s => s.pid === id && s.week && s.date >= today);
    // (something added to a trip is covered by the trip's own note)
    live.filter(p => p.date && p.away && !p.with && endOf(p) >= today).forEach(t => {
      trains.forEach(({ p: r }) => {
        if (r.id === t.id || !r.plan.train) return;
        const ss = sessions(r.id), on = ss.filter(s => s.date >= t.date && s.date <= endOf(t)), key = r.plan.train.key;
        if (on.length) {
          const k = on.find(s => s.role === 'long');
          clashes.push({ kind: 'trip', date: t.date, ids: [t.id, r.id], text: fill(N.trip_train, { a: t.title, dates: t.label, n: on.length === 1 ? 'one' : on.length, b: r.title,
            key: k ? fill(N.trip_train_key, { key, day: longDate(parse(k.date)) }) : '' }) });
          return;
        }
        const next = iso(addDays(parse(endOf(t)), 1)), k = ss.find(s => s.date === next && s.role === 'long');
        if (k) clashes.push({ kind: 'trip', date: t.date, ids: [t.id, r.id], text: fill(N.trip_train_eve, { a: t.title, dates: t.label, key, b: r.title, day: longDate(parse(k.date)) }) });
      });
    });

    // Moving flexible steps
    const dayOf = {};   // date → the reader's things on that day (date plans only; every day of a stay)
    live.filter(p => p.date).forEach(p => { for (let d = p.date; d <= endOf(p); d = iso(addDays(parse(d), 1))) (dayOf[d] = dayOf[d] || []).push(p); });
    const count = {}, pidsOn = {};
    steps.forEach(s => { count[s.date] = (count[s.date] || 0) + 1; (pidsOn[s.date] = pidsOn[s.date] || new Set()).add(s.pid); });
    const planOf = id => plans.find(p => p.id === id);
    const otherDay = (date, pid) => (dayOf[date] || []).filter(p => p.id !== pid);
    const free = (date, pid) => !otherDay(date, pid).length && (count[date] || 0) < BUSY;
    const movable = s => s.flexible && !s.moved && !s.done && !s.bare && s.date >= today;
    function relocate(s, why, other) {
      const p = planOf(s.pid), w = window_(p.plan, s, today); if (!w) return false;
      const after = s.date > p.plan.date;
      for (let k = 1; k <= 10; k++) {
        for (const d of after ? [k, -k] : [-k, k]) {
          const to = iso(addDays(parse(s.date), d));
          if (to < w.min || to > w.max || !free(to, s.pid)) continue;
          count[s.date]--; count[to] = (count[to] || 0) + 1; (pidsOn[to] = pidsOn[to] || new Set()).add(s.pid);
          s.moved = { from: s.date, by: why, why: fill(why === 'day' ? N.moved_day : N.moved_busy, { from: longDate(parse(s.date)), other, n: BUSY }) };
          s.date = to; return true;
        }
      }
      return false;
    }
    // the plans whose own day is furthest off have the most room, so their steps move first
    const order = plans.map(p => p.id).reverse();
    const queue = steps.filter(movable).sort((x, y) => order.indexOf(x.pid) - order.indexOf(y.pid) || (x.date < y.date ? -1 : 1));
    queue.forEach(s => { const o = otherDay(s.date, s.pid); if (o.length) relocate(s, 'day', titles(o)); });
    queue.forEach(s => { if (!s.moved && count[s.date] > BUSY && pidsOn[s.date].size > 1) relocate(s, 'busy', ''); });

    return { plans, steps: sortSteps(steps), clashes };
  }

  /* shared(activity, snap, ticks, settings, { today }) → { status, label, past, sessions, steps }   PURE. Plan together
     (RUNBOOK §6x row 12): a plan shared with a group, rebuilt exactly as the sharer's own (build() with today = the day it
     was made, so everyone in the group sees the same steps on the same days), with the group's own ticks on it (from
     static/list-store.js → sharedPlan(), the group's ticks { stepId: { done, at } }). Training sessions are left out (each
     person trains to their own plan in My year); `sessions` says how many there were. Moves are the sharer's own and are not
     shared. status: 'ok', or build()'s 'past' / 'too_soon'; with no activity, 'gone' (no longer listed). */
  function shared(a, snap, ticks, settings, opts) {
    if (!a || !snap || !snap.plan_made || (!snap.date && !snap.month)) return { status: 'gone', label: '', past: false, sessions: 0, steps: [] };
    const today = iso(todayUTC(opts && opts.today));
    const b = build(a, settings, Object.assign({ today: snap.plan_made, level: snap.level, race: snap.race || '' }, snap.date ? { date: snap.date, until: snap.until } : { month: snap.month }));
    const end = snap.date ? (b.until || snap.date) : iso(new Date(Date.UTC(+snap.month.slice(0, 4), +snap.month.slice(5, 7), 0)));
    if (b.status !== 'ok') return { status: b.status, label: b.label, past: end < today, sessions: 0, steps: [] };
    const all = applyMarks(b, { ticks: ticks || {} }, settings, { today });
    return { status: 'ok', label: b.label, past: end < today, sessions: all.filter(st => st.week).length, steps: all.filter(st => !st.week) };
  }

  /* upcoming(combined, { today, days }) → { now, soon, late, next }   PURE. The app's Today card (RUNBOOK §6t row 18).
     combined is what combine() gives. now: the get-ready and training steps dated today that are not ticked off;
     soon: the same for the `days` days after today (default 6, so a week with today); late: how many such steps before
     today are not ticked off; next: the nearest day of a plan (strand 'day') that has not gone by, so a stay still under
     way and a month plan in this month count. A plan marked done is left out altogether. Nothing is reworded: the
     steps are combine()'s own objects. */
  function upcoming(c, opts) {
    opts = opts || {};
    const today = iso(todayUTC(opts.today)), n = opts.days == null ? 6 : Math.max(0, opts.days), end = iso(addDays(parse(today), n));
    const over = new Set(((c && c.plans) || []).filter(p => p.status === 'done').map(p => p.id));
    const live = ((c && c.steps) || []).filter(s => !over.has(s.pid) && !s.done);
    const work = live.filter(s => s.strand !== 'day' && !s.bare);
    const next = live.find(s => s.strand === 'day' && (s.by_month ? s.date.slice(0, 7) >= today.slice(0, 7) : (s.until || s.date) >= today)) || null;
    return { now: work.filter(s => s.date === today), soon: work.filter(s => s.date > today && s.date <= end), late: work.filter(s => s.date < today).length, next };
  }

  /* thisWeek(combined, { today, days, ask }) → rows   PURE. "This week" at the top of My year (RUNBOOK §6x row 3).
     One row per plan not marked done, so each plan shows the one thing to do next:
       kind 'due'     its first step not ticked off is dated today or in the `days` days after (default 6, a week with today);
       kind 'waiting' that step's day has gone by and it is not ticked off (said plainly, never as a telling-off);
       kind 'day'     every step is ticked (or there are none) and the plan's own day falls in the week;
       kind 'next'    nothing this week: the first step not ticked off, whenever it is;
       kind 'ready'   every step is ticked and the day is after the week;
       kind 'later'   a date on the list with no saved plan (so no steps), after the week;
       kind 'ask'     the plan's day (or month, or stay) ended in the last `ask` days (default 30) and it is not marked done:
                      the page asks whether it happened. Plans that ended longer ago are left out.
     A step is combine()'s own object (`step`), never reworded; `more` is how many more steps of that plan fall due in the
     week. A plan with no saved steps (a date on the list only) gives 'day' in the week or 'ask' after it.
     Order: 'due' and 'waiting' and 'day' by date, then 'ask', then 'next' and 'ready' by date. */
  function thisWeek(c, opts) {
    opts = opts || {};
    const today = iso(todayUTC(opts.today)), n = opts.days == null ? 6 : Math.max(0, opts.days), end = iso(addDays(parse(today), n));
    const back = iso(addDays(parse(today), -(opts.ask == null ? 30 : opts.ask)));
    const plans = (c && c.plans) || [], steps = (c && c.steps) || [], rows = [];
    plans.forEach(p => {
      if (p.status === 'done') return;
      const own = steps.filter(s => s.pid === p.id), day = own.find(s => s.strand === 'day');
      // the last day of the plan: a stay's last day, a month's last day, else the day itself
      const last = p.month && !p.date ? iso(new Date(Date.UTC(+p.month.slice(0, 4), +p.month.slice(5, 7), 0))) : p.until || p.date;
      const first = p.date || p.month + '-01';
      if (!last) return;
      if (last < today) { if (last >= back) rows.push({ pid: p.id, kind: 'ask', date: last, step: day || null, more: 0 }); return; }
      const work = own.filter(s => s.strand !== 'day' && !s.bare && !s.done);
      const next = work[0];
      if (next && next.date <= end) {
        rows.push({ pid: p.id, kind: next.date < today ? 'waiting' : 'due', date: next.date, step: next, more: work.filter(s => s !== next && s.date <= end).length });
        return;
      }
      if (first <= end) { rows.push({ pid: p.id, kind: 'day', date: first, at: first < today ? today : first, step: day || null, more: 0 }); return; }
      // 'ready' only when there were steps and all are ticked; a date with no saved plan is just 'later'
      const had = own.some(s => s.strand !== 'day' && !s.bare);
      rows.push(next ? { pid: p.id, kind: 'next', date: next.date, step: next, more: 0 } : { pid: p.id, kind: had ? 'ready' : 'later', date: first, step: day || null, more: 0 });
    });
    const band = r => (r.kind === 'ask' ? 1 : r.kind === 'next' || r.kind === 'ready' || r.kind === 'later' ? 2 : 0);
    const at = r => r.at || r.date;   // a month or stay already under way sorts as today, but keeps its own first day
    return rows.sort((x, y) => band(x) - band(y) || (at(x) < at(y) ? -1 : at(x) > at(y) ? 1 : x.pid < y.pid ? -1 : 1));
  }

  /* catchUp(c, pid, { today }) → { moves, fixed, sessions, left, room }   PURE. "Life happened" (RUNBOOK §6x row 16,
     21 Dec 2026). c is combine()'s answer. For one plan not marked done whose day has not gone: the get-ready steps whose
     day has gone by and that are not ticked off. Those that may move (flexible: never a booking or organiser's date,
     safety or the day itself) are spread from today, a day or two apart, inside the plan's own run-up (allowed(): never on
     or after the day); `moves` [{ id, from, to }] are saved by the page through DDRList.shift, so nothing new is stored.
     `fixed`: gone-by steps that cannot move (an organiser's date, a booking): named, so the reader can check them.
     `sessions`: training sessions gone by (never moved: the engine's plan goes on from today). `left`: flexible steps that
     did not fit before the day (room is false then: the page offers a later day instead). Never a step already moved by
     the reader. Nothing about lateness is said: the page says what is now when. */
  function catchUp(c, pid, opts) {
    const today = iso(todayUTC(opts && opts.today));
    const p = ((c && c.plans) || []).find(x => x.id === pid), out = { moves: [], fixed: [], sessions: 0, left: [], room: true };
    if (!p || p.status === 'done' || !p.plan || p.plan.status !== 'ok') return out;
    const day = p.plan.date;
    if (day <= today) return out;
    const own = c.steps.filter(s => s.pid === pid && s.strand !== 'day' && !s.bare && !s.done && s.date < today);
    out.sessions = own.filter(s => s.week).length;
    const orig = Object.fromEntries(p.plan.steps.map(s => [s.id, s]));
    const can = own.filter(s => !s.week && s.flexible && orig[s.id] && orig[s.id].date < day && !(s.moved && s.moved.by === 'you'));
    // fixed: only what cannot move by its nature (review: a step the reader moved themselves is neither fixed nor moved)
    out.fixed = own.filter(s => !s.week && !can.includes(s) && !(s.flexible && s.moved && s.moved.by === 'you')).map(s => ({ id: s.id, text: s.text, date: s.date }));
    if (!can.length) return out;
    const avail = diffDays(parse(today), parse(day));   // days from today up to (not including) the day
    const gap = Math.max(1, Math.min(2, Math.floor(avail / can.length)));
    // review: catching up on several plans must not pile everything onto today; a day with `busy` steps already is skipped
    const BUSY = (opts && opts.busy) || 3, load = {};
    c.steps.forEach(s => { if (!s.done && s.date >= today) load[s.date] = (load[s.date] || 0) + 1; });
    let next = today;
    can.forEach(s => {
      let to = next;
      while (to < day && (load[to] || 0) >= BUSY) to = iso(addDays(parse(to), 1));
      if (to < day && allowed(p.plan, orig[s.id], to)) { out.moves.push({ id: s.id, from: s.date, to, text: s.text }); load[to] = (load[to] || 0) + 1; next = iso(addDays(parse(to), gap)); }
      else out.left.push({ id: s.id, text: s.text, date: s.date });
    });
    out.room = !out.left.length;
    return out;
  }

  /* doneList(items, { year }) → [{ id, on, item }]   PURE. "Done this year" on My year (RUNBOOK §6x row 3).
     items: the list's live items (DDRList.live). An item counts when its status is 'done' and the day it was marked done
     (`done_on`, kept by list-store.js from 17 Dec 2026) is in `year`. A done item from before that has no `done_on`; it
     counts only when its own planned day (the last day of a stay, the month of a month plan) is in `year`, and then `on`
     is that day and `planned` is true, so the page can say it was the day planned rather than invent when it was done.
     Across New Year (31 Dec 2026): a plan whose own planned day (as above) is in an earlier year than the day it was
     marked done (a New Year's Eve plan ticked on 1 January, a December trip ticked off in January) counts in its planned
     year, on that day, with `planned` true: the reader is saying it happened then, so it is in that year's picture.
     Newest first. */
  function doneList(items, opts) {
    const y = String((opts && opts.year) || ''), out = [];
    (items || []).forEach(it => {
      if (!it || it.deleted || it.status !== 'done') return;
      const d = it.until || it.date || (it.month ? iso(new Date(Date.UTC(+it.month.slice(0, 4), +it.month.slice(5, 7), 0))) : '');
      const on = it.month && !it.date ? it.month : d;
      if (it.done_on && !(d && d.slice(0, 4) < it.done_on.slice(0, 4))) { if (it.done_on.slice(0, 4) === y) out.push({ id: it.id, on: it.done_on, item: it }); return; }
      if (d && d.slice(0, 4) === y) out.push({ id: it.id, on, item: it, planned: true });
    });
    return out.sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : a.id < b.id ? -1 : 1));
  }

  /* review(items, byId, { year }) → { year, n, list, cats, months }   PURE. "Your year on one page" (RUNBOOK §6x row 15,
     21 Dec 2026): only what the reader marked done in that year (doneList()'s rule: the day they marked it, or for older
     done items the day they planned), newest first. cats: the activities' topics with how many of each, most first (ties
     by topic id); months: how many different months had something done. The reader's own things count, without a topic.
     Nothing is estimated and nothing is compared with anyone else. */
  function review(items, byId, opts) {
    const y = (opts && opts.year) || '', list = [], cats = {}, months = new Set();
    doneList(items, { year: y }).forEach(x => {
      const it = x.item, a = it.cid ? (byId || {})[it.cid] : null;
      const title = it.cid ? (a ? a.title : null) : it.title;
      if (!title) return;
      list.push({ id: it.id, cid: it.cid || '', title, on: x.on, planned: !!x.planned });
      if (a && a.category) cats[a.category] = (cats[a.category] || 0) + 1;
      months.add(x.on.slice(0, 7));
    });
    return { year: String(y), n: list.length, list, cats: Object.keys(cats).map(id => ({ id, n: cats[id] })).sort((p, q) => q.n - p.n || (p.id < q.id ? -1 : 1)), months: months.size };
  }

  /* wall(combined, { year, today }) → { year, n, months, list }   PURE. Print my year (RUNBOOK §6x row 21, 23 Dec 2026):
     a wall planner of one calendar year from what combine() gives (so the same days and steps My year shows).
     list: every plan whose day (or stay, or month) touches the year, in date order, each with
       id, cid, title, label (combine()'s own), first (its first day), start ('YYYY-MM'), done (marked done),
       step: its first get-ready step not ticked off ({ text, date, strand }, combine()'s own words, never reworded), or null;
       ready: it had get-ready steps and every one is ticked; sessions: training sessions from today not ticked, and
       train: the first of their days; bare: a day on the list with no saved steps.
     months: twelve { month: 'YYYY-MM', plans: [{ row, from }], prep } — a plan sits in every month its day, stay or month
       touches (`from` true in the month it starts); prep: get-ready steps (not training) dated that month and not
       ticked, for plans not marked done. Nothing is estimated: a plan with no steps is shown as its day only. */
  function wall(c, opts) {
    opts = opts || {};
    const y = String(opts.year || ''), today = iso(todayUTC(opts.today));
    const plans = (c && c.plans) || [], steps = (c && c.steps) || [];
    const ms = Array.from({ length: 12 }, (_, i) => ({ month: y + '-' + String(i + 1).padStart(2, '0'), plans: [], prep: 0 }));
    const endOfMonth = m => iso(new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)));
    const list = [];
    plans.forEach(p => {
      const first = p.date || (p.month ? p.month + '-01' : '');
      if (!first) return;
      const last = p.date ? (p.until || p.date) : endOfMonth(p.month);
      if (last.slice(0, 4) < y || first.slice(0, 4) > y) return;
      const own = steps.filter(s => s.pid === p.id && s.strand !== 'day' && !s.bare);
      const prep = own.filter(s => !s.week), done = p.status === 'done';
      const next = done ? null : prep.find(s => !s.done) || null;
      const ses = done ? [] : own.filter(s => s.week && !s.done && s.date >= today);
      const row = { id: p.id, cid: p.cid || '', title: p.title, label: p.label, first, start: first.slice(0, 7), done,
        step: next ? { text: next.text, date: next.date, strand: next.strand } : null, ready: !done && !next && prep.length > 0,
        sessions: ses.length, train: ses.length ? ses[0].date : '', bare: !own.length };
      list.push(row);
      ms.forEach(m => { if (m.month >= first.slice(0, 7) && m.month <= last.slice(0, 7)) m.plans.push({ row, from: m.month === row.start }); });
    });
    const live = new Set(plans.filter(p => p.status !== 'done').map(p => p.id));
    steps.forEach(s => {
      if (s.strand === 'day' || s.bare || s.week || s.done || !live.has(s.pid) || s.date.slice(0, 4) !== y) return;
      ms[+s.date.slice(5, 7) - 1].prep++;
    });
    list.sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : a.id < b.id ? -1 : 1));
    ms.forEach(m => m.plans.sort((a, b) => (a.row.first < b.row.first ? -1 : a.row.first > b.row.first ? 1 : a.row.id < b.row.id ? -1 : 1)));
    return { year: y, n: list.length, months: ms, list };
  }

  /* wallYears(combined, { today }) → { years, pick }   PURE. Which years Print my year offers: this year and each later
     year with a plan in it (at most three), and the one to show first: next year from 1 December when it has plans,
     else this year. */
  function wallYears(c, opts) {
    const today = iso(todayUTC(opts && opts.today)), y = +today.slice(0, 4), has = {};
    ((c && c.plans) || []).forEach(p => {
      const first = p.date || (p.month ? p.month + '-01' : ''); if (!first) return;
      const last = p.date ? (p.until || p.date) : first;
      for (let k = +first.slice(0, 4); k <= +last.slice(0, 4); k++) has[k] = true;
    });
    const years = [y].concat(Object.keys(has).map(Number).filter(k => k > y).sort((a, b) => a - b)).slice(0, 3);
    const pick = today.slice(5) >= '12-01' && has[y + 1] ? y + 1 : y;
    return { years, pick };
  }

  /* ---------------- Add to my calendar (RUNBOOK §6s, day 5) ----------------
     ics(groups, settings, { today, stamp, site, name }) → the text of an iCalendar (.ics) file.   PURE.
     groups: [{ id, cid, title, by_month, label, steps }], one per plan (steps as build/applyMarks/combine give them).
     One all-day event per step from today on that is not ticked off; a month plan's day sits on the 1st (or, for a month
     already begun when the plan was made, on the day build() gives it) and says
     "some time in <month>". Every word is the step's own (text, detail, why, links, kit) or content/planner.yaml →
     notes.cal_*. Links are written plain, without affiliate tags: the plan page, where the disclosure is shown, carries
     those. No alarms: the reader's own calendar decides about reminders. UIDs are stable per activity and step, so a
     calendar that honours them updates a step when the file is added again rather than copying it. */
  const utf8len = ch => { const c = ch.codePointAt(0); return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; };
  function fold(line) {   // at most 75 octets a line; a continuation line starts with one space; never split a character
    const out = []; let cur = '', bytes = 0;
    for (const ch of line) { const b = utf8len(ch); if (bytes + b > 75) { out.push(cur); cur = ' '; bytes = 1; } cur += ch; bytes += b; }
    out.push(cur); return out.join('\r\n');
  }
  const icsText = s => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
  const icsDate = s => s.replace(/-/g, '');
  const uidPart = s => String(s).replace(/[^A-Za-z0-9._-]/g, '-');
  function ics(groups, settings, opts) {
    opts = opts || {};
    const N = settings.notes, today = iso(todayUTC(opts.today)), site = (opts.site || 'https://dontdieretired.com').replace(/\/$/, '');
    const stamp = opts.stamp || new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Don\'t Die Retired//My year//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
    if (opts.name) L.push('X-WR-CALNAME:' + icsText(opts.name));
    // a subscribed calendar (day 17's live feed): how often calendar apps should look again (RFC 7986, and Outlook's own)
    if (/^PT\d{1,2}H$/.test(opts.refresh || '')) L.push('REFRESH-INTERVAL;VALUE=DURATION:' + opts.refresh, 'X-PUBLISHED-TTL:' + opts.refresh);
    let count = 0;
    (groups || []).forEach(g => {
      const page = g.cid ? site + '/list/' + encodeURIComponent(g.cid) + '/#plan' : site + '/list/#mine';
      (g.steps || []).forEach(st => {
        if (st.done || st.date < today) return;
        const isDay = st.strand === 'day';
        const summary = isDay ? (g.by_month ? fill(N.cal_day_month, { title: g.title, month: g.label }) : g.title) : fill(N.cal_step, { title: g.title, text: st.text });
        const body = [];
        if (isDay && st.text && st.text !== g.title) body.push(st.text);
        if (st.detail) body.push(st.detail);
        (st.items || []).forEach(x => body.push(x.name + (x.why ? ': ' + x.why : '') + '\n' + x.url));
        (st.links || []).forEach(l => body.push(l.label + (l.region === 'uk' ? ' (UK)' : l.region === 'us' ? ' (US)' : '') + '\n' + l.url));
        if (st.why && !st.bare) body.push(fill(st.week ? N.cal_why_train : N.cal_why, { why: st.why }));
        if (st.moved) body.push(st.moved.why);
        body.push(fill(N.cal_plan, { url: page }));
        const end = iso(addDays(parse(isDay && st.until ? st.until : st.date), 1));   // a stay is one block
        L.push('BEGIN:VEVENT', 'UID:ddr-' + uidPart(g.cid || g.id) + '-' + uidPart(st.id) + '@dontdieretired.com', 'DTSTAMP:' + stamp,
          'DTSTART;VALUE=DATE:' + icsDate(st.date), 'DTEND;VALUE=DATE:' + icsDate(end),
          'SUMMARY:' + icsText(summary), 'DESCRIPTION:' + icsText(body.join('\n\n')), 'URL:' + page,
          'TRANSP:' + (isDay ? 'OPAQUE' : 'TRANSPARENT'), 'END:VEVENT');
        count++;
      });
    });
    L.push('END:VCALENDAR');
    return { text: L.map(fold).join('\r\n') + '\r\n', count };
  }

  /* ---------------- The whole year as one calendar (Planner Plus day 17) ----------------
     calendar(items, settings, byId, { today, stamp, site, name }) → { text, count, plans }.   PURE.
     items: the live things on a list (DDRList.live(list)); byId: activity id → planner entry; settings.training as
     My year loads it. Every plan still to come, exactly as My year shows it (combine(): clashes, moves, ticks), through
     ics(). Used by My year's "Add to my calendar" and by the members' live calendar feed on the accounts Worker, so the
     file and the feed can never differ. */
  function calendar(items, settings, byId, opts) {
    opts = opts || {};
    const entries = (items || []).filter(it => it && (it.date || it.month)).map(it => {
      const a = it.cid ? (byId[it.cid] || null) : null;
      return { id: it.id, title: it.cid ? (a ? a.title : null) : it.title, item: it, activity: a };
    }).filter(e => e.title);   // an activity we no longer list has no title to show
    const all = combine(entries, settings, { today: opts.today });
    const groups = all.plans.filter(p => p.status !== 'done').map(p => ({ id: p.id, cid: p.cid, title: p.title, by_month: !p.date, label: p.label,
      steps: all.steps.filter(s => s.pid === p.id) }));
    const f = ics(groups, settings, opts);
    return { text: f.text, count: f.count, plans: groups.length };
  }

  /* ---------------- Email reminders (Planner Plus, RUNBOOK §6x rows 8-9, 20 Dec 2026) ----------------
     reminders(items, settings, byId, { today, steps, weekly, fresh }) → { deadlines, first, week }   PURE.
     items, settings and byId as calendar() takes them; the plans are combined exactly as My year shows them (moves, ticks).
     Nothing is reworded: each row carries combine()'s own step, and the worker's email only lays them out.
     - deadlines (steps on): a step with an organiser's date (step.deadline: a race's entry or ballot date, or a booking
       window from dates.yaml) whose date is exactly 14 or 3 days after today and which is not ticked off.
       { pid, title, step, days, on, month, checked, url, stale }: `stale` when the day we checked it is more than `fresh`
       days ago (default 60) or unknown, and then the email gives no date, only "check the dates on the organiser's page".
     - first (steps on): a plan's first step (the earliest that is not the day itself), on its own day, not ticked off.
       Training sessions never count (the engine's plan has its own rhythm), so a plan gives at most one such email.
     - week (weekly on, and only on a Monday, or any day with anyDay: the account page's "send me today's email now"): "This week" as My year shows it (thisWeek()), the rows due this week
       ('due') and plans whose day falls in it ('day'). Steps waiting from earlier weeks are left out: a reminder
       invites, it does not tell anyone off.
     Plans marked done, and the reader's own things with no plan, give no reminders except their day in the weekly note. */
  function reminders(items, settings, byId, opts) {
    opts = opts || {};
    const today = iso(todayUTC(opts.today)), fresh = opts.fresh == null ? 60 : opts.fresh;
    const out = { deadlines: [], first: [], week: [], after: [] };
    if (!opts.steps && !opts.weekly && !opts.after) return out;
    const entries = (items || []).filter(it => it && (it.date || it.month)).map(it => {
      const a = it.cid ? (byId[it.cid] || null) : null;
      return { id: it.id, title: it.cid ? (a ? a.title : null) : it.title, item: it, activity: a };
    }).filter(e => e.title);
    const c = combine(entries, settings, { today });
    const live = c.plans.filter(p => p.status !== 'done'), byPid = Object.fromEntries(live.map(p => [p.id, p]));
    if (opts.steps) {
      c.steps.forEach(st => {
        const p = byPid[st.pid], d = st.deadline;
        if (!p || st.done || !d || !parse(d.on)) return;
        const days = diffDays(parse(today), parse(d.on));
        if (days !== 14 && days !== 3) return;
        const ck = parse(d.checked), stale = !ck || diffDays(ck, parse(today)) > fresh;
        out.deadlines.push({ pid: p.id, title: p.title, step: st, days, on: d.on, month: d.month || '', checked: d.checked || '', url: d.url || '', stale });
      });
      live.forEach(p => {
        const own = c.steps.filter(s => s.pid === p.id && s.strand !== 'day' && !s.bare && !s.week);
        const first = own[0];   // steps come sorted by date
        if (first && first.date === today && !first.done) out.first.push({ pid: p.id, title: p.title, step: first });
      });
    }
    // §6x row 17 (21 Dec 2026): the morning after a plan's last day (a stay's last day; a month plan's last day of the
    // month), if it is not marked done, "Did it happen?", with the activity's page for how to carry on. Once only: on
    // that one morning.
    if (opts.after) {
      const yday = iso(addDays(parse(today), -1));
      live.filter(p => p.plan && p.plan.status === 'ok').forEach(p => {   // review: saved plans only, never a bare date or the reader's own thing
        const last = p.month && !p.date ? iso(new Date(Date.UTC(+p.month.slice(0, 4), +p.month.slice(5, 7), 0))) : p.until || p.date;
        if (last === yday) out.after.push({ pid: p.id, title: p.title, label: p.label, cid: p.cid || '' });
      });
    }
    if (opts.weekly && (opts.anyDay || parse(today).getUTCDay() === 1)) {
      thisWeek(c, { today }).forEach(r => {
        if (r.kind !== 'due' && r.kind !== 'day') return;
        const p = byPid[r.pid]; if (!p) return;
        // an organiser's date (step.deadline) last checked over `fresh` days ago: the email names no date for it (review)
        const d = r.kind === 'due' && r.step && r.step.deadline, ck = d && parse(d.checked);
        const stale = !!d && (!ck || diffDays(ck, parse(today)) > fresh);
        out.week.push({ pid: p.id, title: p.title, kind: r.kind, date: r.at || r.date, label: p.label, by_month: !p.date, step: r.step, more: r.more, stale, url: d ? d.url || '' : '' });
      });
    }
    return out;
  }

  /* ---------------- Tell me when the dates are out (Planner Plus, inside reminders; RUNBOOK §6x row 19, 22 Dec 2026) ----------------
     A member may watch an activity whose dates we keep (content/dates.yaml: its next date and booking window), or one race
     it plans (a hub race's entry dates). The list keeps { on, race, known } (static/list-store.js → watch()). watched() finds
     the dates to tell them about, once: checked on the organiser's page within `fresh` days (60) of today, still to come,
     and not among the `known` values they could already see when they asked (review: not "checked on or after `on`", since
     a date checked before someone asked may only have reached the site after they asked). Every word is the sourced
     data's own (dates.yaml's note, the booking note, the race's entry wording); nothing is estimated.   PURE. */
  function watchFacts(a, race) {
    if (!a) return [];
    if (race) {
      const r = (a.races || []).find(x => x.id === race); if (!r) return [];
      return (r.dates || []).filter(d => d.date || d.month).map(d => ({ kind: 'entry', value: d.date || d.month, on: d.date || '', month: d.date ? '' : d.month,
        last: d.date || iso(new Date(Date.UTC(+d.month.slice(0, 4), +d.month.slice(5, 7), 0))), text: d.what || '', url: d.url || '', checked: d.checked || '' }));
    }
    const D = a.dates, out = []; if (!D) return out;
    if (D.next && D.next_src) out.push({ kind: 'next', value: D.next, on: D.next, month: '', last: D.next, text: D.note || '', url: D.next_src.url || '', checked: D.next_src.checked || '' });
    const b = D.book;
    if (b && (b.from || b.by) && b.source) {
      const from = b.from ? (b.from_month ? b.from.slice(0, 7) : b.from) : '';
      const last = b.by || (b.from_month ? iso(new Date(Date.UTC(+b.from.slice(0, 4), +b.from.slice(5, 7), 0))) : b.from);
      out.push({ kind: 'book', value: [from, b.by].filter(Boolean).join('..'), on: b.by || (b.from_month ? '' : b.from), month: !b.by && b.from_month ? from : '', from, by: b.by || '',
        last, text: b.note || '', url: b.source.url || '', checked: b.source.checked || '' });
    }
    return out;
  }
  // may this activity (or this race of it) be watched? Only where dates can come: dates.yaml keeps it, or the race is one it plans
  const watchable = (a, race) => !!a && (race ? (a.races || []).some(x => x.id === race) : !!a.dates);
  // the date values on show now, kept with the watch so a date the reader could already see is never "new"
  const watchKnown = (a, race) => watchFacts(a, race).map(f => f.value).slice(0, 12);
  function watched(items, byId, opts) {
    opts = opts || {};
    const today = iso(todayUTC(opts.today)), fresh = opts.fresh == null ? 60 : opts.fresh, out = [];
    (items || []).forEach(it => {
      const w = it && it.watch; if (!w || it.deleted || it.status === 'done' || !it.cid || !parse(w.on)) return;
      const a = byId[it.cid]; if (!a) return;
      const known = new Set(w.known || []);
      const facts = watchFacts(a, w.race).filter(f => {
        const ck = parse(f.checked);
        return ck && diffDays(ck, parse(today)) <= fresh && f.last >= today && !known.has(f.value);
      });
      if (!facts.length) return;
      const r = w.race ? (a.races || []).find(x => x.id === w.race) : null;
      out.push({ id: it.id, cid: it.cid, race: w.race || '', title: a.title, race_name: r ? r.name : '', word: r ? r.word || 'race' : '', on: w.on,
        key: it.cid + '|' + (w.race || '') + '|' + w.on, facts });
    });
    return out;
  }

  /* A long plan on the page (Planner Plus day 21, checkpoint item 8): the next n training weeks that still have a session
     on or after today are drawn in full; later ones as one line each. Weeks wholly gone by are not "later". */
  function openWeeks(plan, today, n) {
    const ahead = [...new Set((plan.steps || []).filter(x => x.week && x.date >= today).map(x => x.week))];
    return { open: new Set(ahead.slice(0, n)), later: new Set(ahead.slice(n)) };
  }

  /* picksHtml(picks, words, { esc, aff }) → HTML for the reviewers' picks inside a kit step (row 17, 17 Nov 2026).   PURE.
     picks: the planner entry's `picks` ({ item, checked, options: [{ tier, name, label, reviewer, review, buy }] });
     words: content/planner.yaml → picks; esc: the page's HTML escaper; aff(url): the page's affiliate tagger for Amazon.
     Every word is the reviewer's (label) or planner.yaml's; we never rank, price or describe a product ourselves. */
  function picksHtml(pk, W, o) {
    if (!pk || !W || !(pk.options || []).length) return '';
    const esc = o.esc, aff = o.aff || (u => u), item = String(pk.item || '');
    const low = item.charAt(0).toLowerCase() + item.slice(1);
    const fill_ = (t, v) => String(t).replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
    return '<details class="pl-picks"><summary>' + esc(fill_(W.open, { item: low })) + '</summary>'
      + '<ul class="pl-picks-list" aria-label="' + esc(fill_(W.head, { item: low })) + '">'
      + pk.options.map(x => '<li><span class="pl-tag">' + esc(W[x.tier] || x.tier) + '</span> <strong>' + esc(x.name) + '</strong>'
        + '<span class="pl-lwhy">' + esc(x.reviewer) + ': \u201c' + esc(x.label) + '\u201d</span>'
        + '<span class="pl-picks-links"><a href="' + esc(x.review) + '" target="_blank" rel="noopener">' + esc(W.read) + '<span class="sr-only"> of the ' + esc(x.name) + ' (' + esc(x.reviewer) + ')</span></a>'
        + ' <a href="' + esc(aff(x.buy)) + '" target="_blank" rel="sponsored nofollow noopener">' + esc(W.buy) + '<span class="sr-only">: ' + esc(x.name) + '</span></a></span></li>').join('')
      + '</ul><p class="pl-lwhy">' + esc(fill_(W.note, { checked: longDate(parse(pk.checked)) })) + '</p></details>';
  }

  return { fillText: fill, VERSION, INLAND, NEAR, storyPlan, LEVELS, MAX_SPAN, YW, picksHtml, taste, suggestYear, swapYear, yearMix, yearAnswers, giftPlan, giftYear, monthSet, openWeeks, okUntil, build, suggest, fit, ideas, trip, extras, diy, whenLabel, cleanPlace, combine, shared, upcoming, thisWeek, catchUp, doneList, review, wall, wallYears, applyMarks, kitKey, kitList, kitItemsHtml, ics, calendar, reminders, watchFacts, watchable, watchKnown, watched, window: window_, monthsText, longDate: s => longDate(parse(s)), monthYear: s => monthYear(parse(s + '-01')), parse, MONTHS };
});

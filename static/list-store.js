/* Fifty at Fifty: the ONE place the reader's list is read and written (RUNBOOK §6h).
   Page code must go through DDRList and never touch localStorage for the list itself.
   This is what makes a later move to accounts seamless: sync only has to replace load/save
   and call merge(), which is a pure function with tests (tools/test_list_merge.js).

   Stored shape, version 1:
   { version: 1, title, target, settings_updated_at,
     items: [ { id, cid, title, status, date, until, month, plan_made, level, ticks, moves, where, with, race, watch, note, pos, added_at, updated_at, deleted } ] }
   - id: for a catalogue challenge it IS the challenge id (so two devices adding the same challenge
     merge into one); for a reader's own challenge it is "x-" + random.
   - cid: the catalogue id, or null for the reader's own. title is kept only for the reader's own.
   - status: want | planned | doing | done.   - deleted: true instead of removing, so merges are safe.
   - updated_at: ISO time of the last change to that item. Newest wins in a merge.
   - My year (RUNBOOK §6s, added 3 Nov 2026; additive, so still version 1): a planned item has EITHER a `date`
     (YYYY-MM-DD, the day itself) OR a `month` (YYYY-MM, "some time in"), never both, and `plan_made` (YYYY-MM-DD),
     the day the plan was made. The plan's steps are not stored: static/planner.js rebuilds them from these fields
     with today = plan_made, so a saved plan does not shift as the days pass.
   - My year page (added 4 Nov 2026; additive, still version 1): `ticks` { stepId: { done, at } } and `moves`
     { stepId: { date, at } } (date '' = back to the plan's own date) belong to the plan they were made on. They are
     cleared when the plan's date, month or plan_made changes, and merge() unions them key by key (newest `at` wins)
     when both copies are the same plan, so ticking different steps on two devices loses neither.
   - Dated training (added 6 Nov 2026; additive, still version 1): `level` ('starter' | 'active' | 'advanced', or ''
     for none chosen, which the planner reads as the engine's default, active) is the starting point the engine's
     training sessions were worked out for. It is part of the plan: changing it is a new plan, so ticks and moves are
     cleared. A plan with training has a step per session (up to about a hundred), so up to MAX_STEPS marks are kept.
   - Where (Planner Plus day 8, 8 Nov 2026; additive, still version 1): `where` is the town, venue or postcode the reader
     typed for an activity with no place of its own (up to 120 characters, control characters and < > removed). It belongs
     to the item, not to one plan, so changing the date keeps it; removing the plan clears it. Newest wins in a merge,
     like the rest of the item.
   - More than one day (Robin, 7 Nov 2026; additive, still version 1): `until` (YYYY-MM-DD) is the last day of a stay that
     starts on `date`: after it, and no more than MAX_SPAN (30) days later; never with a month. It is not part of the
     plan's identity (the get-ready steps hang off the first day), so it does not clear ticks in a merge.
   - While you're there (Planner Plus day 10, 8 Nov 2026; additive, still version 1): `with` is the catalogue id of the
     trip a plan was added to from that trip's "While you're there" (only with a date or month; never the item itself).
     It belongs to the plan: a new plan without it, or removing the plan, clears it. Not part of the plan's identity.
     static/planner.js combine() only honours it while the date still falls inside that trip. Newest wins in a merge.
   - Accounts (Planner Plus day 13, 9 Nov 2026): no change to the data. A signed-in device sends this same shape to the
     accounts Worker, which merges it with the account's copy using this file's merge() (worker/src/accounts.js imports
     it), so the browser and the account can never disagree about how two lists combine. See "account sync" below.
   - Done this year (RUNBOOK §6x row 3, 17 Dec 2026; additive, still version 1, FIELDS 7): `done_on` (YYYY-MM-DD, the
     reader's own day) is when the item was marked done. update() sets it only when the status becomes 'done' (an item
     already done keeps what it has, so an edit to an older done item never invents a day) and clears it when the status leaves 'done'; clean() keeps it only on a done
     item. Lists from before it have no `done_on` on their done items: the page shows those without inventing a day.
     Newest wins in a merge, like the rest of the item.
   - Build my year for me (RUNBOOK §6x rows 4-5, 18 Dec 2026; additive, still version 1, FIELDS 8): the list gains `year`,
     the reader's answers to the year builder, so they come back on the next visit and on every signed-in device:
     { interests: [topic ids], country: 'GB' | 'US' | '', area: a map area key or '', pace: 'few' | 'most' | 'weekly',
       goal: '' | 'challenge' | 'trip' | 'skill', start: 'YYYY-MM' or '', months: { 'YYYY-MM': { where, spend, time, taster,
       off } } (only months set to something other than "anything", at most 24), at }. No name, address or free text: the
     area is one of the map's keys. A list without it has `year: null`. Newest `at` wins in a merge, as a whole. The
     suggestions themselves are not stored: what the reader keeps becomes ordinary plans through plan().
   - The race a plan is for (RUNBOOK §6x row 6, 18 Dec 2026; additive, still version 1, FIELDS 9): `race` is the id of the
     hub race whose page the plan was made from ("Plan this race", ?race=), so the planner can add that race's entry and
     ballot dates. Only with a date or month and a saved plan; same shape as a catalogue id. It belongs to the plan, like
     `with`: a new plan without it, or removing the plan, clears it; changing the date on the list keeps it. Not part of the
     plan's identity. Newest wins in a merge, like the rest of the item.
   - How it went (RUNBOOK §6x row 25, 22 Dec 2026; additive, still version 1, FIELDS 10): `felt` ('more' | 'glad' | 'no', or ''
     for not said) on a done item only: the reader's one tap after doing it, used by static/planner.js to choose better
     suggestions. Leaving 'done' clears it. Never shared with a group. Newest wins in a merge, like the rest of the item.
   - Tell me when the dates are out (RUNBOOK §6x row 19, 22 Dec 2026; additive, still version 1, FIELDS 11): `watch`
     { on: 'YYYY-MM-DD' (the reader's day they asked), race: a hub race id or '' (the race's entry dates rather than the
     activity's own dates), known: [the date values they could already see then, at most 12] } or null, on a catalogue item
     that is not done. A Planner Plus member with reminders on is emailed once when a date we checked on or after `on`, not
     in `known`, appears (static/planner.js → watched(), worker/src/remind.js). Marking it done, removing it, or watch(id,
     null) clears it. Not part of a plan: making, changing or removing a plan keeps it. Newest wins in a merge, like the
     rest of the item.
   - Plan together (RUNBOOK §6x row 12, 21 Dec 2026): no change to the stored list and no FIELDS change. A member can share
     one of their saved plans with a group; what is shared is a copy of the plan's identity only, made by sharedPlan(item):
     { cid, date | month, until, plan_made, level, race } (cleaned exactly as clean() cleans an item, so the Worker and the
     page agree; never the note, the place typed, the trip it was added to, or the reader's own ticks and moves). The group's
     ticks on it are its own: { stepId: { done, at } } merged by mergeMarks(), the same rule merge() uses for one plan on
     two devices (key by key, newest `at` wins), so two people ticking different steps lose neither. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.DDRList = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const KEY = 'ddr_list', VERSION = 1;
  // FIELDS counts the additive changes made inside version 1 (My year, ticks and moves, training level, where, until,
  // with, done_on, year, race, felt, watch). Raise it whenever a field is added: an accounts Worker older than the page refuses to merge (409) rather
  // than drop a field it does not know (day 13 review).
  const FIELDS = 11;
  const STATUSES = ['want', 'planned', 'doing', 'done'];
  const now = () => new Date().toISOString();
  const localDay = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
  const empty = () => ({ version: VERSION, title: 'My list', target: 50, settings_updated_at: '', year: null, items: [] });
  const str = (v, n) => (typeof v === 'string' ? v : '').slice(0, n);
  const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
  const CID = /^[a-z0-9-]{1,80}$/;
  const STEP = /^[a-z0-9-]{1,40}$/, MAX_STEPS = 300, LEVELS = ['starter', 'active', 'advanced'], FELT = ['more', 'glad', 'no'];
  // per-step marks on a saved plan: { stepId: { done: bool, at } } or { stepId: { date: 'YYYY-MM-DD' | '', at } }
  function cleanMarks(m, field) {
    const out = {};
    if (!m || typeof m !== 'object' || Array.isArray(m)) return out;
    Object.keys(m).slice(0, MAX_STEPS).forEach(k => {
      const v = m[k];
      if (!STEP.test(k) || !v || typeof v !== 'object') return;
      if (field === 'done') out[k] = { done: !!v.done, at: str(v.at, 30) };
      else if (v.date === '' || DAY.test(v.date || '')) out[k] = { date: v.date, at: str(v.at, 30) };
    });
    return out;
  }
  // §6x row 19: a watch for dates ({ on, race, known }) or null; known values are days, months or "from..to" windows
  const KNOWN = /^\d{4}-\d\d(-\d\d)?(\.\.\d{4}-\d\d(-\d\d)?)?$/;
  function cleanWatch(w) {
    if (!w || typeof w !== 'object' || Array.isArray(w) || typeof w.on !== 'string' || !DAY.test(w.on)) return null;
    return { on: w.on, race: typeof w.race === 'string' && CID.test(w.race) ? w.race : '',
      known: [...new Set((Array.isArray(w.known) ? w.known : []).filter(k => typeof k === 'string' && KNOWN.test(k)))].slice(0, 12) };
  }
  const cleanPlace = t => (typeof t === 'string' ? t : '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  const MAX_SPAN = 30;
  const spanOk = (date, until) => { if (typeof date !== 'string' || typeof until !== 'string' || !DAY.test(date) || !DAY.test(until)) return false; const n = Math.round((Date.parse(until + 'T00:00:00Z') - Date.parse(date + 'T00:00:00Z')) / 86400000); return n >= 1 && n <= MAX_SPAN; };
  const planKey = it => (it.date || '') + '|' + (it.month || '') + '|' + (it.plan_made || '') + '|' + (it.level || '');

  // Build my year for me: the reader's answers (see the header). Anything not recognised is dropped; null if nothing is left.
  const Y_WHERE = ['any', 'home', 'daytrip', 'away', 'abroad'], Y_SPEND = ['any', 'free', 'u20', 'low', 'mid'], Y_TIME = ['any', 'afternoon', 'weekend'];
  const Y_AREA = /^([a-z][a-z-]{1,29}|[A-Z]{2,3}|CA-[A-Z]{2})$/, ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/;
  function cleanYear(y) {
    if (!y || typeof y !== 'object' || Array.isArray(y)) return null;
    const months = {};
    if (y.months && typeof y.months === 'object' && !Array.isArray(y.months)) Object.keys(y.months).filter(k => MONTH.test(k)).sort().slice(0, 24).forEach(k => {
      const v = y.months[k] || {}, m = { where: Y_WHERE.includes(v.where) ? v.where : 'any', spend: Y_SPEND.includes(v.spend) ? v.spend : 'any', time: Y_TIME.includes(v.time) ? v.time : 'any', taster: v.taster === true, off: v.off === true };
      if (m.where !== 'any' || m.spend !== 'any' || m.time !== 'any' || m.taster || m.off) months[k] = m;
    });
    return {
      interests: [...new Set((Array.isArray(y.interests) ? y.interests : []).filter(x => typeof x === 'string' && /^[a-z]{2,12}$/.test(x)))].slice(0, 12),
      country: y.country === 'GB' || y.country === 'US' ? y.country : '', area: typeof y.area === 'string' && Y_AREA.test(y.area) ? y.area : '',
      pace: ['few', 'most', 'weekly'].includes(y.pace) ? y.pace : 'most', goal: ['challenge', 'trip', 'skill'].includes(y.goal) ? y.goal : '',
      start: typeof y.start === 'string' && MONTH.test(y.start) ? y.start : '', months, at: typeof y.at === 'string' && ISO.test(y.at) ? y.at : '',
    };
  }

  // Make anything (old data, a backup file, a hand-edited file) into a well-formed list. Never throws.
  function clean(d) {
    const out = empty();
    if (!d || typeof d !== 'object') return out;
    if (typeof d.title === 'string' && d.title.trim()) out.title = d.title.trim().slice(0, 60);
    const t = parseInt(d.target, 10); if (t >= 1 && t <= 500) out.target = t;
    out.settings_updated_at = str(d.settings_updated_at, 30);
    out.year = cleanYear(d.year);
    const seen = new Set();
    (Array.isArray(d.items) ? d.items : []).forEach((it, i) => {
      if (!it || typeof it !== 'object' || typeof it.id !== 'string' || !it.id || seen.has(it.id)) return;
      seen.add(it.id);
      out.items.push({
        id: it.id.slice(0, 80), cid: typeof it.cid === 'string' ? it.cid.slice(0, 80) : null,
        title: str(it.title, 120), status: STATUSES.includes(it.status) ? it.status : 'want',
        date: typeof it.date === 'string' && DAY.test(it.date) ? it.date : '', month: '', plan_made: typeof it.plan_made === 'string' && DAY.test(it.plan_made) ? it.plan_made : '', level: '', note: str(it.note, 500),
        pos: typeof it.pos === 'number' && isFinite(it.pos) ? it.pos : i,
        added_at: str(it.added_at, 30) || str(it.updated_at, 30), updated_at: str(it.updated_at, 30), deleted: !!it.deleted,
      });
      const o = out.items[out.items.length - 1];
      if (!o.date && typeof it.month === 'string' && MONTH.test(it.month)) o.month = it.month;   // a date wins over a month: never both
      if (o.plan_made && LEVELS.includes(it.level)) o.level = it.level;
      o.ticks = o.plan_made ? cleanMarks(it.ticks, 'done') : {};
      o.moves = o.plan_made ? cleanMarks(it.moves, 'date') : {};
      o.where = cleanPlace(it.where);
      o.until = o.date && spanOk(o.date, it.until) ? it.until : '';
      o.with = (o.date || o.month) && o.plan_made && typeof it.with === 'string' && CID.test(it.with) && it.with !== o.id ? it.with : '';
      o.race = (o.date || o.month) && o.plan_made && typeof it.race === 'string' && CID.test(it.race) ? it.race : '';
      o.done_on = o.status === 'done' && typeof it.done_on === 'string' && DAY.test(it.done_on) ? it.done_on : '';
      o.felt = o.status === 'done' && FELT.includes(it.felt) ? it.felt : '';
      o.watch = o.cid && CID.test(o.cid) && o.status !== 'done' ? cleanWatch(it.watch) : null;
      // a removed item keeps only what a merge needs (so the removal reaches other devices); its plan, notes and
      // place go, so removed things never pile up in an account (Planner Plus day 13 review)
      if (o.deleted) Object.assign(o, { title: '', status: 'want', date: '', until: '', month: '', plan_made: '', level: '', note: '', ticks: {}, moves: {}, where: '', with: '', race: '', done_on: '', felt: '', watch: null });
    });
    return out;
  }

  // PURE. Per-step marks from two copies of the same plan: every key from both, the newest `at` where both have it.
  function mergeMarks(x, y) {
    const o = { ...(x || {}) };
    Object.keys(y || {}).forEach(k => { if (!o[k] || (y[k].at || '') > (o[k].at || '')) o[k] = y[k]; });
    return o;
  }
  /* PURE. Plan together (§6x row 12): the part of a saved plan that is shared with a group, or null when the item has no
     saved plan for a catalogue activity. Accepts a list item or a shared copy; the result is the same shape either way. */
  function sharedPlan(item) {
    if (!item || typeof item !== 'object' || typeof item.cid !== 'string' || !CID.test(item.cid) || /^x-/.test(item.cid)) return null;   // x-…: the reader's own
    const it = clean({ items: [{ id: item.cid, cid: item.cid, status: 'planned', date: item.date, month: item.month, until: item.until, plan_made: item.plan_made, level: item.level, race: item.race }] }).items[0];
    if (!it || !it.plan_made || (!it.date && !it.month)) return null;
    return { cid: it.cid, date: it.date, month: it.month, until: it.until, plan_made: it.plan_made, level: it.level, race: it.race };
  }
  const sameShared = (a, b) => !!a && !!b && planKey(a) === planKey(b) && a.cid === b.cid;
  const okStep = id => typeof id === 'string' && STEP.test(id);

  // PURE. Union of both lists. Where the same item is in both, the one changed most recently wins.
  // Nothing is dropped: an item in only one list is always kept (including deleted markers, so a
  // deletion on one device is not undone by an older copy on another).
  function merge(a, b) {
    a = clean(a); b = clean(b);
    const out = empty(), by = new Map();
    const newer = (x, y) => (x.updated_at || '') > (y.updated_at || '');
    a.items.forEach(it => by.set(it.id, it));
    b.items.forEach(it => {
      const cur = by.get(it.id);
      if (!cur) by.set(it.id, it);
      else if (newer(it, cur)) by.set(it.id, it);
      else if (!newer(cur, it) && cur.deleted && !it.deleted) by.set(it.id, it);   // exact tie: keep the live one
      // the same saved plan on both sides: keep every tick and move, newest per step
      const win = by.get(it.id), lose = win === it ? cur : it;
      if (lose && win.plan_made && planKey(win) === planKey(lose)) {
        by.set(it.id, { ...win, ticks: mergeMarks(win.ticks, lose.ticks), moves: mergeMarks(win.moves, lose.moves) });
      }
    });
    out.items = [...by.values()].map(it => ({ ...it })).sort((x, y) => x.pos - y.pos || (x.added_at < y.added_at ? -1 : x.added_at > y.added_at ? 1 : 0) || (x.id < y.id ? -1 : 1));
    out.items.forEach((it, i) => { it.pos = i; });
    const s = (b.settings_updated_at || '') > (a.settings_updated_at || '') ? b : a;
    out.title = s.title; out.target = s.target; out.settings_updated_at = s.settings_updated_at;
    // Build my year's answers: the newer copy as a whole (a list without any keeps the other's)
    out.year = !b.year ? a.year : !a.year ? b.year : (b.year.at || '') > (a.year.at || '') ? b.year : a.year;
    return out;
  }

  /* ---- device storage (the only code that touches localStorage for the list) ---- */
  function load() { try { return clean(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch (e) { return empty(); } }
  function save(d, quiet) {
    try { localStorage.setItem(KEY, JSON.stringify(clean(d))); } catch (e) { return false; }
    if (!quiet) changed();   // a change the reader made on this device: send it to their account, if signed in
    return true;
  }

  /* ---- helpers used by the pages; each returns the saved list ---- */
  const live = d => d.items.filter(it => !it.deleted);
  const find = (d, id) => d.items.find(it => it.id === id);
  function add(cid, customTitle) {
    const d = load(), t = now();
    const id = cid || 'x-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    const cur = find(d, id), pos = d.items.reduce((m, it) => Math.max(m, it.pos), -1) + 1;
    if (cur) Object.assign(cur, { deleted: false, status: cur.deleted ? 'want' : cur.status, updated_at: t, pos: cur.deleted ? pos : cur.pos });
    else d.items.push({ id, cid: cid || null, title: cid ? '' : str(customTitle, 120), status: 'want', date: '', until: '', month: '', plan_made: '', level: '', ticks: {}, moves: {}, where: '', with: '', race: '', watch: null, note: '', pos, added_at: t, updated_at: t, deleted: false });
    save(d); return d;
  }
  function update(id, changes) {
    const d = load(), it = find(d, id); if (!it) return d;
    const key = planKey(it), wasDone = it.status === 'done';
    ['status', 'date', 'note', 'title'].forEach(k => { if (k in changes) it[k] = changes[k]; });
    // Done this year (§6x row 3): the reader's own day it was marked done; kept if it was done already, gone if not done now
    if (it.status === 'done' && !wasDone) count('item_done');
    if (it.status === 'done') { if (!wasDone) it.done_on = DAY.test(changes.done_on || '') ? changes.done_on : localDay(); } else { it.done_on = ''; it.felt = ''; }
    if ('felt' in changes && it.status === 'done') it.felt = FELT.includes(changes.felt) ? changes.felt : '';
    if (changes.date) it.month = '';   // a day chosen on the list replaces a month
    if (!spanOk(it.date, it.until)) it.until = '';   // a last day must still follow the first
    if (planKey(it) !== key) { it.ticks = {}; it.moves = {}; }   // a new date is a new plan: old ticks and moves do not carry over
    it.updated_at = now(); save(d); return load();
  }
  /* My year: save a plan for a catalogue activity (adding it to the list if needed), or clear it with when = null.
     when = { date: 'YYYY-MM-DD' } or { month: 'YYYY-MM' }, with an optional level for a plan with training and an optional
     `with` (the trip it was added to, Planner Plus day 10) and `race` (the race it is for, §6x row 6); today = the reader's day (YYYY-MM-DD) the plan is made. */
  function plan(cid, when, today) {
    if (!has(cid)) add(cid);
    const d = load(), it = find(d, cid), fresh = !it.plan_made;
    it.ticks = {}; it.moves = {};   // a new or removed plan starts clean
    if (when && (DAY.test(when.date || '') || MONTH.test(when.month || ''))) {
      it.date = when.date && DAY.test(when.date) ? when.date : '';
      it.month = it.date ? '' : when.month;
      it.until = it.date && spanOk(it.date, when.until) ? when.until : '';
      it.plan_made = DAY.test(today || '') ? today : now().slice(0, 10);
      it.level = LEVELS.includes(when.level) ? when.level : '';
      it.with = typeof when.with === 'string' && CID.test(when.with) && when.with !== cid ? when.with : '';
      it.race = typeof when.race === 'string' && CID.test(when.race) ? when.race : '';
      if (it.status === 'want') it.status = 'planned';
      // §6x row 7: count a new dated plan (not a new day for one already planned); the first one counted in this browser
      // starts the 7-day "came back" window (a day only, kept on this device, never sent)
      if (fresh && count('plan_add') && !flag('c_made')) flag('c_made', localDay());
    } else {
      it.date = ''; it.until = ''; it.month = ''; it.plan_made = ''; it.level = ''; it.where = ''; it.with = ''; it.race = '';
      if (it.status === 'planned') it.status = 'want';
    }
    it.updated_at = now(); save(d); return load();
  }
  /* My year: tick a step of a saved plan done (or not), or move one of its flexible steps to another day ('' = back to
     where the plan put it). Which steps may move, and to where, is the page's job (static/planner.js combine()). */
  function mark(id, stepId, field, value) {
    const d = load(), it = find(d, id);
    if (!it || it.deleted || !it.plan_made || !STEP.test(stepId || '')) return d;
    const t = now();
    if (field === 'done') {
      if (value && !(it.ticks[stepId] && it.ticks[stepId].done) && !/^kit-/.test(stepId)) count('step_done');   // §6x row 7 (kit "Got it" ticks are not steps)
      it.ticks[stepId] = { done: !!value, at: t };
    }
    else if (value === '' || DAY.test(value || '')) it.moves[stepId] = { date: value, at: t };
    else return d;
    it.updated_at = t; save(d); return load();
  }
  /* Planner Plus: the place the reader typed for an activity ('' clears it) */
  function where(id, text) {
    const d = load(), it = find(d, id); if (!it || it.deleted) return d;
    it.where = cleanPlace(text); it.updated_at = now(); save(d); return load();
  }
  const tick = (id, stepId, done) => mark(id, stepId, 'done', done);
  const shift = (id, stepId, date) => mark(id, stepId, 'date', date);
  const get = id => { const it = find(load(), id); return it && !it.deleted ? it : null; };
  function remove(id) { const d = load(), it = find(d, id); if (it) { it.deleted = true; it.updated_at = now(); save(d); } return d; }
  /* Undo a removal (20 Nov 2026, Robin: "I added an activity and now can't remove it"): put back the copy taken just
     before remove(), plan, note and all, as a fresh change so it wins any merge. */
  function reinstate(snap) {
    if (!snap || typeof snap.id !== 'string' || !snap.id) return load();
    const d = load(), it = find(d, snap.id), t = now();
    if (it) Object.assign(it, snap, { deleted: false, updated_at: t }); else d.items.push(Object.assign({}, snap, { deleted: false, updated_at: t }));
    save(d); return load();
  }
  function move(id, dir) {   // dir -1 up, +1 down, among the items still on the list
    const d = load(), l = live(d).sort((x, y) => x.pos - y.pos), i = l.findIndex(it => it.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= l.length) return d;
    const t = now(), p = l[i].pos; l[i].pos = l[j].pos; l[j].pos = p; l[i].updated_at = t; l[j].updated_at = t;
    save(d); return load();
  }
  /* §6x row 19, Tell me when the dates are out: watch a catalogue activity (adding it to the list if needed) for new dates,
     or one race it plans (race = the hub race id), or stop watching with w = null. w = { race, known }: known is the date
     values on show when they asked (DDRPlan.watchKnown); today = the reader's day. */
  function watch(cid, w, today) {
    if (typeof cid !== 'string' || !CID.test(cid)) return load();
    if (w && !has(cid)) add(cid);
    const d = load(), it = find(d, cid); if (!it || it.deleted) return d;
    if (w && it.status === 'done') return d;
    it.watch = w ? cleanWatch({ on: DAY.test(today || '') ? today : localDay(), race: w.race, known: w.known }) : null;
    it.updated_at = now(); save(d); return load();
  }
  /* Build my year for me: keep the reader's answers (null clears them on this device only: a merge keeps any copy elsewhere) */
  function year(answers) { const d = load(); d.year = answers ? cleanYear(Object.assign({}, answers, { at: now() })) : null; save(d); return load(); }
  function settings(changes) { const d = load(); Object.assign(d, changes, { settings_updated_at: now() }); save(d); return load(); }
  function restore(incoming) { const d = merge(load(), incoming); save(d); return d; }   // "Restore from backup" = merge, never overwrite
  // small per-device notes about the list (last backup, reminder closed, month counted): not list data, never synced
  const flag = (name, value) => { try { if (value === undefined) return localStorage.getItem(KEY + '_' + name); localStorage.setItem(KEY + '_' + name, value); } catch (e) {} return null; };
  const has = id => { const it = find(load(), id); return !!(it && !it.deleted); };

  /* ---- anonymous counts (§6x row 7, 19 Dec 2026) ----
     So Robin can see in early February whether the free planner is used, a page posts a bare event name (one of the
     names in worker/src/count.js) to the accounts Worker, which adds one to that day's total. Nothing else is sent:
     no cookie (credentials 'omit'), no list, no activity, no date, no id. Only in a browser, only when the site has an
     accounts address, and never when the browser asks not to be tracked (Global Privacy Control or Do Not Track).
     Best effort: a failure is ignored and never touches the list. Returns true if a count was sent. */
  const COUNTED = ['plan_add', 'year_built', 'step_done', 'item_done', 'ics', 'return_7d'];
  function count(name) {
    if (typeof window === 'undefined' || typeof fetch !== 'function' || !api || !COUNTED.includes(name)) return false;
    try { if (navigator.globalPrivacyControl === true || navigator.doNotTrack === '1' || window.doNotTrack === '1') return false; } catch (e) {}
    try { fetch(api + '/count', { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ e: name }) }).catch(() => {}); }
    catch (e) { return false; }
    return true;
  }
  // "came back within 7 days": once per browser, on a later day up to 7 days after the first counted plan; after that, never
  function returned() {
    const made = flag('c_made');
    if (!made || flag('c_ret') || !DAY.test(made)) return;
    const days = Math.round((Date.parse(localDay() + 'T00:00:00Z') - Date.parse(made + 'T00:00:00Z')) / 86400000);
    if (days > 7) flag('c_ret', '0');
    else if (days >= 1 && count('return_7d')) flag('c_ret', '1');
  }

  /* ---- account sync (Planner Plus day 13, 9 Nov 2026; RUNBOOK §6t) ----
     Only in a browser, only when the site has an accounts address (<meta name="ddr-accounts">) and this device has
     signed in (flag 'acct', set by the account page; it holds no personal data). The device posts its whole list to
     the Worker, which merges it with the account's copy using this same merge() and sends the result back; the device
     merges that into whatever it holds by then. Both sides only ever merge, so nothing is overwritten or dropped and a
     plan made on a phone and a tick made on a laptop both survive. If anything changed here, the page is told with the
     same 'storage' event another tab would send, so the pages' existing redraws apply. Sync is best effort: offline or
     signed out, the list simply stays on the device as before. */
  let api = '', timer = 0, busy = false, again = false, follow = 0, waiting = [];
  const signedIn = () => !!api && flag('acct') === '1';
  function changed() { follow = 0; if (signedIn()) { clearTimeout(timer); timer = setTimeout(sync, 1500); } }
  function absorb(remote) {   // merge the account's copy into this device's; true if the list here changed
    // the account's copy goes first, so where nothing differs but the order the account's order is kept on every device;
    // a change made here while the request was in flight is newer, so it still wins
    const before = JSON.stringify(load()), after = merge(remote, load());
    save(after, true);
    return JSON.stringify(clean(after)) !== before;
  }
  function tell() {
    const a = document.activeElement;   // never redraw under someone typing: wait until they leave the box
    if (a && (a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || (a.tagName === 'INPUT' && !/^(checkbox|radio|button|submit)$/.test(a.type)))) {
      a.addEventListener('blur', () => setTimeout(tell, 0), { once: true }); return;
    }
    try { window.dispatchEvent(new StorageEvent('storage', { key: KEY })); }
    catch (e) { const ev = document.createEvent('Event'); ev.initEvent('storage', false, false); ev.key = KEY; window.dispatchEvent(ev); }
  }
  async function sync(opts) {
    if (!signedIn()) return { ok: false, reason: 'signed-out' };
    if (busy) { again = true; return new Promise(done => waiting.push(done)); }   // answered by the sync that follows this one
    busy = true; clearTimeout(timer); timer = 0;
    const owner = flag('acct_owner') || '';
    const replace = !!(opts && opts.replace);
    const body = JSON.stringify({ list: replace ? null : load(), fields: FIELDS });
    let res = { ok: false, reason: 'offline' };
    try {
      const keep = !!(opts && opts.keepalive) && new TextEncoder().encode(body).length < 60000;   // browsers cap keepalive bodies at 64 KiB
      const r = await fetch(api + '/list/sync', { method: 'POST', credentials: 'include', keepalive: keep, headers: { 'content-type': 'application/json' }, body });
      if (r.status === 401) { flag('acct', ''); res = { ok: false, reason: 'signed-out' }; }
      else if (r.ok) {
        const d = await r.json();
        if (owner && d.account && owner !== d.account) { flag('acct', ''); busy = false; waiting.splice(0).forEach(f => f({ ok: false, reason: 'other-account' })); return { ok: false, reason: 'other-account' }; }
        // a read-only account (no Planner Plus, day 15) keeps nothing, so the list here may be the other person's only copy:
        // never empty it then; the account page says why
        if (replace && d.readonly) { flag('acct', ''); busy = false; waiting.splice(0).forEach(f => f({ ok: false, reason: 'readonly-keep' })); return { ok: false, reason: 'readonly-keep' }; }
        if (replace) { save(empty(), true); }
        if (d.account) flag('acct_owner', d.account);
        const here = absorb(d.list);
        if (here) tell();
        if (typeof d.plus === 'boolean') flag('plus', d.plus ? '1' : '');   // what the account said last time (static/plus.js uses it only when offline); sent only once the paywall is on
        // this device holds something the account does not yet (a change made while the post was in flight): send it too.
        // Not when the account is read-only (no Planner Plus, day 15): it keeps nothing we send, so there is no point.
        if (!d.readonly && JSON.stringify(load()) !== JSON.stringify(clean(d.list)) && follow < 3) { follow++; again = true; }
        res = { ok: true, changed: here, readonly: !!d.readonly };
      } else {
        res = { ok: false, reason: r.status === 413 ? 'too-big' : r.status === 409 ? 'old-service' : r.status === 429 ? 'slow' : 'status-' + r.status };
        if (r.status === 409 || r.status === 413) flag('acct', '');   // retrying cannot help: stop until the account page is opened again
      }
    } catch (e) { /* offline: try again on the next change or visit */ }
    busy = false;
    const w = waiting; waiting = [];
    if (again) { again = false; setTimeout(() => sync().then(r => w.forEach(f => f(r))), 300); }
    else w.forEach(f => f(res));
    return res;
  }
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    const m = document.querySelector('meta[name="ddr-accounts"]');
    api = m ? (m.getAttribute('content') || '').replace(/\/$/, '') : '';
    if (api) {
      setTimeout(returned, 0);
      const kick = () => { if (signedIn()) { follow = 0; sync(); } };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', kick); else setTimeout(kick, 0);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') kick(); else if (timer) sync({ keepalive: true }); });
      window.addEventListener('online', kick);
    }
  }
  /* The account page says when this device signs in or out. `who` is the account's opaque id from the Worker.
     A browser list that belongs to a different account (a shared computer) is never sent to this one by itself: the
     page asks first (day 13 review), and so is a list that belongs to no account yet (day 20 review). how = 'merge' adds this browser's list to the account; 'replace' shows only the
     account's list here (the other account keeps its own copy on its account). */
  function account(on, who, how) {
    if (!on) { flag('acct', ''); clearTimeout(timer); return Promise.resolve({ ok: true }); }
    const prev = flag('acct_owner') || '';
    const mine = live(load()).length > 0;
    if (who && prev && prev !== who && mine && !how) { flag('acct', ''); return Promise.resolve({ ok: false, reason: 'other-account' }); }
    // Day 20 (review): a browser list that belongs to no account yet is added only once the member says so on the account
    // page, which shows the address signed in. Someone could send a sign-in link for their own account ("open this to see
    // my plan"), and the list here would otherwise go to their account without a word.
    if (who && !prev && mine && !how) { flag('acct', ''); return Promise.resolve({ ok: false, reason: 'first-list' }); }
    if (who && prev !== who) flag('acct_owner', who);
    flag('acct', '1'); follow = 0;
    return sync({ replace: how === 'replace' });
  }
  // "Sign out and remove my list from this browser": the copy on the account is untouched
  function forget() { try { localStorage.removeItem(KEY); localStorage.removeItem(KEY + '_c_made'); localStorage.removeItem(KEY + '_c_ret'); localStorage.removeItem('ddr_place'); } catch (e) {} flag('acct', ''); flag('acct_owner', ''); clearTimeout(timer); }

  return { KEY, VERSION, STATUSES, LEVELS, MAX_SPAN, MAX_STEPS, empty, clean, merge, mergeMarks, sharedPlan, sameShared, okStep, load, save, live, add, update, remove, reinstate, move, settings, year, watch, restore, has, flag, plan, get, tick, shift, where, cleanPlace, sync, account, forget, count, FIELDS };
});

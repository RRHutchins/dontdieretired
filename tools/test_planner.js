// Tests for the plan generator (static/planner.js, RUNBOOK §6s). Run: node tools/test_planner.js
// Uses the real settings and every real activity (from `python3 tools/planner.py --json`), so a new activity or a change
// to content/planner.yaml is tested too.
const assert = require('assert');
const { execFileSync } = require('child_process');
const path = require('path');
const P = require('../static/planner.js');
const data = JSON.parse(execFileSync('python3', [path.join(__dirname, 'planner.py'), '--json'], { maxBuffer: 64 << 20 }).toString());
const acts = data.activities, byId = Object.fromEntries(acts.map(a => [a.id, a]));
const TODAY = '2026-11-02';
const plus = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const fills = t => new RegExp('^' + String(t).replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\?\{\w+\\?\}/g, '.+') + '$');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ' + name); };

// Every word a plan shows must come from the activity, dates.yaml, the engine or planner.yaml.
function checkSourced(a, plan) {
  const S = data.steps;
  const texts = new Set(a.start);
  const okText = s => texts.has(s.text) || Object.values(S).some(v => v.text && fills(v.text).test(s.text));
  const okWhy = s => Object.values(S).some(v => fills(v.why).test(s.why));
  const urls = new Set([...a.links, ...a.book, ...(a.finders || [])].map(l => l.url).concat(a.dates ? [a.dates.source.url] : [], a.dates && a.dates.book ? [a.dates.book.source.url] : [], (a.races || []).flatMap(r => r.dates.map(d => d.url).concat([r.url])), (a.reading || []).map(b => b.amazon), (a.inspire || []).map(x => x.url)));
  const kit = new Set(a.kit.map(k => k.url));
  // training sessions: every word is one of the engine's own strings, with only the day names put in
  const TR = a.event && data.training[a.event.id], DAYRX = /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/g;
  const engineWords = TR ? new Set(TR.t.map(x => x.replace(/\{d\d\}/g, '{d}'))) : new Set();
  const fromEngine = x => engineWords.has(String(x)) || engineWords.has(String(x).replace(DAYRX, '{d}'));
  for (const s of plan.steps) {
    if (s.week) {
      assert.ok(TR && s.strand === 'train' && !s.flexible, `${a.id}: a training session without the engine`);
      ['text', 'detail', 'why'].forEach(k => assert.ok((k === 'detail' && s[k] === undefined) || fromEngine(s[k]), `${a.id}: training ${k} not the engine's: ${s[k]}`));
      continue;
    }
    assert.ok(okText(s), `${a.id}: step text not from the activity or settings: ${s.text}`);
    assert.ok(s.why && okWhy(s), `${a.id}: step reason not from settings: ${s.why}`);
    (s.links || []).forEach(l => assert.ok(urls.has(l.url), `${a.id}: link not from the activity: ${l.url}`));
    (s.items || []).forEach(k => assert.ok(kit.has(k.url), `${a.id}: kit not from the activity: ${k.url}`));
    if (s.detail && s.id.startsWith('entry-') && fills(S.race_date.detail).test(s.detail)) continue;   // §6x row 6: when we checked an entry date
    if (s.detail) {
      const pieces = [a.safety, a.dates && a.dates.note, a.dates && a.dates.book && a.dates.book.note, a.event && a.event.prerequisite, data.trip.step_detail, (a.finders || []).length && data.trip.find_detail, ...a.start].filter(Boolean);
      let rest = s.detail; pieces.forEach(p => { rest = rest.split(p).join(''); });
      assert.strictEqual(rest.trim(), '', `${a.id}: step detail not from the activity: ${s.detail}`);
    }
  }
}

t('monthsText reads runs, wraps the year end and joins with "and"', () => {
  assert.strictEqual(P.monthsText([5, 6, 7, 8, 9]), 'May to September');
  assert.strictEqual(P.monthsText([12, 1, 2]), 'December to February');
  assert.strictEqual(P.monthsText([6, 12]), 'June and December');
  assert.strictEqual(P.monthsText([3, 4, 5, 9, 10, 11]), 'March to May and September to November');
  assert.strictEqual(P.monthsText([8]), 'August');
  assert.strictEqual(P.monthsText([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 'all year');
});

t('a bad date is refused, not guessed', () => {
  const a = acts[0];
  assert.throws(() => P.build(a, data, { date: '2027-02-29', today: TODAY }));
  assert.throws(() => P.build(a, data, { date: 'next summer', today: TODAY }));
  assert.throws(() => P.build(a, data, { today: TODAY }));
});

t('a date that has gone gives no steps; the current month still counts', () => {
  const a = byId['take-up-beekeeping'];
  const p = P.build(a, data, { date: '2026-11-01', today: TODAY });
  assert.strictEqual(p.status, 'past'); assert.strictEqual(p.steps.length, 0);
  assert.strictEqual(P.build(a, data, { month: '2026-11', today: TODAY }).status, 'ok');
});

const dates = [plus(TODAY, 0), plus(TODAY, 3), plus(TODAY, 20), plus(TODAY, 60), plus(TODAY, 200), '2027-08', '2027-01'];
t('every activity, at every kind of date: well formed, in order, never before today, every safety line kept, all words sourced', () => {
  for (const a of acts) for (const d of dates) {
    const p = P.build(a, data, /^\d{4}-\d{2}$/.test(d) ? { month: d, today: TODAY } : { date: d, today: TODAY });
    if (p.status === 'too_soon') { assert.ok(a.event, `${a.id}: too_soon without an engine event`); assert.strictEqual(p.steps.length, 0); continue; }
    assert.strictEqual(p.status, 'ok', `${a.id} ${d}: ${p.status}`);
    const ds = p.steps.map(s => s.date);
    assert.deepStrictEqual(ds, [...ds].sort(), `${a.id} ${d}: steps out of order`);
    assert.ok(ds.every(x => x >= TODAY), `${a.id} ${d}: a step before today`);
    assert.strictEqual(new Set(p.steps.map(s => s.id)).size, p.steps.length, `${a.id}: step ids not unique`);
    const day = p.steps.filter(s => s.strand === 'day');
    assert.strictEqual(day.length, 1); assert.strictEqual(day[0].date, p.date);
    assert.ok(p.steps.filter(s => s.strand !== 'after').every(s => s.date <= p.date || s.id.startsWith('start-') || s.id === 'kit'), `${a.id}: a get-ready step after the day`);
    if (a.safety) { assert.strictEqual(p.safety, a.safety); assert.ok(p.steps.some(s => s.strand === 'safety' && s.detail === a.safety), `${a.id}: safety step missing`); }
    // each of the activity's start steps appears once (as a step, or with the day, or with the engine's training step)
    const all = p.steps.map(s => s.text + ' ' + (s.detail || '')).join('\n');
    a.start.forEach(st => assert.ok(all.includes(st), `${a.id}: start step dropped: ${st}`));
    if (a.kit.length) assert.strictEqual(p.steps.find(s => s.id === 'kit').items.length, a.kit.length);
    checkSourced(a, p);
  }
});

t('training comes only from the engine, never shorter than its minimum', () => {
  for (const a of acts) {
    const p = P.build(a, data, { date: plus(TODAY, 400), today: TODAY });
    const tr = p.steps.filter(s => s.strand === 'train');
    if (!a.event) { assert.strictEqual(tr.length, 0, `${a.id}: training without an engine event`); continue; }
    const start = tr.filter(s => s.id === 'train-start');
    assert.strictEqual(start.length, 1); assert.strictEqual(start[0].weeks, a.event.weeks);
    // the plan starts on the first day of the engine's first week (its Monday, counted back from the reader's day)
    assert.strictEqual(start[0].date, plus(p.date, -7 * a.event.weeks + 2));
    assert.ok(tr.filter(s => s.week).length > 3 * a.event.weeks, `${a.id}: the sessions are dated`);
    // one day short of the minimum: no plan, and the earliest date offered does work
    const short = P.build(a, data, { date: plus(TODAY, 7 * a.event.min_weeks - 1), today: TODAY });
    assert.strictEqual(short.status, 'too_soon'); assert.strictEqual(short.earliest, plus(TODAY, 7 * a.event.min_weeks));
    const ok = P.build(a, data, { date: short.earliest, today: TODAY });
    assert.strictEqual(ok.status, 'ok'); assert.strictEqual(ok.steps.find(s => s.strand === 'train').weeks, a.event.min_weeks);
    if (a.event.min_weeks < a.event.weeks) assert.ok(ok.notes.some(x => x.includes('usually takes')));
  }
});

t('a short run-up squeezes the steps and says so; a full one does not', () => {
  const a = byId['take-up-beekeeping'];
  const near = P.build(a, data, { date: plus(TODAY, 14), today: TODAY });
  assert.ok(near.notes.some(x => x.includes('closer together'))); assert.strictEqual(near.steps[0].date, TODAY);
  const far = P.build(a, data, { date: plus(TODAY, 7 * a.lead_weeks + 1), today: TODAY });
  assert.ok(!far.notes.some(x => x.includes('closer together')));
});

t('a date outside the best months is flagged with the season it came from', () => {
  const a = acts.find(x => x.when.length && !x.when.includes(1) && !x.event);
  const p = P.build(a, data, { month: '2027-01', today: TODAY });
  assert.ok(p.notes.some(x => x.includes('outside the best months') && x.includes(P.monthsText(a.when))), a.id);
  const ok = P.build(a, data, { month: '2027-' + String(a.when[0]).padStart(2, '0'), today: TODAY });
  assert.ok(!ok.notes.some(x => x.includes('outside the best months')));
});

t('a fixed yearly date adds a "check this year\'s dates" step with its source', () => {
  for (const a of acts.filter(x => x.dates)) {
    const p = P.build(a, data, { month: '2027-' + String(a.dates.months[0]).padStart(2, '0'), today: TODAY });
    const s = p.steps.find(x => x.id === 'dates');
    assert.ok(s); assert.strictEqual(s.links[0].url, a.dates.source.url);
  }
});

t('the suggested date gives a full, unsqueezed plan in the best months', () => {
  for (const a of acts) {
    const s = P.suggest(a, { today: TODAY }), p = P.build(a, data, Object.assign({ today: TODAY }, s));
    assert.strictEqual(p.status, 'ok', a.id);
    assert.ok(!p.notes.some(x => (!s.soon && x.includes('closer together')) || x.includes('outside the best months') || x.includes('usually takes')), `${a.id}: ${p.notes}`);
  }
});

t('a published date closer than the run-up is still offered (soon), squeezed; not under a week, not under the training minimum', () => {
  const a = Object.assign({}, byId['see-up-helly-aa'], { dates: Object.assign({}, byId['see-up-helly-aa'].dates, { next: '2027-01-26' }) });
  const today = plus('2027-01-26', -7 * (a.lead_weeks - 4));
  const s = P.suggest(a, { today });
  assert.deepStrictEqual(s, { date: '2027-01-26', why: 'fixed', soon: true });
  const p = P.build(a, data, Object.assign({ today }, s));
  assert.strictEqual(p.status, 'ok'); assert.ok(p.notes.some(x => x.includes('closer together')), p.notes);
  assert.ok(p.steps.every(x => !x.date || x.date >= today), 'no step before today');
  assert.strictEqual(P.suggest(a, { today: plus('2027-01-26', -6) }).date === '2027-01-26', false, 'under a week: the next season instead');
  assert.deepStrictEqual(P.suggest(a, { today: plus('2027-01-26', -7 * a.lead_weeks) }), { date: '2027-01-26', why: 'fixed' });
  assert.strictEqual(P.fit(a, new Set(['2027-01']), { today }).date, '2027-01-26', 'a fixed date is never moved');
  const ev = acts.find(x => x.event && x.dates && x.dates.next);
  const e = Object.assign({}, ev, { dates: Object.assign({}, ev.dates, { next: '2027-09-12' }) });
  assert.ok(!P.suggest(e, { today: plus('2027-09-12', -7 * (e.event.min_weeks - 1)) }).soon, 'not inside the training minimum');
  const e2 = P.suggest(e, { today: plus('2027-09-12', -7 * e.event.min_weeks) });
  if (e.event.min_weeks * 7 < e.lead_weeks * 7) { assert.strictEqual(e2.soon, true); assert.strictEqual(P.build(e, data, Object.assign({ today: plus('2027-09-12', -7 * e.event.min_weeks) }, e2)).status, 'ok'); }
});

t('this season, not next: a short-lead seasonal activity late in its season gets this season\'s month, squeezed; longer run-ups keep the next season', () => {
  const today = '2026-11-28';
  for (const id of ['visit-a-christmas-market', 'go-to-a-carol-service', 'make-a-gingerbread-house'].filter(x => byId[x])) {
    const a = byId[id], s = P.suggest(a, { today });
    assert.deepStrictEqual(s, { month: '2026-12', why: 'season', soon: true }, id);
    const p = P.build(a, data, { today, month: s.month });
    assert.strictEqual(p.status, 'ok', id);
    assert.ok(p.steps.every(x => !x.date || x.date >= today), id + ': no step before today');
    assert.ok(!p.notes.some(x => x.includes('outside the best months')), id);
  }
  // a short-lead activity with no month left this season that has not begun: next season, full run-up, as before
  const m = { id: 'x', lead_weeks: 2, when: [11, 12], dates: null };
  assert.deepStrictEqual(P.suggest(m, { today: '2026-12-05' }), { month: '2027-11', why: 'season' });
  // a month starting under a week away still counts when the whole run-up fits before it ends
  assert.deepStrictEqual(P.suggest(m, { today: '2026-11-28' }), { month: '2026-12', why: 'season', soon: true });
  // a long run-up (festivals, races: entries close early) is never squeezed into this season
  const f = { id: 'y', lead_weeks: 12, when: [7], dates: null };
  assert.deepStrictEqual(P.suggest(f, { today: '2027-06-01' }), { month: '2028-07', why: 'season' });
  for (const a of acts) { if (a.lead_weeks * 7 > 28 || a.event) assert.ok(!P.suggest(a, { today }).soon || (a.dates && a.dates.next), a.id); }
  // a season that runs straight on into its first full-run-up month is not skipped: no squeeze
  const g = { id: 'z', lead_weeks: 4, when: [3, 4, 5, 6, 7, 8, 9, 10], dates: null };
  assert.deepStrictEqual(P.suggest(g, { today: '2027-02-15' }), { month: '2027-04', why: 'season' });
  // fit keeps the flag on this season's month, and moves to next season (full run-up) when that month is taken
  assert.strictEqual(P.fit(m, new Set(), { today }).soon, true);
  assert.deepStrictEqual(P.fit(m, new Set(['2026-12']), { today }), { month: '2027-11', why: 'season', free: true });
});

t('affiliate links are marked so the page can show the disclosure', () => {
  const a = acts.find(x => x.book.some(b => b.aff) && x.kit.length);
  const p = P.build(a, data, P.suggest(a, { today: TODAY }));
  assert.ok(p.steps.find(s => s.id === 'book').links.every(l => l.aff));
  assert.ok(p.steps.find(s => s.id === 'kit').items.every(k => k.aff === 'amazon'));
  assert.ok(p.steps.find(s => s.id.startsWith('start-0')).links.every(l => !l.aff));
});

t('build is pure: the activity and settings are not changed', () => {
  const a = byId['walk-yorkshire-three-peaks'], sa = JSON.stringify(a), ss = JSON.stringify(data.steps);
  P.build(a, data, { date: '2027-06-19', today: TODAY });
  assert.strictEqual(JSON.stringify(a), sa); assert.strictEqual(JSON.stringify(data.steps), ss);
});

t('same inputs, same plan', () => {
  const a = byId['climb-kilimanjaro'];
  assert.deepStrictEqual(P.build(a, data, { date: '2027-06-20', today: TODAY }), P.build(a, data, { date: '2027-06-20', today: TODAY }));
});

/* ---- Day 6: the engine's training as dated sessions ---- */
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dow = d => new Date(d + 'T00:00:00Z').getUTCDay();
t('every engine plan, at every level and length, on every day of the week: sessions in their weeks, the key one on the reader\'s weekday, rest days kept, nothing on or after the day', () => {
  for (const a of acts.filter(x => x.event)) {
    const TR = data.training[a.event.id];
    for (const level of P.LEVELS) for (let W = a.event.min_weeks; W <= TR.full[level]; W++) for (let k = 0; k < 7; k++) {
      const date = plus(TODAY, 7 * W + k);   // leaves exactly W weeks (k < 7), and walks the day of the week round
      const p = P.build(a, data, { date, today: TODAY, level });
      assert.strictEqual(p.status, 'ok'); assert.strictEqual(p.train.weeks, W); assert.strictEqual(p.train.level, level);
      const ses = p.steps.filter(x => x.week), tp = TR.plans[level + '-' + W];
      assert.strictEqual(ses.length, tp.weeks.reduce((n, wk) => n + wk[2].length, 0), `${a.id} ${level}-${W}: a session lost`);
      assert.strictEqual(p.train.list.length, W);
      ses.forEach(x => {
        assert.ok(x.date >= TODAY && x.date < date, `${a.id}: a session outside the run-up`);
        const lo = plus(date, -(W - x.week) * 7 - 5), hi = plus(date, -(W - x.week) * 7 + 1);
        assert.ok(x.date >= lo && x.date <= hi, `${a.id} ${level}-${W}: week ${x.week} session ${x.date} outside its week`);
        assert.ok(![dow(plus(date, -5)), dow(plus(date, -1))].includes(dow(x.date)), `${a.id}: a session on a rest day`);
      });
      const keys = ses.filter(x => x.id.endsWith('-5'));
      assert.strictEqual(keys.length, W - 1, `${a.id}: one key session a week, the challenge itself being the day`);
      keys.forEach(x => assert.strictEqual(dow(x.date), dow(date)));
      assert.ok(p.train.intro.includes('The ' + WD[dow(date)] + ' ' + TR.key), `${a.id}: the key session is named on the reader's day: ${p.train.intro}`);
      assert.ok(!/\{d\d\}/.test(JSON.stringify(p)), 'every day name filled in');
      assert.strictEqual(p.steps.find(x => x.id === 'train-start').date, plus(date, -7 * W + 2));
      assert.strictEqual(!!p.train.warn, tp.warn != null); if (p.train.warn) assert.ok(p.notes.includes(p.train.warn));
      checkSourced(a, p);
    }
  }
});
t('the starting level changes the sessions, and the engine\'s warning about too fast a build shows on the plan', () => {
  const a = byId['walk-yorkshire-three-peaks'], d = plus(TODAY, 7 * 12 + 3);
  const first = lv => P.build(a, data, { date: d, today: TODAY, level: lv }).steps.find(x => x.id === 't1-5').text;
  assert.ok(first('starter').includes('2 hours') && first('active').includes('4 hours') && first('advanced').includes('6 hours'));
  assert.strictEqual(P.build(a, data, { date: d, today: TODAY }).train.level, 'active', 'no level means the engine\'s own default, active');
  // the engine says to choose more weeks when its default would build too fast from a starting point: the planner does
  const long = P.build(a, data, { date: plus(TODAY, 7 * 20), today: TODAY, level: 'starter' });
  assert.strictEqual(long.train.weeks, data.training[a.event.id].full.starter); assert.ok(long.train.weeks > a.event.weeks);
  assert.ok(!long.train.warn && long.notes.some(x => fills(data.notes.train_level_long).test(x)) && !long.fuller);
  const mid = P.build(a, data, { date: d, today: TODAY, level: 'starter' });
  assert.strictEqual(mid.train.weeks, 12); assert.ok(mid.train.warn && mid.notes.some(x => fills(data.notes.train_level_short).test(x)));
  assert.strictEqual(mid.fuller, plus(TODAY, 7 * long.train.weeks));
  assert.ok(!P.build(a, data, { date: mid.fuller, today: TODAY, level: 'starter' }).train.warn, 'the date offered gives the whole plan, with no warning');
  const short = P.build(a, data, { date: plus(TODAY, 7 * 8 + 3), today: TODAY, level: 'starter' });
  assert.ok(short.notes.some(x => x.startsWith('This plan is too short for your starting point.')));
  assert.ok(!P.build(a, data, { date: d, today: TODAY, level: 'active' }).notes.some(x => x.includes('too short for your starting point')));
});
t('the engine event\'s "before this plan" line is on the training step', () => {
  for (const a of acts.filter(x => x.event && x.event.prerequisite)) {
    const p = P.build(a, data, { date: plus(TODAY, 7 * a.event.weeks), today: TODAY });
    assert.ok(p.steps.find(x => x.id === 'train-start').detail.includes(a.event.prerequisite), a.id);
  }
});
t('a month plan, or a page without the engine\'s data, shows when to start and says why, with no sessions', () => {
  const a = byId['climb-kilimanjaro'];
  const m = P.build(a, data, { month: '2027-09', today: TODAY });
  assert.ok(!m.steps.some(x => x.week) && m.steps.some(x => x.id === 'train-start') && m.notes.includes(data.notes.train_month) && !m.train);
  const bare = Object.assign({}, data, { training: undefined });
  const o = P.build(a, bare, { date: '2027-09-10', today: TODAY });
  assert.ok(!o.steps.some(x => x.week) && o.notes.includes(data.notes.train_offline));
});
t('My year rebuilds a saved plan at its own level; the calendar has every session still to do, with the engine\'s reason', () => {
  const c = P.combine([{ id: 'walk-yorkshire-three-peaks', title: 'Y', activity: byId['walk-yorkshire-three-peaks'], item: { status: 'planned', plan_made: TODAY, date: '2027-06-19', level: 'starter' } }], data, { today: TODAY });
  assert.ok(c.steps.find(x => x.id === 't1-5').text.includes('2 hours'));
  const ses = c.steps.filter(x => x.week);
  const tick = { ticks: { [ses[0].id]: { done: true, at: 'x' } } };
  const b = P.build(byId['walk-yorkshire-three-peaks'], data, { date: '2027-06-19', today: TODAY, level: 'starter' });
  const f = P.ics([{ id: 'y', cid: 'walk-yorkshire-three-peaks', title: 'Y', label: b.label, steps: P.applyMarks(b, tick, data) }], data, { today: TODAY, stamp: '20261106T000000Z' });
  assert.strictEqual(f.count, b.steps.length - 1);
  const un = f.text.replace(/\r\n /g, '');
  assert.ok(un.includes('UID:ddr-walk-yorkshire-three-peaks-' + ses[1].id + '@') && !un.includes('-' + ses[0].id + '@'));
  assert.ok(un.includes(P.build(byId['walk-yorkshire-three-peaks'], data, { date: '2027-06-19', today: TODAY }).steps.find(x => x.week).why.split(' ').slice(0, 3).join(' ')));
  assert.ok(/Why: it /.test(un.replace(/\\,/g, ',')), 'training reasons are labelled Why:, not Why then:');
});
/* ---- My year (day 4): combine() puts every saved plan together ---- */
const entry = (id, item) => ({ id, title: byId[id] ? byId[id].title : id, item: Object.assign({ status: 'planned', plan_made: TODAY }, item), activity: byId[id] || null });
const anyFlex = acts.filter(a => !a.event && !a.dates && a.kit.length && a.kind === 'experience');
t('one plan alone: the same steps as build(), nothing moved, no clashes', () => {
  const a = byId['walk-yorkshire-three-peaks'], c = P.combine([entry(a.id, { date: '2027-06-19' })], data, { today: TODAY });
  const b = P.build(a, data, { date: '2027-06-19', today: TODAY });
  assert.deepStrictEqual(c.steps.map(s => [s.id, s.date]), b.steps.map(s => [s.id, s.date]));
  assert.ok(c.steps.every(s => !s.moved && s.pid === a.id)); assert.strictEqual(c.clashes.length, 0);
});
t('two things on the same day are flagged, not moved', () => {
  const [a, b] = anyFlex;
  const c = P.combine([entry(a.id, { date: '2027-05-15' }), entry(b.id, { date: '2027-05-15' })], data, { today: TODAY });
  const cl = c.clashes.filter(x => x.kind === 'day'); assert.strictEqual(cl.length, 1); assert.deepStrictEqual(cl[0].ids.sort(), [a.id, b.id].sort());
  assert.ok(cl[0].text.includes(a.title) && cl[0].text.includes('15 May 2027'));
  assert.ok(c.steps.filter(s => s.id === 'day').every(s => s.date === '2027-05-15'));
});
t('a done item does not clash', () => {
  const [a, b] = anyFlex;
  assert.strictEqual(P.combine([entry(a.id, { date: '2027-05-15', status: 'done' }), entry(b.id, { date: '2027-05-15' })], data, { today: TODAY }).clashes.length, 0);
});
t('two training plans at once are flagged with the overlap', () => {
  const c = P.combine([entry('climb-kilimanjaro', { date: '2027-09-10' }), entry('walk-yorkshire-three-peaks', { date: '2027-08-14' })], data, { today: TODAY });
  const cl = c.clashes.find(x => x.kind === 'train'); assert.ok(cl, 'overlap flagged');
  const ts = c.steps.filter(s => s.id === 'train-start').map(s => s.date).sort();
  assert.strictEqual(cl.from, ts[1]); assert.strictEqual(cl.to, '2027-08-14');
  const far = P.combine([entry('climb-kilimanjaro', { date: '2027-09-10' }), entry('walk-yorkshire-three-peaks', { date: '2027-03-06' })], data, { today: TODAY });
  assert.ok(!far.clashes.some(x => x.kind === 'train'), 'no overlap, no flag');
});
t('a flexible step on the day of another plan moves off it, inside its own run-up, and says why', () => {
  // find a plan with a flexible step, then put another activity's day on that step's date
  const a = anyFlex[0], pa = P.build(a, data, { date: '2027-06-19', today: TODAY }), st = pa.steps.find(s => s.flexible && s.date < pa.date);
  const b = anyFlex.find(x => x.id !== a.id && x.time === 'afternoon') || anyFlex[1];
  const c = P.combine([entry(a.id, { date: '2027-06-19' }), entry(b.id, { date: st.date })], data, { today: TODAY });
  const moved = c.steps.find(s => s.pid === a.id && s.id === st.id);
  assert.ok(moved.moved && moved.moved.by === 'day'); assert.notStrictEqual(moved.date, st.date);
  assert.ok(moved.date >= TODAY && moved.date < pa.date, 'stays in its run-up');
  assert.ok(moved.moved.why.includes(b.title));
  assert.ok(fills(data.notes.moved_day).test(moved.moved.why));
});
t('a busy day is spread out; fixed steps never move', () => {
  const four = anyFlex.slice(0, 4).map(a => entry(a.id, { date: '2027-07-24' }));
  const c = P.combine(four, data, { today: TODAY });
  const per = {}; c.steps.forEach(s => { per[s.date] = (per[s.date] || 0) + 1; });
  const kitDay = '2027-07-10';
  assert.ok(per[kitDay] <= data.busy, 'kit day no longer over-full: ' + per[kitDay]);
  c.steps.filter(s => s.moved).forEach(s => { assert.ok(s.flexible); assert.strictEqual(s.moved.by, 'busy'); assert.ok(fills(data.notes.moved_busy).test(s.moved.why)); });
  assert.ok(c.steps.some(s => s.moved));
});
t('the reader\'s own moves and ticks are kept; a move outside the run-up is ignored', () => {
  const a = anyFlex[0], pa = P.build(a, data, { date: '2027-06-19', today: TODAY }), st = pa.steps.find(s => s.flexible && s.date < pa.date);
  const fixed = pa.steps.find(s => !s.flexible && s.id !== 'day');
  const ok = P.combine([entry(a.id, { date: '2027-06-19', moves: { [st.id]: { date: '2027-06-18' } }, ticks: { [fixed.id]: { done: true } } })], data, { today: TODAY });
  const m = ok.steps.find(s => s.id === st.id); assert.strictEqual(m.date, '2027-06-18'); assert.strictEqual(m.moved.by, 'you');
  assert.ok(ok.steps.find(s => s.id === fixed.id).done);
  const bad = P.combine([entry(a.id, { date: '2027-06-19', moves: { [st.id]: { date: '2027-06-25' }, [fixed.id]: { date: '2027-06-01' } } })], data, { today: TODAY });
  assert.strictEqual(bad.steps.find(s => s.id === st.id).date, st.date); assert.strictEqual(bad.steps.find(s => s.id === fixed.id).date, fixed.date);
});
t('a date on the list without a saved plan, and the reader\'s own items, show as the day only', () => {
  const c = P.combine([{ id: 'x-abc', title: 'Paint the shed', item: { status: 'want', date: '2027-04-03' }, activity: null }, entry('parkrun', { month: '2027-05', plan_made: '' })], data, { today: TODAY });
  assert.strictEqual(c.steps.length, 2); assert.ok(c.steps.every(s => s.bare && s.id === 'day'));
  assert.strictEqual(c.steps[1].date, '2027-05-01'); assert.ok(c.steps[1].by_month);
});
t('combine over many random mixes: nothing lost, only flexible steps move, always inside their window', () => {
  let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let r = 0; r < 150; r++) {
    const picks = [...new Set(Array.from({ length: 2 + rnd(6) }, () => acts[rnd(acts.length)]))];
    const es = picks.map(a => { const sug = P.suggest(a, { today: TODAY }); return entry(a.id, rnd(3) ? { date: plus('2027-01-01', rnd(240)) } : sug.month ? { month: sug.month } : { date: sug.date }); });
    const c = P.combine(es, data, { today: TODAY });
    let total = 0;
    es.forEach(e => {
      const b = P.build(e.activity, data, Object.assign({ today: TODAY }, e.item.date ? { date: e.item.date } : { month: e.item.month }));
      const mine = c.steps.filter(s => s.pid === e.id);
      if (b.status !== 'ok') { assert.strictEqual(mine.length, 0); return; }
      total += b.steps.length;
      assert.deepStrictEqual(mine.map(s => s.id).sort(), b.steps.map(s => s.id).sort(), e.id + ': steps lost');
      mine.forEach(s => {
        const o = b.steps.find(x => x.id === s.id);
        if (!o.flexible) assert.strictEqual(s.date, o.date, e.id + ': a fixed step moved: ' + s.id);
        if (s.moved) { assert.ok(s.date >= TODAY); assert.ok(o.date < b.date ? s.date < b.date : s.date > b.date, e.id + ': moved across its day'); }
      });
    });
    assert.strictEqual(c.steps.length, total);
    assert.deepStrictEqual(P.combine(es, data, { today: TODAY }), c, 'same inputs, same result');
  }
});

/* ---- Add to my calendar (day 5): ics() ---- */
const unfold = txt => txt.replace(/\r\n /g, '');
const events = txt => unfold(txt).split('BEGIN:VEVENT').slice(1).map(b => Object.fromEntries(b.split('\r\n').filter(l => /^[A-Z-]+[;:]/.test(l)).map(l => { const i = l.search(/[;:]/); return [l.slice(0, i), l.slice(l.indexOf(':') + 1)]; })));
const unesc = s => s.replace(/\\n/g, '\n').replace(/\\([,;\\])/g, '$1');
const grp = (a, p, steps) => ({ id: a.id, cid: a.id, title: a.title, by_month: p.by_month, label: p.label, steps: steps || p.steps });
const STAMP = '20261102T090000Z';
t('calendar file: well formed, CRLF, every line at most 75 octets, one event per step still to do', () => {
  for (const a of acts) {
    const s = P.suggest(a, { today: TODAY }), p = P.build(a, data, Object.assign({ today: TODAY }, s.month ? { month: s.month } : { date: s.date }));
    if (p.status !== 'ok') continue;
    const f = P.ics([grp(a, p)], data, { today: TODAY, stamp: STAMP });
    assert.ok(f.text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n') && f.text.endsWith('END:VCALENDAR\r\n'), a.id);
    assert.ok(!/[^\r]\n/.test(f.text), a.id + ': bare LF');
    f.text.split('\r\n').forEach(l => assert.ok(Buffer.byteLength(l) <= 75, a.id + ': long line ' + l));
    const ev = events(f.text);
    assert.strictEqual(ev.length, p.steps.length); assert.strictEqual(f.count, p.steps.length);
    assert.strictEqual(new Set(ev.map(e => e.UID)).size, ev.length, a.id + ': UIDs not unique');
    ev.forEach((e, i) => {
      const st = p.steps[i];
      assert.strictEqual(e.DTSTART, st.date.replace(/-/g, '')); assert.strictEqual(e.DTEND, plus(st.date, 1).replace(/-/g, ''));
      const d = unesc(e.DESCRIPTION);
      if (st.detail) assert.ok(d.includes(st.detail), a.id + ': detail missing');
      if (st.strand === 'safety') assert.ok(d.includes(a.safety), a.id + ': safety line missing from the calendar');
      (st.links || []).forEach(l => assert.ok(d.includes(l.url), a.id + ': link missing'));
      (st.items || []).forEach(k => assert.ok(d.includes(k.name) && d.includes(k.url), a.id + ': kit missing'));
      assert.ok(d.includes('/list/' + a.id + '/#plan'));
      // our ids and the parameters DDR.affUrl adds (a maker's own product id, e.g. Weber's course ?pid=, is not one)
      assert.ok(!/[?&](tag|partner_id)=|viator\.com\S*[?&]pid=|norofico|P00328792|NQBPMKU/i.test(d), a.id + ': affiliate tag in the calendar');
    });
  }
});
t('calendar file: summaries and reasons come from planner.yaml; a month plan says so; text is escaped', () => {
  const a = byId['take-up-beekeeping'], p = P.build(a, data, { month: '2027-03', today: TODAY });
  const ev = events(P.ics([grp(a, p)], data, { today: TODAY, stamp: STAMP }).text);
  const day = ev.find(e => e.UID.endsWith('-day@dontdieretired.com'));
  assert.strictEqual(unesc(day.SUMMARY), data.notes.cal_day_month.replace('{title}', a.title).replace('{month}', 'March 2027'));
  assert.strictEqual(day.TRANSP, 'OPAQUE');
  ev.filter(e => e !== day).forEach(e => { assert.ok(fills(data.notes.cal_step).test(unesc(e.SUMMARY))); assert.strictEqual(e.TRANSP, 'TRANSPARENT'); assert.ok(/Why then: /.test(unesc(e.DESCRIPTION))); });
  const odd = { id: 'x-1', cid: null, title: 'Tea; cake, and a\\nap\nnow', by_month: false, label: '', steps: [{ id: 'day', strand: 'day', date: '2026-12-01', text: 'Tea; cake, and a\\nap\nnow', why: '', links: [], bare: true }] };
  const t2 = P.ics([odd], data, { today: TODAY, stamp: STAMP }).text;
  assert.ok(unfold(t2).includes('SUMMARY:Tea\\; cake\\, and a\\\\nap\\nnow\r\n'));
  assert.ok(unfold(t2).includes('UID:ddr-x-1-day@dontdieretired.com'));
});
t('calendar file: ticked steps and steps gone by are left out; moved steps go on their new day; long Unicode folds whole', () => {
  const a = byId['kitesurfing-lesson'], p = P.build(a, data, { date: '2027-04-10', today: TODAY });
  const flex = p.steps.find(s => s.flexible && s.date < p.date), fixed = p.steps.find(s => !s.flexible && s.strand !== 'day');
  const to = plus(flex.date, -2);
  const marked = P.applyMarks(p, { ticks: { [fixed.id]: { done: true, at: 'x' } }, moves: { [flex.id]: { date: to, at: 'x' } } }, data);
  const ev = events(P.ics([grp(a, p, marked)], data, { today: TODAY, stamp: STAMP }).text);
  assert.strictEqual(ev.length, p.steps.length - 1);
  assert.ok(!ev.some(e => e.UID.endsWith('-' + fixed.id + '@dontdieretired.com')));
  const m = ev.find(e => e.UID.endsWith('-' + flex.id + '@dontdieretired.com'));
  assert.strictEqual(m.DTSTART, to.replace(/-/g, '')); assert.ok(unesc(m.DESCRIPTION).includes('You moved this from'));
  const later = P.ics([grp(a, p)], data, { today: plus(p.steps[2].date, 1), stamp: STAMP });
  assert.strictEqual(later.count, p.steps.filter(s => s.date > p.steps[2].date).length);
  const u = { id: 'x-2', cid: null, title: 'Café ☕ '.repeat(30), by_month: false, label: '', steps: [{ id: 'day', strand: 'day', date: '2026-12-01', text: 'x', why: '', links: [], bare: true }] };
  const tx = P.ics([u], data, { today: TODAY, stamp: STAMP }).text;
  tx.split('\r\n').forEach(l => assert.ok(Buffer.byteLength(l) <= 75));
  assert.ok(Buffer.from(tx).toString() === tx && !tx.includes('�'));
  assert.strictEqual(unesc(events(tx)[0].SUMMARY), u.title);
});
t('calendar file from My year: every plan together, auto-moves kept, done plans and their steps still left to the caller', () => {
  const ids = anyFlex.slice(0, 3).map(a => a.id);
  const es = ids.map(id => entry(id, { date: '2027-05-15' }));
  const c = P.combine(es, data, { today: TODAY });
  const groups = c.plans.map(p => ({ id: p.id, cid: p.cid, title: p.title, by_month: !p.date, label: p.label, steps: c.steps.filter(s => s.pid === p.id) }));
  const ev = events(P.ics(groups, data, { today: TODAY, stamp: STAMP }).text);
  assert.strictEqual(ev.length, c.steps.length);
  c.steps.filter(s => s.moved).forEach(s => { const e = ev.find(x => x.UID === 'ddr-' + s.pid + '-' + s.id + '@dontdieretired.com'); assert.strictEqual(e.DTSTART, s.date.replace(/-/g, '')); assert.ok(unesc(e.DESCRIPTION).includes(s.moved.why)); });
  assert.deepStrictEqual(P.ics(groups, data, { today: TODAY, stamp: STAMP }), P.ics(groups, data, { today: TODAY, stamp: STAMP }), 'same inputs, same file');
});

/* Planner Plus day 8: where it is and getting there; checkpoint fixes */
t('trip: no place asks for one; a typed place gives only the planner.yaml searches, the place URL-encoded and nothing else', () => {
  const T = data.trip, any = acts.find(a => !a.where && a.country === ''), uk = acts.find(a => !a.where && a.country === 'GB'), us = acts.find(a => !a.where && a.country === 'US');
  assert.ok(P.trip(any, data, {}).needs); assert.ok(P.trip(any, data, { place: '   ' }).needs);
  const tpl = T.links.map(l => new RegExp('^' + l.url.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace('{q}', '[^&#]*') + '$'));
  for (const [a, place] of [[any, 'Hay-on-Wye'], [uk, 'Bath & "Wells" #2'], [us, 'Portland, ME']]) {
    const r = P.trip(a, data, { place, when: '14 August 2027' });
    assert.ok(!r.needs && !r.sourced); assert.strictEqual(r.label, place);
    const all = r.where.concat(r.getting);
    assert.ok(r.where.length >= 1 && r.where.every(l => l.id === 'map'));
    all.forEach(l => { assert.ok(tpl.some(x => x.test(l.url)), 'not a planner.yaml link: ' + l.url); assert.ok(!/[{}<>"\s]/.test(l.url)); assert.strictEqual(l.aff, null); });
    const ids = all.map(l => l.id);
    assert.strictEqual(ids.includes('national-rail'), a.country === 'GB'); assert.strictEqual(ids.includes('amtrak'), a.country === 'US');
    assert.ok(r.help.includes('14 August 2027'));
  }
  const m = P.trip(uk, data, { place: 'Bath & "Wells" #2' }).where[0].url;
  assert.ok(m.endsWith(encodeURIComponent('Bath & "Wells" #2, UK')), m);
  assert.ok(P.trip(uk, data, { place: 'Leeds, UK' }).where[0].url.endsWith(encodeURIComponent('Leeds, UK')));
  assert.ok(P.trip(any, data, {}).help === '' && P.trip(any, data, { place: 'x' }).help.includes(data.trip.when_none));
  assert.strictEqual(P.trip(any, data, { place: 'a<script>\u0000b' }).label, 'a script b');
});
t('trip: an activity\'s own sourced place wins over a typed one and carries its source', () => {
  const a = Object.assign({}, acts.find(x => x.id === 'go-to-edinburgh-fringe'), { where: { town: 'Edinburgh', venue: 'Test venue', postcode: 'EH1 1AA', country: 'GB', note: 'A note.', source: { label: 'Example', url: 'https://example.org/', checked: '2026-11-08' } } });
  const r = P.trip(a, data, { place: 'Glasgow' });
  assert.ok(r.sourced); assert.strictEqual(r.label, 'Test venue, Edinburgh, EH1 1AA'); assert.strictEqual(r.source.url, 'https://example.org/');
  assert.ok(r.getting.some(l => l.id === 'national-rail'));
});
t('checkpoint fixes: Fringe travel step in the run-up; beekeeping in season; month safety "before you start"; event intro split', () => {
  const f = P.build(byId['go-to-edinburgh-fringe'], data, { date: '2027-08-14', today: TODAY });
  const s2 = f.steps.find(s => s.id === 'start-2');
  assert.ok(s2 && s2.strand === 'travel' && s2.date < f.date);
  assert.ok(!(f.steps.find(s => s.id === 'day').detail || '').includes('Reserve your train'));
  assert.ok(!f.steps.some(s => s.id === 'travel'), 'the Fringe\'s own travel step stands in for the general one');
  assert.strictEqual(s2.detail, data.trip.step_detail);
  const gn = P.build(byId['run-great-north-run'], data, { date: '2027-09-12', today: TODAY });
  if (byId['run-great-north-run'].place_tied) assert.ok(gn.steps.find(s => s.id === 'travel').detail === data.trip.step_detail);
  const b = P.build(byId['take-up-beekeeping'], data, { month: '2027-03', today: TODAY });
  const hb = b.steps.find(s => s.id === 'start-1'), fs = b.steps.find(s => s.id === 'start-2');
  assert.ok(hb.date >= '2027-03-01' && fs.date > hb.date, JSON.stringify([hb.date, fs.date]));
  const sf = b.steps.find(s => s.id === 'safety');
  if (sf) assert.strictEqual(sf.text, data.steps.safety_month.text);
  const day = P.build(byId['go-to-edinburgh-fringe'], data, { date: '2027-08-14', today: TODAY }).steps.find(s => s.id === 'safety');
  if (day) assert.strictEqual(day.text, data.steps.safety.text);
  assert.ok(!/training plan/.test(data.kinds.event.why) && /training plan/.test(data.kinds.event.why_train));
});

/* More than one day (Robin, 7 Nov 2026) */
t('a stay: ready by the first day, one day step carrying the last day, the label reads as a range; bad last days are ignored', () => {
  const a = byId['go-to-edinburgh-fringe'];
  const one = P.build(a, data, { date: '2027-08-14', today: TODAY }), p = P.build(a, data, { date: '2027-08-14', until: '2027-08-18', today: TODAY });
  assert.strictEqual(p.label, '14 to 18 August 2027'); assert.strictEqual(p.until, '2027-08-18');
  assert.deepStrictEqual(p.steps.filter(s => s.strand !== 'day').map(s => [s.id, s.date]), one.steps.filter(s => s.strand !== 'day').map(s => [s.id, s.date]));
  const d = p.steps.find(s => s.id === 'day'); assert.strictEqual(d.date, '2027-08-14'); assert.strictEqual(d.until, '2027-08-18');
  assert.strictEqual(d.why, data.steps.day_span.why.replace('{date}', p.label));
  assert.strictEqual(P.build(a, data, { date: '2027-07-30', until: '2027-08-02', today: TODAY }).label, '30 July to 2 August 2027');
  assert.strictEqual(P.build(a, data, { date: '2027-12-30', until: '2028-01-02', today: TODAY }).label, '30 December 2027 to 2 January 2028');
  for (const bad of ['2027-08-14', '2027-08-10', '2027-09-14', 'x', undefined]) assert.strictEqual(P.build(a, data, { date: '2027-08-14', until: bad, today: TODAY }).until, '');
  assert.strictEqual(P.build(a, data, { month: '2027-08', until: '2027-08-18', today: TODAY }).until, '');
  const tr = P.trip(a, data, { place: 'Edinburgh', when: p.label, from: '14 August 2027', to: '18 August 2027' });
  assert.ok(tr.help.includes('14 August 2027 to travel there') && tr.help.includes('18 August 2027 to come back'));
  const habit = acts.find(x => x.kind === 'habit'); assert.strictEqual(P.build(habit, data, { date: '2027-03-01', until: '2027-03-05', today: TODAY }).until, '');
});
t('a stay in My year: one calendar block, overlaps flagged, flexible steps kept off every day of it', () => {
  const f = byId['go-to-edinburgh-fringe'], g = byId['visit-an-open-garden'];
  const ent = [
    { id: f.id, title: f.title, activity: f, item: { date: '2027-08-14', until: '2027-08-18', plan_made: TODAY, status: 'planned' } },
    { id: g.id, title: g.title, activity: g, item: { date: '2027-08-16', plan_made: TODAY, status: 'planned' } },
  ];
  const c = P.combine(ent, data, { today: TODAY });
  const sp = c.clashes.filter(x => x.kind === 'span'); assert.strictEqual(sp.length, 1);
  assert.ok(sp[0].text.includes('14 to 18 August 2027') && sp[0].text.includes(g.title));
  assert.ok(!c.steps.some(s => s.flexible && s.pid === g.id && s.date >= '2027-08-14' && s.date <= '2027-08-18' && s.strand !== 'day'));
  const fp = c.plans.find(p => p.id === f.id);
  const ev = events(P.ics([{ id: f.id, cid: f.id, title: f.title, by_month: false, label: fp.label, steps: c.steps.filter(s => s.pid === f.id) }], data, { today: TODAY, stamp: STAMP }).text);
  const day = ev.find(e => e.UID.endsWith('-day@dontdieretired.com'));
  assert.strictEqual(day.DTSTART, '20270814'); assert.strictEqual(day.DTEND, '20270819');
  const w = P.window(fp.plan, { flexible: true, date: '2027-08-20' }, TODAY); assert.strictEqual(w.min, '2027-08-19');
});
t('find one near you (23 Nov): official finders on the first step, ahead of the links, not repeated, none with an affiliate id; also in Plan it yourself', () => {
  const b = byId['take-up-beekeeping'];
  assert.ok(b && b.finders.length >= 3);
  assert.ok(b.finders.every(f => /^https:\/\//.test(f.url) && f.why && ['uk', 'us', 'any'].includes(f.region)));
  const fu = new Set(b.finders.map(f => f.url.toLowerCase().replace(/\/$/, '')));
  assert.ok(!b.links.some(l => fu.has(l.url.toLowerCase().replace(/\/$/, ''))), 'a finder is repeated in the links');
  const plan = P.build(b, data, { today: '2026-11-23', month: '2027-03' });
  assert.strictEqual(plan.status, 'ok');
  const first = plan.steps.find(x => x.id === 'start-0');
  assert.deepStrictEqual(first.links.slice(0, b.finders.length).map(l => l.url), b.finders.map(f => f.url));
  assert.ok(first.links.every(l => !l.aff) && first.detail === data.trip.find_detail);
  const d = P.diy(b, data, {});
  assert.deepStrictEqual(d.finders.map(f => f.url), b.finders.map(f => f.url));
  // an activity without finders: first step as before, no finder words
  const other = acts.find(a => !(a.finders || []).length && a.links.length && !a.event);
  const p2 = P.build(other, data, { today: '2026-11-23', month: '2027-06' });
  if (p2.status === 'ok') { const f2 = p2.steps.find(x => x.id === 'start-0'); if (f2) assert.ok(f2.detail !== data.trip.find_detail); }
  for (const a of acts) assert.ok(Array.isArray(a.finders));
});
t('hostels by area (23 Nov): Scotland gets Hostelling Scotland, Wales and England get YHA, Northern Ireland neither, no area both', () => {
  const pick = pl => acts.find(a => a.place_tied && a.kind !== 'habit' && a.country === 'GB' && a.places.length === 1 && a.places[0] === pl);
  const ids = (a, place) => P.trip(a, data, { place: place || 'Somewhere', date: '2027-06-01' }).stay.more.map(l => l.id);
  const sc = pick('scotland'), wa = pick('wales'), lo = pick('london'), ni = pick('northern-ireland');
  assert.ok(sc && wa && lo);
  assert.ok(ids(sc).includes('hostelling-scotland') && !ids(sc).includes('yha'));
  assert.ok(ids(wa).includes('yha') && !ids(wa).includes('hostelling-scotland'));
  assert.ok(ids(lo).includes('yha') && !ids(lo).includes('hostelling-scotland'));
  if (ni) assert.ok(!ids(ni).includes('yha') && !ids(ni).includes('hostelling-scotland') && ids(ni).includes('campsites-map'));
  // not tied to an area, but a stay in Great Britain: both, as before
  const free = Object.assign({}, acts.find(a => !a.place_tied && a.kind !== 'habit'), { country: 'GB', places: [] });
  const r = P.trip(free, data, { place: 'Leeds', date: '2027-03-01', until: '2027-03-03' }).stay.more.map(l => l.id);
  assert.ok(r.includes('yha') && r.includes('hostelling-scotland'));
});
t('trip day 9: where to stay for a trip away (dated nights), folded for a single day, none for a habit or a local thing; where to eat near the place', () => {
  const T = data.trip, esc_ = x => x.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
  const tpl = T.links.flatMap(l => [l.url, l.url_dated].filter(Boolean)).map(u => new RegExp('^' + esc_(u).replace(/\\\{(q(?:_[a-z]+)?)\\\}|\{(q(?:_[a-z]+)?)\}/g, '[^&#]*').replace(/\{(in|out)\}/g, '\\d{4}-\\d{2}-\\d{2}') + '$'));
  const f = byId['go-to-edinburgh-fringe'];
  assert.ok(f.place_tied);
  // a stay over several days: open, the first and last days as the nights, the help names them
  const r = P.trip(f, data, { place: 'Edinburgh', date: '2027-08-14', until: '2027-08-18', from: '14 August 2027', to: '18 August 2027' });
  assert.ok(r.away && r.head === T.head_away && r.stay.open);
  const bk = r.stay.links.find(l => l.id === 'hotels');
  assert.ok(bk.url.includes('ss=' + encodeURIComponent('Edinburgh, UK')) && bk.url.includes('checkin=2027-08-14') && bk.url.includes('checkout=2027-08-18'));
  assert.ok(r.stay.help.includes('14 August 2027') && r.stay.help.includes('18 August 2027'));
  assert.ok(r.stay.more.some(l => l.id === 'hostelling-scotland') && !r.stay.more.some(l => l.id === 'yha') && !r.stay.more.some(l => l.id === 'hi-usa'));
  const all = r.where.concat(r.getting, r.stay.links, r.stay.more, r.eat.links);
  all.forEach(l => { assert.ok(tpl.some(x => x.test(l.url)), 'not a planner.yaml link: ' + l.url); assert.ok(!/[{}<>"\s]/.test(l.url), l.url); assert.strictEqual(l.aff, null); });
  assert.ok(r.eat.links.find(l => l.id === 'eat-map').url.endsWith(encodeURIComponent(T.near_q.eat + ' Edinburgh, UK')));
  assert.ok(r.eat.help.includes('Edinburgh'));
  // a single day away: folded, that night
  const one = P.trip(f, data, { place: 'Edinburgh', date: '2027-08-14' });
  assert.ok(!one.stay.open && one.stay.links[0].url.includes('checkin=2027-08-14&checkout=2027-08-15') && one.stay.help.includes('14 August 2027'));
  // a month: no dates in the search
  const m = P.trip(f, data, { place: 'Edinburgh', date: '2027-08-01', by_month: true });
  assert.ok(!/checkin|checkout/.test(m.stay.links[0].url) && m.stay.help === T.stay_help_month);
  // a habit: no stay, no eat; a thing not tied to a place on one day: eat only; but over several days it is away
  const habit = acts.find(x => x.kind === 'habit' && !x.where), local = acts.find(x => !x.place_tied && x.kind !== 'habit' && !x.where);
  const h = P.trip(habit, data, { place: 'Leeds', date: '2027-03-01' }); assert.ok(!h.stay && !h.eat && h.head === T.head && !h.away);
  const lo = P.trip(local, data, { place: 'Leeds', date: '2027-03-01' }); assert.ok(!lo.stay && lo.eat && lo.head === T.head);
  assert.ok(P.trip(local, data, { place: 'Leeds', date: '2027-03-01', until: '2027-03-03' }).stay.open);
  // US places get US hostels, not British ones; no place still asks first
  const us = acts.find(a => !a.where && a.country === 'US' && a.place_tied && a.kind !== 'habit');
  if (us) { const u = P.trip(us, data, { place: 'Portland, ME', date: '2027-05-01' }); assert.ok(u.stay.more.some(l => l.id === 'hi-usa') && !u.stay.more.some(l => l.id === 'yha')); }
  // no place typed: a place-tied activity without sourced `where:` asks first; one with it (the Fringe, since 16 Nov) does not
  const bare = acts.find(a => a.place_tied && !a.where && a.kind !== 'habit');
  const nd = P.trip(bare, data, { date: '2027-08-14' }); assert.ok(nd.needs && !nd.stay && nd.head === T.head_away);
  const fw = P.trip(f, data, { date: '2027-08-14' }); assert.ok(!fw.needs && fw.sourced && fw.label === 'Edinburgh' && fw.stay);
  // every real activity: links only from planner.yaml, never an affiliate id, never a raw placeholder
  for (const a of acts) {
    const x = P.trip(a, data, { place: 'Town & "Place"', date: '2027-06-05', until: '2027-06-07' });
    [].concat(x.where, x.getting, x.stay ? x.stay.links.concat(x.stay.more) : [], x.eat ? x.eat.links : []).forEach(l => { assert.ok(!/[{}<>"\s]/.test(l.url), a.id + ' ' + l.url); assert.strictEqual(l.aff, null); });
  }
});

/* ---------------- Planner Plus day 10: while you're there, goes well with, trips and training ---------------- */
const TOUR_AFF = ['viator', 'getyourguide'];
t('trip day 10: tour searches only for a trip away, with the place in them and only the tour affiliate ids', () => {
  const T = data.trip, f = byId['go-to-edinburgh-fringe'];
  const r = P.trip(f, data, { place: 'Edinburgh', date: '2027-08-14', until: '2027-08-18' });
  assert.ok(r.near && r.near.links.length === 2 && r.near.head.includes('Edinburgh') && r.near.help === T.near_tours_help);
  r.near.links.forEach(l => { assert.ok(TOUR_AFF.includes(l.aff)); assert.ok(l.url.includes(encodeURIComponent('Edinburgh, UK')), l.url); });
  assert.ok(r.near.links.find(l => l.aff === 'viator').url.startsWith('https://www.viator.com/searchResults/all?text='));
  assert.ok(r.near.links.find(l => l.aff === 'getyourguide').url.startsWith('https://www.getyourguide.com/s/?q='));
  const local = acts.find(x => !x.place_tied && x.kind !== 'habit' && !x.where), habit = acts.find(x => x.kind === 'habit' && !x.where);
  assert.strictEqual(P.trip(local, data, { place: 'Leeds', date: '2027-03-01' }).near, null);
  assert.ok(P.trip(local, data, { place: 'Leeds', date: '2027-03-01', until: '2027-03-02' }).near);
  assert.strictEqual(P.trip(habit, data, { place: 'Leeds', date: '2027-03-01' }).near, null);
  const bare = acts.find(a => a.place_tied && !a.where && a.kind !== 'habit');
  assert.strictEqual(P.trip(bare, data, { date: '2027-08-14' }).near, null, 'no place yet: nothing to search');
  // only planner.yaml links of section near carry an affiliate id, and only these two
  data.trip.links.forEach(l => assert.ok(!l.aff || (l.section === 'near' && TOUR_AFF.includes(l.aff)), l.id));
  for (const a of acts) {
    const x = P.trip(a, data, { place: 'Town & "Place"', date: '2027-06-05', until: '2027-06-07' });
    (x.near ? x.near.links : []).forEach(l => { assert.ok(!/[{}<>"\s]/.test(l.url), a.id + ' ' + l.url); assert.ok(TOUR_AFF.includes(l.aff)); });
  }
});
const planFor = (id, when, made) => P.build(byId[id], data, Object.assign({ today: made || TODAY }, when));
t('trip day 10: nearby activities share an area, never the activity itself or a weekly habit; goes well with starts with related', () => {
  for (const a of acts) {
    assert.ok(Array.isArray(a.nearby) && a.nearby.length <= 6 && Array.isArray(a.goes) && a.goes.length <= 4, a.id);
    a.nearby.forEach(([id, area]) => { const m = byId[id]; assert.ok(m && id !== a.id && m.kind !== 'habit' && typeof area === 'string' && area, a.id + ' ' + id); assert.ok(a.place_tied); });
    a.goes.forEach(id => assert.ok(byId[id] && id !== a.id, a.id + ' goes ' + id));
    assert.strictEqual(new Set(a.goes).size, a.goes.length);
  }
  assert.ok(byId['go-to-edinburgh-fringe'].nearby.length > 0);
});
t('nearby is in season: never an activity whose months miss this one\'s (no Hogmanay on an August Fringe trip), and none out of season for the plan\'s own dates', () => {
  for (const a of acts) a.nearby.forEach(([id]) => {
    const m = byId[id];
    if (a.when.length && m.when.length) assert.ok(m.when.some(x => a.when.includes(x)), a.id + ' offers ' + id + ' out of season');
  });
  assert.ok(!byId['go-to-edinburgh-fringe'].nearby.some(([id]) => id === 'celebrate-hogmanay-in-edinburgh' || id === 'go-to-celtic-connections'));
  // for the plan's dates: an activity open all year is offered, one for other months is not, a stay across two months counts both
  const base = acts.find(a => a.place_tied && a.kind !== 'habit' && !a.event && !a.when.length && !a.dates);
  assert.ok(base, 'a real place-tied activity with no season');
  const mk = (id, when) => Object.assign({}, base, { id, when, nearby: [] });
  const A = Object.assign({}, base, { nearby: [['t-any', 'X'], ['t-jan', 'X'], ['t-aug', 'X'], ['t-sep', 'X']] });
  const acts2 = { [A.id]: A, 't-any': mk('t-any', []), 't-jan': mk('t-jan', [1]), 't-aug': mk('t-aug', [8]), 't-sep': mk('t-sep', [9]) };
  const ids = o => P.extras(A, data, Object.assign({ acts: acts2, today: TODAY, items: {} }, o)).nearby.map(e => e.id);
  assert.deepStrictEqual(ids({ plan: P.build(A, data, { today: TODAY, date: '2027-08-14' }) }), ['t-any', 't-aug']);
  assert.deepStrictEqual(ids({ plan: P.build(A, data, { today: TODAY, date: '2027-08-28', until: '2027-09-02' }) }), ['t-any', 't-aug', 't-sep']);
  assert.deepStrictEqual(ids({ plan: P.build(A, data, { today: TODAY, month: '2027-01' }) }), ['t-any', 't-jan']);
});
const byIdAll = byId;
t('trip day 10: Add to my year puts a nearby activity on a free day of the same trip; events and set dates go to their own page', () => {
  // The real data may have no half-day activity in the Fringe's area (none in Scotland since 19 Nov 2026), so a stand-in
  // one, copied from a real local half-day activity with no fixed date, is added to the Fringe's nearby list for this test.
  const half = acts.find(a => !a.place_tied && a.kind !== 'habit' && a.kind !== 'event' && a.time === 'afternoon' && !a.dates && !a.event && !a.when.length);
  assert.ok(half, 'a real half-day activity to copy');
  const byId0 = byIdAll;
  const byIdT = Object.assign({}, byId0, { 'test-half-day-in-scotland': Object.assign({}, half, { id: 'test-half-day-in-scotland', place_tied: true }) });
  const f = Object.assign({}, byId0['go-to-edinburgh-fringe']);
  f.nearby = f.nearby.concat([['test-half-day-in-scotland', 'Scotland']]);
  const byId = byIdT;
  const planFor = (id, when, made) => P.build(byId[id], data, Object.assign({ today: made || TODAY }, when));
  const plan = planFor('go-to-edinburgh-fringe', { date: '2027-08-14', until: '2027-08-18' });
  const items = { 'go-to-edinburgh-fringe': { date: '2027-08-14', until: '2027-08-18', plan_made: TODAY } };
  const x = P.extras(f, data, { plan, items, acts: byId, today: TODAY });
  assert.strictEqual(x.nearby.length, f.nearby.length);
  x.nearby.forEach(e => {
    const m = byId[e.id];
    assert.strictEqual(e.with, f.id); assert.ok(e.area && e.url === '/list/' + e.id + '/');
    if (m.event) assert.ok(!e.when && e.pick === 'event');
    else if (m.dates || m.kind === 'event') assert.ok(!e.when && e.pick === 'fixed');
    else if (m.time !== 'afternoon') assert.ok(!e.when && e.pick === 'long', e.id);
    else if (e.when) { assert.strictEqual(e.when.date, '2027-08-15', 'the second day of the stay'); assert.strictEqual(planFor(e.id, e.when).status, 'ok'); }
  });
  const free = x.nearby.find(e => e.when); assert.ok(free, 'at least one nearby activity can be added');
  // a day already taken by another of the reader's plans is skipped; the trip itself and the activity do not count
  const busy = Object.assign({}, items, { other: { date: '2027-08-15' }, [free.id]: { date: '', month: '' } });
  assert.strictEqual(P.extras(f, data, { plan, items: busy, acts: byId, today: TODAY }).nearby.find(e => e.id === free.id).when.date, '2027-08-16');
  const full = Object.assign({}, items, { o2: { date: '2027-08-15', until: '2027-08-18' } });
  assert.strictEqual(P.extras(f, data, { plan, items: full, acts: byId, today: TODAY }).nearby.find(e => e.id === free.id).when.date, '2027-08-14', 'then the first day');
  // already in the reader's year: nothing offered, so nothing is overwritten
  const had = Object.assign({}, items, { [free.id]: { date: '2027-09-01', plan_made: TODAY } });
  const h = P.extras(f, data, { plan, items: had, acts: byId, today: TODAY }).nearby.find(e => e.id === free.id);
  assert.ok(!h.when && h.planned === '1 September 2027');
  // one day: that day; a month: that month; nothing for a plan that is not ok
  const one = P.extras(f, data, { plan: planFor('go-to-edinburgh-fringe', { date: '2027-08-14' }), items: {}, acts: byId, today: TODAY }).nearby.find(e => e.id === free.id);
  assert.strictEqual(one.when.date, '2027-08-14');
  const mo = P.extras(f, data, { plan: planFor('go-to-edinburgh-fringe', { month: '2027-08' }), items: {}, acts: byId, today: TODAY }).nearby.find(e => e.id === free.id);
  assert.deepStrictEqual(mo.when, { month: '2027-08' });
  assert.deepStrictEqual(P.extras(f, data, { plan: planFor('go-to-edinburgh-fringe', { date: '2026-10-01' }), acts: byId, today: TODAY }), { nearby: [], goes: [] });
  // a habit or a thing not tied to a place has no nearby list
  const local = acts.find(a => !a.place_tied && a.kind !== 'habit' && a.goes.length);
  if (local) assert.strictEqual(P.extras(local, data, { plan: planFor(local.id, { date: '2027-05-01' }), acts: byId, today: TODAY }).nearby.length, 0);
});
t('trip: a one-day event with training puts a nearby half-day on the day after, never on the event day (21 Nov 2026)', () => {
  const half = acts.find(a => !a.place_tied && a.kind !== 'habit' && a.kind !== 'event' && a.time === 'afternoon' && !a.dates && !a.event && !a.when.length);
  assert.ok(half, 'a real half-day activity to copy');
  const byIdT = Object.assign({}, byIdAll, { 'test-half-day-in-london': Object.assign({}, half, { id: 'test-half-day-in-london', place_tied: true }) });
  const m = Object.assign({}, byIdT['run-the-london-marathon']);
  assert.ok(m.event, 'the London Marathon has engine training');
  m.nearby = (m.nearby || []).concat([['test-half-day-in-london', 'London']]);
  const plan = P.build(m, data, { today: TODAY, date: '2027-04-25' });
  assert.strictEqual(plan.status, 'ok');
  const x = P.extras(m, data, { plan, items: {}, acts: byIdT, today: TODAY });
  assert.strictEqual(x.after, true);
  const e = x.nearby.find(n => n.id === 'test-half-day-in-london');
  assert.strictEqual(e.when.date, '2027-04-26', 'the day after the race');
  assert.ok(x.nearby.every(n => !n.when || n.when.date !== '2027-04-25'), 'nothing offered on race day');
  // the day after already taken by another plan: the race day is still not offered; the day after stays the suggestion
  const busy = { other: { date: '2027-04-26' } };
  assert.strictEqual(P.extras(m, data, { plan, items: busy, acts: byIdT, today: TODAY }).nearby.find(n => n.id === e.id).when.date, '2027-04-26');
  // an event without training (the Fringe, one day) keeps that day, and has no `after`
  const f = P.extras(byIdT['go-to-edinburgh-fringe'], data, { plan: P.build(byIdT['go-to-edinburgh-fringe'], data, { today: TODAY, date: '2027-08-14' }), items: {}, acts: byIdT, today: TODAY });
  assert.ok(!f.after);
  assert.ok(/day after/.test(data.trip.near_help_after), 'the words for it are in planner.yaml');
});
t('trip day 10: goes well with, for every real activity: its own suggested date, a plan that works, training and set-date events sent to their page', () => {
  let offered = 0;
  for (const a of acts) {
    if (!a.goes.length) continue;
    const plan = planFor(a.id, P.suggest(a, { today: TODAY }));
    if (plan.status !== 'ok') continue;
    const x = P.extras(a, data, { plan, items: {}, acts: byId, today: TODAY });
    assert.ok(x.goes.every(e => e.id !== a.id && !e.with));
    x.goes.forEach(e => {
      const m = byId[e.id];
      if (m.event) return assert.ok(!e.when && e.pick === 'event', e.id);
      if (!e.when) return assert.ok(['fixed', 'date'].includes(e.pick), e.id);
      offered++;
      const sg = P.suggest(m, { today: TODAY }); assert.deepStrictEqual(e.when, sg.date ? { date: sg.date } : { month: sg.month });
      assert.strictEqual(planFor(e.id, e.when).status, 'ok', e.id);
    });
    // nearby, for every place-tied activity on a stay: every date offered builds, and lies inside the stay
    if (a.place_tied && a.kind !== 'habit' && plan.date && !plan.by_month) {
      const st = planFor(a.id, { date: plan.date, until: P.parse(plan.date) && new Date(P.parse(plan.date).getTime() + 3 * 864e5).toISOString().slice(0, 10) });
      P.extras(a, data, { plan: st, items: {}, acts: byId, today: TODAY }).nearby.filter(e => e.when).forEach(e => {
        assert.ok(e.when.date >= st.date && e.when.date <= st.until, a.id + ' ' + e.id); assert.strictEqual(planFor(e.id, e.when).status, 'ok');
      });
    }
  }
  assert.ok(offered > 20);
});
t('trip day 10: My year does not flag something added to a trip as a clash with it, only while it stays inside the trip', () => {
  const near = byId['go-to-edinburgh-fringe'].nearby.map(n => n[0]).find(id => !byId[id].event && !byId[id].dates && byId[id].kind !== 'event' && byId[id].time === 'afternoon');
  const fr = entry('go-to-edinburgh-fringe', { date: '2027-08-14', until: '2027-08-18' });
  const inTrip = P.combine([fr, entry(near, { date: '2027-08-15', with: 'go-to-edinburgh-fringe' })], data, { today: TODAY });
  assert.strictEqual(inTrip.clashes.length, 0);
  assert.strictEqual(inTrip.steps.find(s => s.pid === near && s.strand === 'day').with, data.notes.with_trip.replace('{title}', byId['go-to-edinburgh-fringe'].title));
  const loose = P.combine([fr, entry(near, { date: '2027-08-15' })], data, { today: TODAY });
  assert.ok(loose.clashes.some(c => c.kind === 'span'), 'without with it is an overlap');
  const moved = P.combine([fr, entry(near, { date: '2027-08-20', with: 'go-to-edinburgh-fringe' })], data, { today: TODAY });
  assert.ok(!moved.steps.find(s => s.pid === near && s.strand === 'day').with && moved.plans.find(p => p.id === near).with === '');
  // one day: the trip and what was added to it share the day without a clash; a third thing on that day still clashes
  const day = [entry('go-to-edinburgh-fringe', { date: '2027-08-14' }), entry(near, { date: '2027-08-14', with: 'go-to-edinburgh-fringe' })];
  assert.strictEqual(P.combine(day, data, { today: TODAY }).clashes.filter(c => c.kind === 'day').length, 0);
  const third = acts.find(a => !a.event && !a.place_tied && a.kind !== 'habit');
  assert.strictEqual(P.combine(day.concat(entry(third.id, { date: '2027-08-14' })), data, { today: TODAY }).clashes.filter(c => c.kind === 'day').length, 1);
  // a month plan added to a trip in the same month
  const mo = P.combine([entry('go-to-edinburgh-fringe', { month: '2027-08' }), entry(near, { month: '2027-08', with: 'go-to-edinburgh-fringe' })], data, { today: TODAY });
  assert.strictEqual(mo.plans.find(p => p.id === near).with, 'go-to-edinburgh-fringe');
});
t('trip day 10: a trip away over training sessions of another plan, or ending the day before its long session, is pointed out as a fact', () => {
  const g = byId['run-great-north-run'], N = data.notes;
  const gp = P.build(g, data, { date: '2027-09-12', today: '2027-05-01', level: 'active' });
  const longs = gp.steps.filter(s => s.role === 'long'), any = gp.steps.filter(s => s.week);
  assert.ok(longs.length > 3);
  const L0 = longs[longs.length - 3].date, d = (x, k) => plus(x, k);
  const gr = { id: g.id, title: g.title, item: { status: 'planned', plan_made: '2027-05-01', date: '2027-09-12', level: 'active' }, activity: g };
  const fr = (from, to) => ({ id: 'go-to-edinburgh-fringe', title: byId['go-to-edinburgh-fringe'].title, item: { status: 'planned', plan_made: '2027-05-01', date: from, until: to }, activity: byId['go-to-edinburgh-fringe'] });
  // over the long session
  let c = P.combine([gr, fr(d(L0, -2), d(L0, 1))], data, { today: '2027-05-01' }).clashes.filter(x => x.kind === 'trip');
  assert.strictEqual(c.length, 1); assert.ok(fills(N.trip_train).test(c[0].text), c[0].text);
  const n = any.filter(s => s.date >= d(L0, -2) && s.date <= d(L0, 1)).length;
  assert.ok(c[0].text.includes(' ' + n + ' of the training sessions') && c[0].text.includes(g.event.key) && c[0].text.includes(P.longDate(L0)));
  assert.deepStrictEqual(c[0].ids, ['go-to-edinburgh-fringe', g.id]);
  // ending the day before it, with no session inside the trip (a day away, on the rest day before the long session)
  const eve = d(L0, -1);
  assert.ok(!any.some(s => s.date === eve), 'the engine rests the day before the long session');
  const fd = fr(eve, ''); delete fd.item.until;
  c = P.combine([gr, fd], data, { today: '2027-05-01' }).clashes.filter(x => x.kind === 'trip');
  assert.strictEqual(c.length, 1); assert.ok(fills(N.trip_train_eve).test(c[0].text), c[0].text); assert.ok(c[0].text.includes(P.longDate(L0)));
  // a trip well away from the training says nothing; nor does a plan with no training
  assert.strictEqual(P.combine([gr, fr('2027-10-01', '2027-10-03')], data, { today: '2027-05-01' }).clashes.filter(x => x.kind === 'trip').length, 0);
  assert.strictEqual(P.combine([fr(d(L0, -2), d(L0, 1))], data, { today: '2027-05-01' }).clashes.length, 0);
});

// ---- Planner Plus day 15: who gets the planner, the free links, and the sample ----
t('DDRPlus.decide: open with no paywall; a member only on the Worker\'s word, or last word when offline', () => {
  const D = require('../static/plus.js').decide, yes = { signed_in: true, plus: { member: true } };
  assert.strictEqual(D({ paywall: false }), 'open');
  assert.strictEqual(D({ paywall: false, api: 'x', known: true, me: { signed_in: false } }), 'open', 'no paywall: nobody is shut out');
  assert.strictEqual(D({ paywall: true, api: 'x', known: true, me: yes }), 'member');
  assert.strictEqual(D({ paywall: true, api: '', known: true, me: yes }), 'guest', 'no accounts: no members');
  assert.strictEqual(D({ paywall: true, api: 'x', known: false, me: yes, last: '1' }), 'guest', 'never signed in on this device');
  assert.strictEqual(D({ paywall: true, api: 'x', known: true, me: { signed_in: true, plus: { member: false } }, last: '1' }), 'guest', 'the Worker beats the device');
  assert.strictEqual(D({ paywall: true, api: 'x', known: true, me: { signed_in: false }, last: '1' }), 'guest', 'signed out');
  assert.strictEqual(D({ paywall: true, api: 'x', known: true, me: { signed_in: true, plus: { member: 'yes' } } }), 'guest', 'only a true member');
  assert.strictEqual(D({ paywall: true, api: 'x', known: true, me: null, last: '1' }), 'member', 'offline: a member keeps their plans');
  assert.strictEqual(D({ paywall: true, api: 'x', known: true, me: null, last: '' }), 'guest');
  assert.strictEqual(D(), 'open');
});
t('Plan it yourself: links only from the activity and planner.yaml, nearby only for a trip away, no dates, no Add', () => {
  const T = data.trip, allowed = new Set(T.links.map(l => l.id));
  let away = 0, ask = 0;
  for (const a of acts) {
    const d = P.diy(a, data, { place: 'Bath', acts: byId });
    assert.deepStrictEqual(d.links, a.links, a.id);
    assert.ok(!d.trip.needs, a.id);
    for (const l of [...d.trip.where, ...d.trip.getting, ...(d.trip.stay ? d.trip.stay.links.concat(d.trip.stay.more) : []), ...(d.trip.eat ? d.trip.eat.links : []), ...(d.trip.near ? d.trip.near.links : [])]) {
      assert.ok(allowed.has(l.id), a.id + ' ' + l.id);
      assert.ok(!/\{(q|in|out|q_\w+)\}/.test(l.url), a.id + ': a raw placeholder in ' + l.url);
      assert.ok(!/checkin=\d|checkout=\d/.test(l.url), a.id + ': no dates in a free hotel search');
      assert.ok(!l.aff || (l.aff === 'viator' || l.aff === 'getyourguide'), a.id + ': only the tour ids');
    }
    if (d.trip.away) away++; else assert.strictEqual(d.nearby.length, 0, a.id + ': nearby only for a trip away');
    for (const e of [...d.nearby, ...d.goes]) {
      assert.ok(byId[e.id] && e.id !== a.id && e.url === '/list/' + e.id + '/', a.id + ' → ' + e.id);
      assert.deepStrictEqual(Object.keys(e).sort(), ['area', 'id', 'title', 'url'], 'links only: nothing to add or date');
    }
    assert.strictEqual(new Set([...d.nearby, ...d.goes].map(e => e.id)).size, d.nearby.length + d.goes.length, a.id + ': no activity twice');
    if (P.diy(a, data, { place: '', acts: byId }).trip.needs) ask++;
  }
  assert.ok(away > 0 && ask > 0);
  const sourced = acts.find(a => a.where); if (sourced) assert.ok(!P.diy(sourced, data, { place: '', acts: byId }).trip.needs, 'a sourced place needs no typing');
});
t('the sample plan builds a full plan with the trip sections, and its words are all in planner.yaml', () => {
  const sp = data.sample, a = byId[sp.activity];
  assert.ok(a, 'sample activity exists');
  const plan = P.build(a, data, { date: sp.date, until: sp.until, today: sp.made });
  assert.strictEqual(plan.status, 'ok'); assert.ok(plan.steps.length >= 5);
  assert.ok(plan.steps.every(s => s.date >= sp.made), 'nothing gone by on the sample');
  checkSourced(a, plan);
  const r = P.trip(a, data, { place: sp.place, date: plan.date, until: plan.until });
  assert.ok(r.away && r.stay && r.stay.open && r.eat && r.near, 'the sample shows getting there, staying, eating and nearby');
  for (const k of ['what', 'adds', 'adds_link', 'free_line', 'price', 'join', 'sample', 'sample_intro']) assert.ok(data.plus[k], k);
  assert.ok(!/today screen|gift/i.test(data.plus.what), 'Plus words claim only what works now (the calendar address since day 17)');
  assert.ok(/£2 a month or £20 a year/.test(data.plus.price));
  // §6x row 2 (17 Dec 2026): the planner is free in the browser; Plus words name only what needs an account and works now
  assert.ok(!/remind|e-?mail|every week/i.test(data.plus.what + data.plus.adds), 'no reminders promised before they are built (§6x rows 8–9)');
  assert.ok(/free/i.test(data.plus.what) && /every device/.test(data.plus.adds) && /calendar/.test(data.plus.adds), 'what is free and what Plus adds');
});
t('a long plan: the next four training weeks in full, the rest one line each, gone weeks neither (day 21)', () => {
  const a = acts.find(x => x.event && data.training[x.event.id] && x.id === 'run-great-north-run') || acts.find(x => x.event && data.training[x.event.id]);
  const plan = P.build(a, data, { date: plus(TODAY, 200), today: TODAY });
  assert.strictEqual(plan.status, 'ok');
  const weeks = [...new Set(plan.steps.filter(s => s.week).map(s => s.week))];
  assert.ok(weeks.length > 4, 'a plan long enough to fold');
  let w = P.openWeeks(plan, TODAY, 4);
  assert.deepStrictEqual([...w.open], weeks.slice(0, 4)); assert.deepStrictEqual([...w.later], weeks.slice(4));
  // halfway through: weeks wholly gone are neither open nor later; the four from the current one are open
  const mid = plan.steps.filter(s => s.week === weeks[2])[1].date;
  w = P.openWeeks(plan, mid, 4);
  assert.ok(!w.open.has(weeks[0]) && !w.later.has(weeks[0]) && w.open.has(weeks[2]));
  assert.strictEqual(w.open.size, 4); assert.strictEqual(w.open.size + w.later.size, weeks.length - 2);
  assert.strictEqual(P.openWeeks({ steps: [] }, TODAY, 4).open.size, 0);
});
t('reviewers\' picks ride in the kit step only, with the reviewer\'s words and never in the calendar (row 17)', () => {
  const withPicks = acts.filter(a => a.picks);
  assert.ok(withPicks.length >= 3, 'some activities carry picks');
  const yaml = require('fs').readFileSync(path.join(__dirname, '..', 'content', 'challenges.yaml'), 'utf8');
  for (const a of withPicks) {
    assert.ok(a.kit.length, `${a.id}: picks only travel with a kit list`);
    const tiers = a.picks.options.map(o => o.tier);
    assert.deepStrictEqual(tiers, tiers.slice().sort((x, y) => ['top', 'good', 'value'].indexOf(x) - ['top', 'good', 'value'].indexOf(y)), `${a.id}: options in tier order`);
    a.picks.options.forEach(o => { assert.ok(/^https:\/\//.test(o.review) && /^https:\/\/www\.amazon\.co\.uk\//.test(o.buy), `${a.id}: links`); assert.ok(!/[£$€]\s?\d/.test(o.label + o.name), `${a.id}: no prices`); });
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(a.picks.checked));
    const s = P.suggest(a, data, { today: TODAY });
    const plan = P.build(a, data, Object.assign({ today: TODAY }, s.date ? { date: s.date } : { month: s.month }));
    if (plan.status !== 'ok') continue;
    const kit = plan.steps.filter(st => st.strand === 'kit');
    assert.strictEqual(kit.length, 1, `${a.id}: one kit step`);
    assert.deepStrictEqual(kit[0].picks, a.picks, `${a.id}: the kit step carries the picks`);
    assert.ok(plan.steps.filter(st => st.picks).length === 1, `${a.id}: nowhere else`);
    const calText = P.ics([{ id: a.id, cid: a.id, title: a.title, label: plan.label, steps: plan.steps }], data, { today: TODAY, stamp: '20261102T000000Z' }).text;
    assert.ok(calText.includes('BEGIN:VEVENT'), `${a.id}: a calendar was made`);
    a.picks.options.forEach(o => assert.ok(!calText.includes(o.buy) && !calText.includes(o.review), `${a.id}: picks never go in the calendar file`));
  }
  // an activity whose picks come from content/picks.yaml gets them in full
  assert.ok(/\n  picks: binoculars\n/.test(yaml) && byId['go-on-a-guided-bird-walk'].picks.item === 'Binoculars');
  // the HTML: escaped, every word from planner.yaml or the reviewer, the Amazon link tagged and marked sponsored
  const esc = x => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pk = { item: 'Walking <boots>', checked: '2026-11-17', options: [{ tier: 'value', name: 'X & Y', label: 'Best "value"', reviewer: 'R', review: 'https://r.example/a', buy: 'https://www.amazon.co.uk/s?k=x' }] };
  const h = P.picksHtml(pk, data.picks, { esc, aff: u => u + '&tag=t' });
  assert.ok(h.includes('walking &lt;boots&gt;') && h.includes('X &amp; Y') && h.includes('&quot;value&quot;') && !h.includes('<boots>'));
  assert.ok(h.includes('href="https://www.amazon.co.uk/s?k=x&amp;tag=t"') && /rel="sponsored nofollow noopener"/.test(h));
  assert.ok(h.includes(esc(data.picks.value)) && h.includes('17 November 2026'));
  assert.strictEqual(P.picksHtml(null, data.picks, { esc }), '');
  assert.strictEqual(P.picksHtml({ item: 'x', options: [] }, data.picks, { esc }), '');
});
t('a booking window in dates.yaml dates its start step, fixed, with the source and a closed-window note', () => {
  const real = byId['run-great-north-run'];
  assert.ok(real.dates.book && real.dates.book.step === 1 && real.dates.book.for === real.dates.next, 'the GNR ballot window is in dates.yaml');
  const mk = book => Object.assign({}, real, { dates: Object.assign({}, real.dates, { next: '2027-09-12', book: Object.assign({ step: 1, for: '2027-09-12', note: 'N.', source: { label: 'S', url: 'https://s.example/' } }, book) }) });
  const steps = p => Object.fromEntries(p.steps.filter(s => !s.week).map(s => [s.id, s]));
  // opens in a month: the step goes on its first day, the steps before it and the dates check a week earlier
  let a = mk({ from: '2027-01-01', by: '' }), p = P.build(a, data, { date: '2027-09-12', today: TODAY }), s = steps(p);
  assert.strictEqual(s['start-1'].date, '2027-01-01'); assert.strictEqual(s['start-1'].flexible, false);
  assert.strictEqual(s['start-1'].why, data.steps.book_window.why);
  assert.ok(s['start-1'].detail.endsWith('N.') && s['start-1'].links.some(l => l.url === 'https://s.example/'));
  assert.strictEqual(s['start-0'].date, '2026-12-25'); assert.strictEqual(s.dates.date, '2026-12-25');
  assert.ok(!p.notes.some(n => n.includes('window')));
  // open already: today
  p = P.build(mk({ from: '2026-10-01', by: '' }), data, { date: '2027-09-12', today: TODAY }); s = steps(p);
  assert.strictEqual(s['start-1'].date, TODAY); assert.strictEqual(s['start-0'].date, TODAY);
  // only a last day, which the run-up would miss: a week from today, or the last day if sooner
  p = P.build(mk({ from: '', by: '2026-12-11' }), data, { date: '2027-09-12', today: TODAY }); s = steps(p);
  assert.strictEqual(s['start-1'].date, '2026-11-09');
  p = P.build(mk({ from: '', by: '2026-11-05' }), data, { date: '2027-09-12', today: TODAY }); s = steps(p);
  assert.strictEqual(s['start-1'].date, '2026-11-05');
  // a last day the run-up already meets: the run-up's date stands
  const free = P.build(Object.assign({}, real, { dates: Object.assign({}, real.dates, { book: null }) }), data, { date: '2027-09-12', today: TODAY });
  p = P.build(mk({ from: '', by: '2027-08-30' }), data, { date: '2027-09-12', today: TODAY });
  assert.strictEqual(steps(p)['start-1'].date, steps(free)['start-1'].date);
  // closed before today: on today, with the note
  p = P.build(mk({ from: '', by: '2026-10-20' }), data, { date: '2027-09-12', today: TODAY }); s = steps(p);
  assert.strictEqual(s['start-1'].date, TODAY);
  assert.ok(p.notes.includes(data.notes.book_closed.replace('{step}', real.start[1]).replace('{by}', '20 October 2026')));
  // another year's date, or a month plan: the window does not apply
  p = P.build(mk({ from: '2027-01-01', by: '' }), data, { date: '2028-09-10', today: TODAY });
  assert.notStrictEqual(steps(p)['start-1'].date, '2027-01-01'); assert.notStrictEqual(steps(p)['start-1'].why, data.steps.book_window.why);
  p = P.build(mk({ from: '2027-01-01', by: '' }), data, { month: '2027-09', today: TODAY });
  assert.notStrictEqual(steps(p)['start-1'].why, data.steps.book_window.why);
  // every word still sourced, and the steps in date order
  p = P.build(mk({ from: '2027-01-01', by: '' }), data, { date: '2027-09-12', today: TODAY });
  const ds = p.steps.map(x => x.date); assert.deepStrictEqual(ds, ds.slice().sort());
});
t('fit: a taken month moves to the next free one of its own months; a fixed date never moves', () => {
  const a = byId['take-up-beekeeping'], s = P.suggest(a, { today: TODAY }), m = s.month || s.date.slice(0, 7);
  const f0 = P.fit(a, new Set(), { today: TODAY }); assert.ok(f0.free); assert.strictEqual(f0.month || f0.date.slice(0, 7), m);
  const f1 = P.fit(a, new Set([m]), { today: TODAY }); assert.ok(f1.free && f1.month > m, 'moved on');
  assert.ok((a.when || []).includes(+f1.month.slice(5)), 'still one of its own months');
  const fx = acts.find(x => x.dates && x.dates.next && x.dates.next > plus(TODAY, x.lead_weeks * 7 + 1));
  if (fx) { const f = P.fit(fx, new Set([fx.dates.next.slice(0, 7)]), { today: TODAY }); assert.strictEqual(f.date, fx.dates.next); assert.strictEqual(f.free, false); }
  const any = acts.find(x => !(x.when || []).length && !x.dates);
  if (any) { const d = P.suggest(any, { today: TODAY }).date.slice(0, 7), f = P.fit(any, new Set([d]), { today: TODAY }); assert.ok(f.month > d && f.free); }
});
t('ideas: goes-well-with picks, never already on the list, never the other country, at most two per category', () => {
  const items = [{ cid: 'take-up-beekeeping', status: 'want' }];
  const out = P.ideas(acts, items, { today: TODAY, n: 6 });
  assert.ok(out.length > 0 && out.length <= 6);
  out.forEach(x => { assert.strictEqual(x.kind, 'goes'); assert.notStrictEqual(x.id, 'take-up-beekeeping'); assert.ok(byId[x.id]); assert.ok(x.with === 'take-up-beekeeping'); assert.ok(x.when.date || x.when.month); });
  const cats = {}; out.forEach(x => { cats[x.category] = (cats[x.category] || 0) + 1; assert.ok(cats[x.category] <= 2); });
  // effort: a gentle list never gets a demanding suggestion
  const g = acts.find(a => a.effort === 'gentle' && (a.goes || []).slice(0, 3).some(x => byId[x] && byId[x].effort === 'demanding'));
  assert.ok(g, 'a gentle activity that goes well with a demanding one');
  P.ideas(acts, [{ cid: g.id, status: 'want' }], { today: TODAY, n: 20 }).forEach(x => assert.notStrictEqual(byId[x.id].effort, 'demanding', x.id));
  // time: a weeks-long project never leads to a year-long one
  P.ideas(acts, [{ cid: 'try-rowing-indoor', status: 'want' }], { today: TODAY, n: 20 }).forEach(x => assert.notStrictEqual(byId[x.id].time, 'year', x.id));
  assert.ok(byId['take-up-beekeeping'].goes.slice(0, 3).some(g => out.some(x => x.id === g)), 'a closely related one comes first');
  const us = P.ideas(acts, items, { today: TODAY, country: 'US', n: 20 }); us.forEach(x => assert.ok(!byId[x.id].country || byId[x.id].country === 'US'));
  // a busy month is avoided when another of the activity's months is free
  const busy = new Set(out.filter(x => x.when.month).map(x => x.when.month));
  P.ideas(acts, items, { today: TODAY, busy, n: 6 }).forEach(x => { if (x.free && x.when.month) assert.ok(!busy.has(x.when.month)); });
});
t('ideas: an empty list gets things in season in the next six months', () => {
  const out = P.ideas(acts, [], { today: TODAY, country: 'GB', n: 6 });
  assert.strictEqual(out.length, 6);
  out.forEach(x => { assert.strictEqual(x.kind, 'season'); assert.notStrictEqual(byId[x.id].effort, 'demanding'); assert.notStrictEqual(x.why, 'any'); const m = (x.when.month || x.when.date).slice(0, 7); assert.ok(m >= TODAY.slice(0, 7) && m < '2027-05'); });
});
t('upcoming: today, the week ahead, steps gone by and the next day, for the app\'s Today card', () => {
  const a = byId['walk-yorkshire-three-peaks'], b = P.build(a, data, { date: '2027-06-19', today: TODAY });
  const work = b.steps.filter(s => s.strand !== 'day'), d0 = work[2].date;
  const c = P.combine([entry(a.id, { date: '2027-06-19' })], data, { today: TODAY });
  const u = P.upcoming(c, { today: d0 });
  assert.ok(u.now.length >= 1 && u.now.every(s => s.date === d0 && s.strand !== 'day' && !s.done));
  const end = plus(d0, 6);
  assert.deepStrictEqual(u.soon.map(s => s.id), c.steps.filter(s => s.strand !== 'day' && s.date > d0 && s.date <= end).map(s => s.id));
  assert.strictEqual(u.late, c.steps.filter(s => s.strand !== 'day' && s.date < d0).length);
  assert.ok(u.next && u.next.strand === 'day' && u.next.date === '2027-06-19');
  // a step ticked off is no longer due; a plan marked done drops out; a day gone by is not "next"
  const tk = { [u.now[0].id]: { done: true, at: d0 + 'T09:00:00Z' } };
  const c2 = P.combine([entry(a.id, { date: '2027-06-19', ticks: tk })], data, { today: TODAY });
  assert.ok(!P.upcoming(c2, { today: d0 }).now.some(s => s.id === u.now[0].id));
  const c3 = P.combine([entry(a.id, { date: '2027-06-19', status: 'done' })], data, { today: TODAY });
  const u3 = P.upcoming(c3, { today: d0 }); assert.strictEqual(u3.now.length + u3.soon.length + u3.late, 0); assert.strictEqual(u3.next, null);
  assert.strictEqual(P.upcoming(c, { today: '2027-06-20' }).next, null);
  // a month plan in this month is still next; a bare date (no plan saved) has no steps but is the next day
  const m = P.combine([entry(a.id, { month: '2027-06', plan_made: undefined })], data, { today: TODAY });
  const um = P.upcoming(m, { today: '2027-06-25' }); assert.ok(um.next && um.next.bare && um.next.by_month); assert.strictEqual(um.now.length + um.soon.length, 0);
  assert.deepStrictEqual(P.upcoming({}, { today: TODAY }), { now: [], soon: [], late: 0, next: null });
});
t('thisWeek (§6x row 3): each plan\'s next thing, due this week, waiting, next, the day, or asked about after', () => {
  const a = byId['walk-yorkshire-three-peaks'];
  const c = P.combine([entry(a.id, { date: '2027-06-19' })], data, { today: TODAY });
  const work = c.steps.filter(s => s.strand !== 'day');
  // on the day of the first step: it is due, and the others in the week are counted
  const d0 = work[0].date, w0 = P.thisWeek(c, { today: d0 });
  assert.strictEqual(w0.length, 1); assert.strictEqual(w0[0].kind, 'due'); assert.strictEqual(w0[0].step, work[0]);
  assert.strictEqual(w0[0].more, work.filter(s => s !== work[0] && s.date <= plus(d0, 6)).length);
  // a week later with nothing ticked: the first step is waiting, never reworded
  const w1 = P.thisWeek(c, { today: plus(d0, 7) }); assert.strictEqual(w1[0].kind, 'waiting'); assert.strictEqual(w1[0].step.text, work[0].text);
  // tick every step dated before the second's day: the next one comes up as due or next
  const tk = {}; work.forEach(s => { if (s.date < work[work.length - 1].date) tk[s.id] = { done: true, at: '2027-01-01T00:00:00Z' }; });
  const c2 = P.combine([entry(a.id, { date: '2027-06-19', ticks: tk })], data, { today: TODAY });
  const lastStep = c2.steps.filter(s => s.strand !== 'day' && !s.done)[0];
  const w2 = P.thisWeek(c2, { today: TODAY });
  assert.strictEqual(w2[0].kind, lastStep.date <= plus(TODAY, 6) ? 'due' : 'next'); assert.strictEqual(w2[0].step.id, lastStep.id);
  // every step ticked: 'ready' until the week of the day, then 'day'
  const all = {}; c.steps.forEach(s => { if (s.strand !== 'day') all[s.id] = { done: true, at: '2027-01-01T00:00:00Z' }; });
  (c.steps.find(s => s.items) || { items: [] }).items.forEach(x => { all[x.key] = { done: true, at: '2027-01-01T00:00:00Z' }; });
  const c3 = P.combine([entry(a.id, { date: '2027-06-19', ticks: all })], data, { today: TODAY });
  assert.strictEqual(P.thisWeek(c3, { today: TODAY })[0].kind, 'ready');
  assert.strictEqual(P.thisWeek(c3, { today: '2027-06-15' })[0].kind, 'day');
  assert.strictEqual(P.thisWeek(c3, { today: '2027-06-19' })[0].kind, 'day');
  // after the day: asked about for 30 days, then left alone; marked done: never shown
  assert.strictEqual(P.thisWeek(c, { today: '2027-06-20' })[0].kind, 'ask');
  assert.strictEqual(P.thisWeek(c, { today: '2027-07-19' })[0].kind, 'ask');
  assert.strictEqual(P.thisWeek(c, { today: '2027-07-20' }).length, 0);
  const cd = P.combine([entry(a.id, { date: '2027-06-19', status: 'done' })], data, { today: TODAY });
  assert.strictEqual(P.thisWeek(cd, { today: d0 }).length, 0); assert.strictEqual(P.thisWeek(cd, { today: '2027-06-20' }).length, 0);
  // a month plan runs to the month's end; a bare date (no saved plan) is the day in its week, asked about after
  const m = P.combine([entry(a.id, { month: '2027-06', plan_made: undefined })], data, { today: TODAY });
  assert.strictEqual(P.thisWeek(m, { today: '2027-06-25' })[0].kind, 'day'); assert.strictEqual(P.thisWeek(m, { today: '2027-06-25' })[0].date, '2027-06-01', 'the month keeps its own first day');
  assert.strictEqual(P.thisWeek(m, { today: '2027-07-01' })[0].kind, 'ask');
  assert.strictEqual(P.thisWeek(m, { today: TODAY })[0].kind, 'later', 'no steps saved, so nothing to call ticked');
  // order: this week first, then the asks, then later things
  const two = P.combine([entry(a.id, { date: '2027-06-19' }), entry('x-old', { date: '2027-01-10', plan_made: undefined })], data, { today: TODAY });
  const o = P.thisWeek(two, { today: '2027-01-12' }), band = k => (k === 'ask' ? 1 : k === 'next' || k === 'ready' || k === 'later' ? 2 : 0);
  assert.strictEqual(o.length, 2); assert.ok(o.some(r => r.pid === 'x-old' && r.kind === 'ask'));
  o.forEach((r, i) => { if (i) assert.ok(band(o[i - 1].kind) <= band(r.kind), 'sorted by band'); });
  assert.deepStrictEqual(P.thisWeek({}, { today: TODAY }), []);
});
t('doneList (§6x row 3): done this year by the day marked done; older done items only by their planned day', () => {
  const items = [
    { id: 'a', status: 'done', done_on: '2027-03-02' }, { id: 'b', status: 'done', done_on: '2026-12-30' },
    { id: 'c', status: 'planned', date: '2027-02-01' }, { id: 'd', status: 'done', date: '2027-01-10' },
    { id: 'e', status: 'done' }, { id: 'f', status: 'done', month: '2027-04' }, { id: 'g', status: 'done', done_on: '2027-05-05', deleted: true },
    { id: 'h', status: 'done', date: '2027-01-01', until: '2027-01-03', done_on: '2027-01-02' },
  ];
  const d = P.doneList(items, { year: 2027 });
  assert.deepStrictEqual(d.map(x => x.id), ['f', 'a', 'd', 'h']);
  assert.strictEqual(d.find(x => x.id === 'f').on, '2027-04'); assert.ok(d.find(x => x.id === 'f').planned && d.find(x => x.id === 'd').planned);
  assert.ok(!d.find(x => x.id === 'a').planned); assert.strictEqual(d.find(x => x.id === 'h').on, '2027-01-02');
  assert.deepStrictEqual(P.doneList(items, { year: 2026 }).map(x => x.id), ['b']);
  assert.deepStrictEqual(P.doneList(null, { year: 2027 }), []);
});
t('doneList across New Year: a plan ticked in January for a day in the old year counts in its own year, on its planned day', () => {
  const items = [
    { id: 'eve', status: 'done', date: '2026-12-31', done_on: '2027-01-01' },       // New Year's Eve, ticked the morning after
    { id: 'dec', status: 'done', month: '2026-12', done_on: '2027-01-04' },         // a December month plan, ticked in January
    { id: 'stay', status: 'done', date: '2026-12-30', until: '2027-01-02', done_on: '2027-01-03' },   // ends in the new year: new year
    { id: 'new', status: 'done', date: '2027-01-01', done_on: '2027-01-01' },
    { id: 'early', status: 'done', date: '2027-02-01', done_on: '2026-12-31' },    // ticked before its day: the day ticked, as before
    { id: 'own', status: 'done', done_on: '2027-01-01' },                           // no planned day: the day ticked
  ];
  const old = P.doneList(items, { year: 2026 }), now = P.doneList(items, { year: 2027 });
  const o = id => old.find(x => x.id === id);
  assert.deepStrictEqual(old.map(x => x.id).sort(), ['dec', 'early', 'eve']);
  assert.strictEqual(o('eve').on, '2026-12-31'); assert.ok(o('eve').planned);
  assert.strictEqual(o('dec').on, '2026-12'); assert.ok(o('dec').planned);
  assert.ok(!o('early').planned); assert.strictEqual(o('early').on, '2026-12-31');
  assert.deepStrictEqual(now.map(x => x.id).sort(), ['new', 'own', 'stay']);
  const byId = { };
  assert.strictEqual(P.review(items.map(x => Object.assign({ title: x.id }, x)), byId, { year: 2026 }).n, 3);
});
t('kit_early puts the kit with the first steps; no "outside its months" note on the organiser\'s own date', () => {
  const base = acts.find(a => a.kit && a.kit.length && a.kind === 'event' && !a.event && !a.kit_early);
  const a = JSON.parse(JSON.stringify(base));
  a.kit_early = false;
  const late = P.build(a, data, { date: '2027-03-01', today: TODAY }).steps.find(s => s.id === 'kit');
  a.kit_early = true;
  const early = P.build(a, data, { date: '2027-03-01', today: TODAY }), k = early.steps.find(s => s.id === 'kit');
  assert.ok(k.date < late.date, 'kit_early moves the kit earlier');
  assert.strictEqual(k.date, early.steps.find(s => s.id === 'start-0').date);
  assert.strictEqual(k.why, data.steps.kit_early.why);
  checkSourced(a, early);
  // a published date outside the months we read from the season: no note on that date, the note on any other
  a.season = ''; a.dates = { months: [1], note: '', next: '2027-02-01', source: { label: 'x', url: 'https://example.org/' }, book: null };
  const outside = p => p.notes.some(x => x.startsWith('8 February 2027 is outside') || x.startsWith('1 February 2027 is outside'));
  // with no season words, the note ends cleanly (no stray comma: fixed 29 Nov 2026)
  assert.ok(P.build(a, data, { date: '2027-02-08', today: TODAY }).notes.includes('8 February 2027 is outside the best months for this (January).'));
  assert.ok(!outside(P.build(a, data, { date: '2027-02-01', today: TODAY })));
  assert.ok(outside(P.build(a, data, { date: '2027-02-08', today: TODAY })));
  const real = byId['enter-marmalade-awards'];
  assert.ok(real.kit_early && real.kit.length);
});
t('kit_early activities (29 Nov 2026 sweep): the kit comes before the training or the first start step, on any date', () => {
  const early = acts.filter(a => a.kit_early);
  assert.ok(early.length > 10);
  ['run-a-10k', 'toastmasters-first-speech', 'ride-london-to-brighton', 'do-the-national-three-peaks'].forEach(id => assert.ok(byId[id].kit_early, id));
  for (const a of early) {
    for (const date of ['2027-03-06', '2027-06-12', '2027-10-09']) {
      const p = P.build(a, data, { date, today: TODAY });
      // with engine training, the kit comes before the training starts; without, no later than the first start step
      const k = p.steps.find(s => s.id === 'kit'), tr = p.steps.find(s => s.strand === 'train');
      const s0 = tr || p.steps.find(s => /^start-/.test(s.id));
      assert.ok(k, a.id + ': kit step');
      if (s0) assert.ok(k.date <= s0.date, `${a.id} ${date}: kit ${k.date} after ${s0.text} ${s0.date}`);
      assert.ok(k.date < p.date, `${a.id} ${date}: kit before the day`);
      checkSourced(a, p);
    }
  }
});

t('Plan this race (2 Dec 2026): a plan saved before §6x row 6 (no race kept) still gets a race\'s dates on its own day only', () => {
  const withRaces = acts.filter(a => (a.races || []).some(r => r.day && r.dates.length));
  assert.ok(withRaces.length, 'some activity should carry a race with a day and entry dates');
  for (const a of withRaces) for (const r of a.races.filter(r => r.day && r.dates.length)) {
    const today = r.dates[0].date && r.dates[0].date < TODAY ? r.dates[0].date : TODAY;
    const p = P.build(a, data, { date: r.day, level: 'active', today });
    if (p.status !== 'ok') continue;   // too soon to train for it from this day: no plan at all, which is right
    const got = p.steps.filter(s => s.id.startsWith('entry-'));
    const same = a.races.filter(x => x.day === r.day);
    const want = same.length > 1 ? [] : same.flatMap(x => x.dates.filter(d => d.date ? d.date >= today && d.date <= x.day : (d.month + '-31') >= today && d.month + '-01' <= x.day));
    assert.strictEqual(got.length, want.length, `${a.id} ${r.id}: entry steps (only when one race alone has that day)`);
    got.forEach(s => { assert.ok(!s.flexible && s.strand === 'book' && /^[a-z0-9-]{1,40}$/.test(s.id), `${a.id}: entry step shape ${s.id}`); });
    assert.ok(!p.race, 'no race kept, none named');
    checkSourced(a, p);
    const other = P.build(a, data, { date: plus(r.day, 1), level: 'active', today });
    assert.ok(!other.steps.some(s => s.id.startsWith('entry-')), `${a.id}: entry steps on a day that is not the race day`);
  }
});

// §6x row 6 (18 Dec 2026): deadlines from every race hub into plans
const RACEDAY = '2026-12-18';
const raceHubs = acts.filter(a => (a.races || []).length);
t('races: every race a plan can be for has an id, a name, the organiser\'s https page, and only sourced, checked dates still to come', () => {
  assert.ok(raceHubs.length >= 3, 'marathons and ultras offer races to plan for');
  for (const a of raceHubs) {
    const ids = new Set();
    for (const r of a.races) {
      assert.ok(/^[a-z0-9-]{1,80}$/.test(r.id) && !ids.has(r.id), `${a.id}: race id ${r.id}`); ids.add(r.id);
      assert.ok(r.name && /^https:\/\//.test(r.url) && r.word, `${a.id} ${r.id}: name, organiser page, word`);
      assert.ok(r.day === '' || /^\d{4}-\d{2}-\d{2}$/.test(r.day), `${a.id} ${r.id}: day`);
      for (const d of r.dates) {
        assert.ok(!!d.date !== !!d.month, `${a.id} ${r.id}: a date or a month, never both`);
        assert.ok(d.what && /^https:\/\//.test(d.url) && /^\d{4}-\d{2}-\d{2}$/.test(d.checked), `${a.id} ${r.id}: what, url and checked`);
        assert.ok(!/[£$€]\s?\d/.test(d.what), `${a.id} ${r.id}: no prices`);
        if (r.day && d.date) assert.ok(d.date <= r.day, `${a.id} ${r.id}: an entry date after the race day`);
      }
    }
  }
});
t('§6x row 18: rides, swims and sprint triathlons offer plans; a plan for one event leaves out the "pick an event" start steps, a plan without one keeps them', () => {
  for (const id of ['ride-a-sportive', 'open-water-swim', 'first-triathlon', 'run-a-marathon']) {
    const a = acts.find(x => x.id === id);
    assert.ok(a && (a.races || []).length && (a.start_pick || []).length, `${id}: races to plan for and start_pick`);
    const r = a.races[0], day = '2027-10-16';   // a day far enough off for any engine plan; the race need not be on it
    const withRace = P.build(a, data, { date: day, level: 'active', today: RACEDAY, race: r.id });
    const plain = P.build(a, data, { date: day, level: 'active', today: RACEDAY });
    assert.ok(withRace.status === "ok" && plain.status === "ok", `${id}: plans build for ${r.id} on ${day}`);
    for (const i of a.start_pick) {
      assert.ok(!withRace.steps.some(s => s.id === 'start-' + i), `${id}: start-${i} left out for ${r.id}`);
      if (!(a.event && i > 0)) assert.ok(plain.steps.some(s => s.id === 'start-' + i), `${id}: start-${i} kept with no event chosen`);
    }
    const bad = P.build(a, data, { date: day, level: 'active', today: RACEDAY, race: 'no-such-race' });
    if (bad.status === 'ok') assert.deepStrictEqual(bad.steps.map(s => s.id).filter(x => x.startsWith('start-')), plain.steps.map(s => s.id).filter(x => x.startsWith('start-')), `${id}: an unknown race changes nothing`);
  }
});
t('races: a plan that keeps its race gets that race\'s dated steps (with when we checked) on any day, or one "check the entry dates" step; never another race\'s', () => {
  let dated = 0, checks = 0, months = 0;
  for (const a of raceHubs) for (const r of a.races) {
    const day = r.day || '2027-10-16';   // ultras have no day in the data: the reader picks one
    const p = P.build(a, data, { date: day, level: 'active', today: RACEDAY, race: r.id });
    if (p.status !== 'ok') continue;
    assert.deepStrictEqual(p.race && p.race.id, r.id, `${a.id} ${r.id}: the plan names its race`);
    assert.ok(p.notes.some(x => x.includes(r.name)), `${a.id} ${r.id}: a note names the race`);
    const got = p.steps.filter(s => s.id.startsWith('entry-'));
    const want = r.dates.filter(d => d.date ? d.date >= RACEDAY && d.date <= day : (d.month + '-31') >= RACEDAY && d.month + '-01' <= day);
    if (want.length) {
      assert.strictEqual(got.length, want.length, `${a.id} ${r.id}: one step per entry date`);
      got.forEach((s, i) => {
        const d = want.find(x => (x.date || x.month).replace(/-/g, '') === s.id.split('-')[1]);
        assert.ok(d, `${a.id} ${r.id}: step ${s.id} has no entry date`);
        assert.ok(s.links.length === 1 && s.links[0].url === d.url, `${a.id} ${r.id}: the organiser's page for that date`);
        assert.ok(s.detail.includes(P.longDate(d.checked)), `${a.id} ${r.id}: says when we checked it`);
        assert.ok(!s.flexible && s.strand === 'book' && s.date >= RACEDAY && s.date <= day && /^[a-z0-9-]{1,40}$/.test(s.id), `${a.id} ${r.id}: step shape ${s.id} ${s.date}`);
        if (d.date) { assert.strictEqual(s.date, d.date, 'on the organiser\'s own day'); dated++; }
        else { assert.ok(s.date === (d.month + '-01' < RACEDAY ? RACEDAY : d.month + '-01') && s.text.includes('not given the day'), `${a.id} ${r.id}: a month-only date sits on the first and says so`); months++; }
      });
      assert.strictEqual(new Set(got.map(s => s.id)).size, got.length, `${a.id} ${r.id}: step ids unique`);
    } else if (!a.dates) {
      assert.strictEqual(got.length, 1, `${a.id} ${r.id}: one check step`);
      assert.ok(got[0].id === 'entry-check' && got[0].links[0].url === r.url && got[0].text.includes(r.name) && got[0].date === RACEDAY, `${a.id} ${r.id}: check entry dates on the organiser's page, first`);
      checks++;
    } else assert.strictEqual(got.length, 0, `${a.id} ${r.id}: its own dates step already covers it`);
    // never another race's dates
    const others = new Set(a.races.filter(x => x.id !== r.id).flatMap(x => x.dates.map(d => d.url)));
    got.forEach(s => assert.ok(!others.has(s.links[0].url) || r.dates.some(d => d.url === s.links[0].url) || s.links[0].url === r.url, `${a.id} ${r.id}: another race's date`));
    if (r.day && day === r.day) assert.ok(!p.notes.some(x => x.includes('not the day of this plan')), 'no warning on the race day');
    checkSourced(a, p);
  }
  assert.ok(dated > 0 && checks > 0, `some dated steps (${dated}) and some check steps (${checks})`);
  console.log(`    (${dated} dated entry steps, ${months} month-only, ${checks} check steps)`);
});
t('races: a race kept on a plan for another day says the organiser\'s day differs; an unknown race id adds nothing', () => {
  const a = byId['run-a-marathon'], r = a.races.find(x => x.day && x.day > '2027-04-01');
  const p = P.build(a, data, { date: plus(r.day, 7), level: 'active', today: RACEDAY, race: r.id });
  assert.ok(p.notes.some(x => x.includes(r.name) && x.includes('not the day of this plan')), 'differs note');
  const q = P.build(a, data, { date: r.day, level: 'active', today: RACEDAY, race: 'no-such-race' });
  assert.ok(!q.race && !q.steps.some(s => s.id.startsWith('entry-')), 'unknown race: no race\'s dates, nothing invented');
  // a new plan made without a race (from the activity page itself) gets no race's dates, even on a day races share
  for (const x of a.races.filter(x => x.day && x.dates.length)) {
    const p2 = P.build(a, data, { date: x.day, level: 'active', today: '2026-12-19' });
    if (p2.status === 'ok') assert.ok(!p2.steps.some(s => s.id.startsWith('entry-')), `${x.id}: a plan without a race got entry steps`);
  }
  // the note says what the plan actually has
  for (const x of a.races) {
    const p3 = P.build(a, data, { date: x.day || '2027-10-17', level: 'active', today: RACEDAY, race: x.id });
    if (p3.status !== 'ok') continue;
    const has = p3.steps.some(s => /^entry-\d/.test(s.id)), chk = p3.steps.some(s => s.id === 'entry-check');
    assert.ok(p3.notes.includes(P.fillText(has ? data.notes.race_for : chk ? data.notes.race_for_check : data.notes.race_for_own, { race: x.name })), `${x.id}: note matches the steps`);
  }
  // a month plan with its race: dates up to the month's end
  const m = P.build(byId['run-an-ultramarathon'], data, { month: '2027-09', level: 'active', today: RACEDAY, race: byId['run-an-ultramarathon'].races[0].id });
  if (m.status === 'ok') assert.ok(m.race && m.steps.some(s => s.id.startsWith('entry-')), 'a month plan keeps its race too');
});
t('races: combine() passes the kept race to the plan, so My year and the calendar file show the same steps', () => {
  const a = byId['run-a-marathon'], r = a.races.find(x => x.day && x.day > '2027-04-01' && !x.dates.length);
  const item = { status: 'planned', date: r.day, plan_made: RACEDAY, level: 'active', race: r.id };
  const all = P.combine([{ id: a.id, title: a.title, item, activity: a }], data, { today: RACEDAY });
  assert.ok(all.steps.some(s => s.id === 'entry-check' && s.links[0].url === r.url), 'check step in My year');
  const cal = P.calendar([Object.assign({ id: a.id, cid: a.id }, item)], data, { [a.id]: a }, { today: RACEDAY, stamp: '20261218T000000Z', site: 'https://dontdieretired.com', name: 'x' });
  assert.ok(cal.text.includes('check the entry dates'), 'and in the calendar file');
});

// Kit on the planner (Robin, 17 Dec 2026: "kit lists on the planner; planning should be seamless")
const STEPID = /^[a-z0-9-]{1,40}$/;
t('kit: every real kit item has a key that list-store keeps, unique within its plan, and links only to published comparisons', () => {
  const types = new Set(require('fs').readdirSync(path.join(__dirname, '..', 'content', 'kit')).map(f => f.replace(/\.yaml$/, '')));
  let typed = 0;
  for (const a of acts.filter(x => x.kit.length)) {
    const plan = P.build(a, data, { date: plus(TODAY, 120), today: TODAY });
    if (plan.status !== 'ok') continue;
    const st = plan.steps.find(s => s.strand === 'kit'); assert.ok(st, a.id + ': a kit step');
    const keys = st.items.map(x => x.key);
    keys.forEach(k => assert.ok(STEPID.test(k) && k.startsWith('kit-') && k !== 'kit', a.id + ': key ' + k));
    assert.ok(!plan.steps.some(s => keys.includes(s.id)), a.id + ': a kit key is never a step id');
    st.items.forEach(x => { if (x.type) { typed++; assert.ok(types.has(x.type.id) && x.type.n >= 2 && x.type.name, a.id + ': kit type ' + JSON.stringify(x.type)); } });
  }
  assert.ok(typed > 50, 'kit items link to the reviewers\' comparisons: ' + typed);
  assert.strictEqual(P.kitKey('Head torch (rechargeable)'), P.kitKey('head torch'));
});
t('kit: "Got it" per item; the kit step is Done once every item is got, and leaves the calendar file', () => {
  const a = acts.find(x => x.kit.length >= 2 && !x.event);
  const plan = P.build(a, data, { date: plus(TODAY, 90), today: TODAY });
  const st = plan.steps.find(s => s.strand === 'kit');
  const one = { ticks: { [st.items[0].key]: { done: true, at: 'x' } } };
  let m = P.applyMarks(plan, one, data).find(s => s.strand === 'kit');
  assert.ok(m.items[0].got && !m.items[1].got && !m.done, 'one of two got: not done');
  const allGot = { ticks: Object.fromEntries(st.items.map(x => [x.key, { done: true, at: 'x' }])) };
  m = P.applyMarks(plan, allGot, data).find(s => s.strand === 'kit');
  assert.ok(m.done && m.items.every(x => x.got), 'all got: done');
  const ics = P.ics([{ id: a.id, cid: a.id, title: a.title, label: plan.label, steps: P.applyMarks(plan, allGot, data) }], data, { today: TODAY, site: 'https://x' });
  assert.ok(!ics.text.includes(P.kitKey(st.items[0].name)) && !/Get your kit/.test(ics.text), 'a kit step with everything got is not in the calendar file');
});
t('kit list: one row per thing across plans, both plans named, got only when got everywhere; past plans left out', () => {
  const byKey = {};
  acts.filter(x => x.kit.length && !x.event).forEach(x => x.kit.forEach(k => { (byKey[P.kitKey(k.name)] = byKey[P.kitKey(k.name)] || []).push(x); }));
  const key = Object.keys(byKey).find(k => byKey[k].length >= 3);
  const [a, b, c] = byKey[key];
  const ent = (x, date, ticks, status) => ({ id: x.id, title: x.title, activity: x, item: { date, plan_made: TODAY, ticks: ticks || {}, moves: {}, status: status || 'planned' } });
  const all = P.combine([ent(a, plus(TODAY, 60)), ent(b, plus(TODAY, 30)), ent(c, plus(TODAY, -5))], data, { today: TODAY });
  const k1 = P.kitList(all.steps, { today: TODAY }), row = k1.find(r => r.key === key);
  assert.deepStrictEqual(row.need.map(n => n.pid).sort(), [a.id, b.id].sort(), 'the plan already past is left out');
  assert.ok(!row.got && row.by === row.need[0].by && row.need[0].by <= row.need[1].by, 'soonest first');
  assert.strictEqual(new Set(k1.map(r => r.key)).size, k1.length, 'each thing once');
  const all2 = P.combine([ent(a, plus(TODAY, 60), { [key]: { done: true, at: 'x' } }), ent(b, plus(TODAY, 30))], data, { today: TODAY });
  const r2 = P.kitList(all2.steps, { today: TODAY }).find(r => r.key === key);
  assert.ok(!r2.got && r2.need.find(n => n.pid === b.id).by === r2.by, 'got for one plan only: still to get, by the other plan\'s date');
  const all3 = P.combine([ent(a, plus(TODAY, 60), { [key]: { done: true, at: 'x' } }), ent(b, plus(TODAY, 30), { [key]: { done: true, at: 'x' } })], data, { today: TODAY });
  const k3 = P.kitList(all3.steps, { today: TODAY });
  assert.ok(k3.find(r => r.key === key).got && k3[k3.length - 1].got, 'got everywhere: got, and listed after the things still to get');
  assert.deepStrictEqual(P.kitList([], { today: TODAY }), []);
});
t('kit html: escaped, tick boxes only on a saved plan, comparison link only with a type', () => {
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const items = [{ key: 'kit-a', name: '<b>A</b>', why: 'w"', url: 'https://www.amazon.co.uk/s?k=a', aff: 'amazon', type: { id: 'head-torches', name: 'Head torches', n: 10 } }, { key: 'kit-b', name: 'B', why: 'w', url: 'https://example.org/b', aff: null, got: true }];
  const h = P.kitItemsHtml(items, data.notes, { esc, aff: u => u + '&tag=t', pid: 'p1', tick: true });
  assert.ok(!h.includes('<b>A</b>') && h.includes('&lt;b&gt;A&lt;/b&gt;'));
  assert.ok(h.includes('href="/kit/head-torches/"') && h.includes('Compare the head torches 10 reviews recommend'));
  assert.strictEqual((h.match(/data-kit-got=/g) || []).length, 2); assert.ok(/data-kit-got="kit-b"[^>]*checked/.test(h));
  assert.ok(h.includes('rel="sponsored nofollow noopener"') && h.includes('rel="noopener"'));
  assert.ok(!P.kitItemsHtml(items, data.notes, { esc, tick: false }).includes('data-kit-got'), 'no boxes on an unsaved plan');
});
t('kit review fixes: a done plan leaves the list; the old step Done counts for its items; unticking it puts them back; each plan keeps its own reason', () => {
  const a = acts.find(x => x.kit.length >= 2 && !x.event), d = plus(TODAY, 60);
  const plan = P.build(a, data, { date: d, today: TODAY }), st = plan.steps.find(s => s.strand === 'kit');
  const ent = (ticks, status) => ({ id: a.id, title: a.title, activity: a, item: { date: d, plan_made: TODAY, ticks, moves: {}, status: status || 'planned' } });
  assert.strictEqual(P.kitList(P.combine([ent({}, 'done')], data, { today: TODAY }).steps, { today: TODAY }).length, 0, 'a plan marked done has nothing to get');
  const old = P.kitList(P.combine([ent({ kit: { done: true, at: '2026-12-01T00:00:00Z' } })], data, { today: TODAY }).steps, { today: TODAY });
  assert.ok(old.length && old.every(k => k.got), 'kit ticked Done before items could be ticked: everything got');
  const ticks = Object.fromEntries(st.items.map(x => [x.key, { done: true, at: '2026-12-01T00:00:00Z' }]));
  ticks.kit = { done: false, at: '2026-12-02T00:00:00Z' };
  const m = P.applyMarks(plan, { ticks }, data).find(s => s.strand === 'kit');
  assert.ok(!m.done && m.items.every(x => !x.got), 'unticking the step later puts every item back');
  ticks[st.items[0].key] = { done: true, at: '2026-12-03T00:00:00Z' };
  const m2 = P.applyMarks(plan, { ticks }, data).find(s => s.strand === 'kit');
  assert.ok(m2.items[0].got && !m2.items[1].got && !m2.done, 'an item ticked after that stays got');
  // two activities wording one thing differently: each plan's own words travel with it
  const byKey = {};
  acts.filter(x => x.kit.length && !x.event).forEach(x => x.kit.forEach(k => { (byKey[P.kitKey(k.name)] = byKey[P.kitKey(k.name)] || []).push([x, k]); }));
  const key = Object.keys(byKey).find(k => byKey[k].length >= 2 && new Set(byKey[k].map(p => p[1].why)).size > 1);
  const [[x1, k1], [x2, k2]] = byKey[key];
  const e2 = (x, dd) => ({ id: x.id, title: x.title, activity: x, item: { date: dd, plan_made: TODAY, ticks: {}, moves: {}, status: 'planned' } });
  const row = P.kitList(P.combine([e2(x1, plus(TODAY, 40)), e2(x2, plus(TODAY, 80))], data, { today: TODAY }).steps, { today: TODAY }).find(r => r.key === key);
  assert.strictEqual(row.need.find(n => n.pid === x1.id).why, k1.why); assert.strictEqual(row.need.find(n => n.pid === x2.id).why, k2.why);
  assert.strictEqual(row.why, row.need[0].why, 'the row leads with the soonest plan\'s own words');
  const esc = q => String(q).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const h = P.kitItemsHtml([{ key: 'kit-a', name: 'A', url: 'https://x', whys: ['P: <one>', 'Q: two'] }], data.notes, { esc, under: () => '<p>U</p>' });
  assert.ok(h.indexOf('<p>U</p>') > h.indexOf('</a>') && h.includes('P: &lt;one&gt;') && h.includes('Q: two'));
});
// Build my year for me (RUNBOOK §6x rows 4-5): every pick is real, in season, fits its month's settings, and never repeats
t('suggestYear: real picks that fit each month, in season, with the run-up, never repeated', () => {
  const T = '2026-12-18', cats = [...new Set(acts.map(a => a.category))];
  const W = P.YW, rnd = (() => { let x = 7; return () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648; })();
  const pickOf = arr => arr[Math.floor(rnd() * arr.length)];
  const first = M => new Date(M + '-01T00:00:00Z'), days = (a, b) => Math.round((b - a) / 864e5), t0 = new Date(T + 'T00:00:00Z');
  const areas = [...new Set(acts.flatMap(a => a.places))];
  for (let k = 0; k < 160; k++) {
    const months = {};
    for (let i = 0; i < 12; i++) if (rnd() < 0.4) months['2027-' + String(i + 1).padStart(2, '0')] = { where: pickOf(W.where), spend: pickOf(W.spend), time: pickOf(W.time), taster: rnd() < 0.2, off: rnd() < 0.1 };
    const ans = { interests: cats.filter(() => rnd() < 0.2), country: pickOf(['GB', 'US', '']), area: rnd() < 0.5 ? pickOf(areas) : '', pace: pickOf(['few', 'most', 'weekly']), goal: pickOf(['', 'challenge', 'trip', 'skill']), months };
    const items = acts.slice(k * 3, k * 3 + 3).map((a, j) => ({ cid: a.id, id: a.id, status: j === 0 ? 'done' : 'want', date: j === 1 ? '2027-05-01' : '', month: '' }));
    const r = P.suggestYear(acts, ans, { today: T, seed: 's' + k, items });
    assert.strictEqual(r.start, '2027-01', 'after the 15th the year starts next month');
    assert.strictEqual(r.months.length, 12);
    assert.deepStrictEqual(JSON.stringify(r), JSON.stringify(P.suggestYear(acts, ans, { today: T, seed: 's' + k, items })), 'same input, same output');
    const A = r.answers, ids = [], n = r.months.filter(m => m.pick).length;
    let move = 0;
    r.months.forEach(m => {
      const s = m.set;
      if (s.off) assert.ok(!m.pick && !m.nearest, 'nothing in a month set to nothing');
      if (m.pick && m.nearest) assert.fail('a pick and a nearest fit together');
      [[m.pick, false], [m.nearest, true]].filter(x => x[0]).forEach(([p, isNear]) => {
        const a = byId[p.id]; assert.ok(a, 'a real activity');
        assert.ok(!items.some(it => it.cid === a.id && (it.status === 'done' || it.date)), 'never something already planned or done');
        ids.push(a.id);
        const ms = (a.dates && a.dates.months) || a.when;
        if (p.when.date) assert.ok(p.when.date.slice(0, 7) === m.month && a.dates.next === p.when.date, 'a date only when it is the published one, in that month');
        else { assert.strictEqual(p.when.month, m.month); assert.ok(!ms.length || ms.includes(+m.month.slice(5)), `${a.id}: in season in ${m.month}`); }
        const lead = days(t0, p.when.date ? new Date(p.when.date + 'T00:00:00Z') : first(m.month));
        if (a.event) assert.ok(lead >= a.event.min_weeks * 7, `${a.id}: never below the engine's minimum training`);
        const isGoal = p.why.includes('goal');
        if (isGoal) {
          assert.strictEqual(r.goal, m.month);
          if (A.goal === 'challenge') assert.ok(a.event || (a.effort === 'demanding' && a.kind === 'event'));
          if (A.goal === 'skill') assert.ok(a.kind === 'skill' && ['months', 'year'].includes(a.time));
          if (A.goal === 'trip') assert.ok((a.places.length || a.where) && ['days', 'weeks'].includes(a.time));
        } else {
          assert.ok(a.kind !== 'habit' && a.time !== 'year' && a.effort !== 'demanding' && !a.event, `${a.id}: month picks are gentle or moderate, not a habit, year-long or engine event`);
          assert.ok(!['money', 'tech', 'earn', 'ai'].includes(a.category) || A.interests.includes(a.category), 'money, tech, work and AI only when asked for');
          // every month pick says why its topic is there: one the reader picked, or one for a change (none when no topics were given)
          if (!p.why.includes('habit')) assert.strictEqual(p.why.includes('interest') + p.why.includes('other'), A.interests.length ? 1 : 0, `${a.id}: interest or other, once`);
          if (p.why.includes('other')) assert.ok(!A.interests.includes(a.category), 'other only for a topic not picked');
          if (!isNear && a.category === 'move') move++;
        }
        if (isNear) return;   // the nearest fit is offered because it does NOT fit every setting
        const C = A.country, pcs = a.pcs, tiedA = a.places.length > 0 || !!a.where, near = !!A.area && a.places.includes(A.area);
        if (s.spend === 'free') assert.strictEqual(a.cost, 'free');
        if (s.spend === 'u20') assert.ok(a.cost === 'free' || a.try, `${a.id}: under £20 only free or with a checked taster price`);
        if (s.spend === 'low') assert.ok(['free', 'low'].includes(a.cost));
        if (s.spend === 'mid') assert.ok(a.cost !== 'high');
        if (s.time === 'afternoon' && !isGoal) assert.strictEqual(a.time, 'afternoon');
        if (s.time === 'weekend' && !isGoal) assert.ok(['afternoon', 'days'].includes(a.time) && !(a.min_days > 3), `${a.id}: fits a weekend`);
        if (s.taster && !isGoal) assert.ok(['afternoon', 'days'].includes(a.time) && !(a.min_days > 1) && ['experience', 'skill'].includes(a.kind), `${a.id}: a taster is one day at most`);
        if (s.where === 'home') assert.ok(near || !tiedA, `${a.id}: close to home`);
        const seaFar = !!a.coast && P.INLAND.includes(A.area);
        if (s.where === 'home') assert.ok(near || !seaFar, `${a.id}: not close to home for an area with no sea coast`);
        if (s.where === 'any' && !isGoal && (s.time === 'afternoon' || s.taster)) assert.ok(!seaFar, `${a.id}: not an afternoon or taster for an area with no sea coast`);
        if (s.where === 'daytrip') assert.ok(near && ['afternoon', 'days'].includes(a.time) && !(a.min_days > 1), `${a.id}: a day trip in the area, done in a day`);
        if (s.where === 'away') assert.ok(tiedA && !near && (!C || pcs.includes(C)), `${a.id}: away in the country`);
        if (s.where === 'abroad') assert.ok(tiedA && (C ? !pcs.includes(C) : pcs.some(c => c !== 'GB' && c !== 'US')), `${a.id}: abroad`);
        if (s.where === 'any' && C && tiedA) assert.ok(pcs.includes(C), `${a.id}: anywhere means in my country`);
        if (s.where === 'abroad' && s.time === 'weekend' && P.NEAR[C]) assert.ok(a.places.some(x => P.NEAR[C].includes(x)), `${a.id}: a weekend abroad is a shorter trip`);
        if (s.where === 'any' && !isGoal && (s.time === 'afternoon' || s.taster)) assert.ok(near || !tiedA, `${a.id}: an afternoon or a taster is close enough to do in that time`);
        if (!isGoal) assert.strictEqual(p.why.includes('asked'), !(s.where === 'any' && s.spend === 'any' && s.time === 'any' && !s.taster), 'says "as you asked" only for a set month');
      });
      if (m.none) assert.ok(!m.pick);
    });
    if (r.habit) { const h = byId[r.habit.id]; ids.push(h.id); assert.ok(A.pace === 'weekly' && h.kind === 'habit' && h.effort !== 'demanding'); }
    assert.strictEqual(new Set(ids).size, ids.length, 'nothing twice in one year');
    if (A.pace === 'few') assert.ok(n <= 4, 'a few big things: four at most');
    if (!(A.interests.length === 1 && A.interests[0] === 'move')) assert.ok(move <= Math.ceil(Math.max(n, 3) / 3), 'sport no more than a third');
    // swap: another that fits the same month, the rest of the year unchanged
    const m = r.months.find(x => x.pick && !x.pick.why.includes('goal'));
    if (m) {
      const r2 = P.swapYear(acts, ans, r, m.month, { today: T, seed: 's' + k, items }), m2 = r2.months.find(x => x.month === m.month);
      r2.months.forEach(x => { if (x.month !== m.month) assert.deepStrictEqual(x, r.months.find(y => y.month === x.month)); });
      if (m2.swapNone) assert.strictEqual(m2.pick.id, m.pick.id); else {
        assert.notStrictEqual(m2.pick.id, m.pick.id); assert.ok(!r.months.some(x => x.pick && x.pick.id === m2.pick.id), 'never one already in the year');
        assert.deepStrictEqual(m2.seen, [m.pick.id, m2.pick.id]);
      }
    }
    const mix = P.yearMix(r, acts);
    assert.strictEqual(mix.free + mix.low + mix.mid + mix.high, mix.n);
    assert.strictEqual(mix.n, n + (r.habit ? 1 : 0));
  }
});
t('suggestYear: under £20 / $25 only from checked taster prices; the answers are cleaned; honest gaps', () => {
  const T = '2026-12-18', base = acts.find(a => a.cost === 'mid' && a.time === 'afternoon' && a.kind === 'experience' && !a.when.length && !a.places.length && !a.where && !a.dates && a.regions.includes('uk') && a.regions.includes('us'));
  const mk = (id, tr) => Object.assign({}, base, { id, title: id, try: tr });
  const fresh = { what: 'one taster session', url: 'https://example.org', label: 'Example', checked: '2026-12-01', from: false };
  const pool = [mk('a-15', Object.assign({ gbp: 15, usd: 30 }, fresh)), mk('a-25', Object.assign({ gbp: 25, usd: 20 }, fresh)), mk('a-old', Object.assign({ gbp: 5, usd: 5 }, fresh, { checked: '2026-01-01' })), mk('a-none', undefined)];
  const offs = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['2027-' + String(i + 1).padStart(2, '0'), { off: true }]));
  const ans = c => ({ country: c, pace: 'most', months: Object.assign({}, offs, { '2027-03': { spend: 'u20' } }) });
  const got = c => { const m = P.suggestYear(pool, ans(c), { today: T }).months.find(x => x.month === '2027-03'); return m.pick ? m.pick.id : null; };
  assert.strictEqual(got('GB'), 'a-15', 'UK: £15 fits, £25 does not');
  assert.strictEqual(got('US'), 'a-25', 'US: $20 fits, $30 does not');
  assert.strictEqual(got(''), null, 'elsewhere: both prices must fit');
  const m = P.suggestYear(pool.filter(a => a.id === 'a-old' || a.id === 'a-none'), ans('GB'), { today: T }).months.find(x => x.month === '2027-03');
  assert.ok(m.none && !m.pick, 'a price read more than six months ago, or none, is never shown under £20');
  assert.ok(m.nearest && m.relaxed === 'spend', 'the nearest fit is offered, saying which setting it loosens');
  // cleaning: junk in, sensible answers out
  const A = P.yearAnswers({ interests: ['move', 'x y', 3, 'move'], country: 'FR', area: '<b>', pace: 'loads', goal: 'fame', start: '2020-01', months: { '2027-01': { where: 'moon', spend: 'free', off: 'yes' }, nope: {}, '2027-02': {} } }, { today: '2026-12-02' });
  assert.deepStrictEqual(A, { interests: ['move'], country: '', area: '', pace: 'most', goal: '', start: '2026-12', months: { '2027-01': { where: 'any', spend: 'free', time: 'any', taster: false, off: false } } });
  // a day trip with no area: nothing fits, and the nearest fit is close to home
  const d = P.suggestYear(acts, { country: 'GB', months: { '2027-04': { where: 'daytrip' } } }, { today: T }).months.find(x => x.month === '2027-04');
  assert.ok(d.none && d.nearest && d.relaxed === 'where');
  // an afternoon or a taster with "anywhere in my country" is something reachable: not tied to a place, or in my area;
  // asked for away or abroad, a far one stays (RUNBOOK §6x log, 25 Dec 2026)
  const far = acts.find(a => a.time === 'afternoon' && a.kind === 'experience' && ['free', 'low'].includes(a.cost) && a.effort !== 'demanding' && !a.event && a.places.includes('CA') && a.pcs.includes('US') && !a.dates);
  const loose = Object.assign({}, far, { id: 'z-anywhere', places: [], where: null, pcs: [], regions: ['us'] });
  const one = (pool, set, area) => { const r = P.suggestYear(pool, { country: 'US', area: area || '', pace: 'most', months: Object.assign({}, offs, { '2027-03': set }) }, { today: T }).months.find(x => x.month === '2027-03'); return r.pick ? r.pick.id : null; };
  const wide = Object.assign({}, far, { when: [] }), loose2 = Object.assign({}, loose, { when: [] });
  for (const set of [{ time: 'afternoon' }, { taster: true }]) {
    assert.strictEqual(one([wide], set), null, JSON.stringify(set) + ': tied to California, so not for someone with no area');
    assert.strictEqual(one([wide], set, 'CA'), far.id, JSON.stringify(set) + ': fine for someone in California');
    assert.strictEqual(one([wide, loose2], set, 'TX'), 'z-anywhere', JSON.stringify(set) + ': something you can do anywhere instead');
  }
  assert.strictEqual(one([wide], { time: 'afternoon', where: 'away' }, 'TX'), null, 'away needs a few days or more, as before');
  assert.strictEqual(one([wide], {}), far.id, 'with no month settings, anywhere in my country as before');
  assert.strictEqual(one([wide], { time: 'weekend' }), far.id, 'a weekend can go further');
  // a day trip, a taster or a weekend is never something that takes more days in a row than that (RUNBOOK §6x log,
  // 26 Dec 2026: the Great Glen Way came up as a Scot's day trip, Queen Mary 2's seven nights as a New Yorker's)
  const glen = byId['walk-the-great-glen-way'], qm2 = byId['cross-the-atlantic-on-queen-mary-2'];
  assert.ok(glen.min_days === 5 && qm2.min_days === 8, 'min_days reaches the planner data');
  const scot = (pool, set) => { const r = P.suggestYear(pool, { country: 'GB', area: 'scotland', pace: 'most', months: Object.assign({}, offs, { '2027-05': set }) }, { today: T }).months.find(x => x.month === '2027-05'); return r.pick ? r.pick.id : null; };
  const g2 = Object.assign({}, glen, { when: [], dates: null });
  assert.strictEqual(scot([g2], { where: 'daytrip' }), null, 'a five-day walk is not a day trip');
  assert.strictEqual(scot([g2], { where: 'home' }), glen.id, 'close to home it still fits');
  assert.strictEqual(scot([g2], { time: 'weekend' }), null, 'nor a weekend at most');
  assert.strictEqual(scot([Object.assign({}, g2, { min_days: 2 })], { where: 'daytrip' }), null, 'two days in a row is not a day trip');
  assert.strictEqual(scot([Object.assign({}, g2, { min_days: 3 })], { time: 'weekend' }), glen.id, 'three days fits a weekend');
  assert.strictEqual(scot([Object.assign({}, g2, { min_days: undefined })], { where: 'daytrip' }), glen.id, 'without min_days it was offered (the old bug)');
  for (const a of acts.filter(x => x.min_days)) assert.ok(['days', 'weeks'].includes(a.time) && a.min_days >= 2, `${a.id}: min_days only on things that take days`);
  // something done only at the places its own page names is tied to them (RUNBOOK §6x log, 26 Dec 2026, evening: grey seal
  // pups at Donna Nook and Horsey were "close to home" and "an afternoon" for someone in Iowa or Texas; the Colosseum was
  // never offered for "abroad", because nothing tied it to Italy)
  const seals = Object.assign({}, byId['see-grey-seal-pups'], { when: [], dates: null });
  assert.deepStrictEqual(seals.pcs, ['GB', 'US'], 'the seal pups are tied to their named places');
  const may = (pool, C, area, set) => { const r = P.suggestYear(pool, { country: C, area, pace: 'most', months: Object.assign({}, offs, { '2027-05': set }) }, { today: T }).months.find(x => x.month === '2027-05'); return r.pick ? r.pick.id : null; };
  for (const st of ['IA', 'TX', '']) for (const set of [{ where: 'home' }, { time: 'afternoon' }, { taster: true }]) assert.strictEqual(may([seals], 'US', st, set), null, `not ${JSON.stringify(set)} for someone in ${st || 'the US'}`);
  assert.strictEqual(may([seals], 'GB', 'east', { where: 'home' }), seals.id, 'close to home in Norfolk');
  assert.strictEqual(may([seals], 'US', 'CA', { time: 'afternoon' }), seals.id, 'an afternoon in California (Año Nuevo)');
  const rome = Object.assign({}, byId['visit-the-colosseum-and-roman-forum'], { when: [], dates: null });
  assert.deepStrictEqual(rome.pcs, ['ITA']);
  assert.strictEqual(may([rome], 'GB', 'london', { where: 'abroad' }), rome.id, 'Rome is abroad for a Londoner');
  assert.strictEqual(may([rome], 'US', 'NY', { where: 'home' }), null, 'and never close to home');
  for (const a of acts.filter(x => x.places.length)) assert.ok(a.pcs.length, `${a.id}: places give a country`);
  // something done only at the sea is not close to home, an afternoon or a taster where the area has no sea coast (RUNBOOK
  // §6x log, 27 Dec 2026: rockpooling, sea fishing and sea glass were "close to home" for someone in Iowa or Birmingham)
  const pools = Object.assign({}, byId['go-rockpooling'], { when: [], dates: null });
  assert.strictEqual(pools.coast, true, 'coast reaches the planner data');
  for (const [C, ar] of [['US', 'IA'], ['US', 'CO'], ['GB', 'west-midlands'], ['GB', 'london']]) for (const set of [{ where: 'home' }, { time: 'afternoon' }, { taster: true }]) assert.strictEqual(may([pools], C, ar, set), null, `rockpooling not ${JSON.stringify(set)} in ${ar}`);
  for (const [C, ar] of [['US', 'CA'], ['US', 'ME'], ['GB', 'south-west'], ['GB', 'scotland'], ['GB', ''], ['US', '']]) assert.strictEqual(may([pools], C, ar, { where: 'home' }), pools.id, `close to home in ${ar || 'an unnamed area'}`);
  assert.strictEqual(may([pools], 'US', 'IA', {}), pools.id, 'anywhere in my country, with no time set, still fits');
  assert.strictEqual(may([Object.assign({}, pools, { coast: undefined })], 'GB', 'west-midlands', { where: 'home' }), pools.id, 'without coast it was offered (the old bug)');
  const shapes = JSON.parse(require('fs').readFileSync(path.join(__dirname, '..', 'content', 'map_shapes.json')));
  const keys = new Set(['uk', 'us', 'ca'].flatMap(k => shapes[k].areas.map(x => x.id)));
  for (const k of P.INLAND) assert.ok(keys.has(k), `${k}: an area on the map`);
  for (const a of acts.filter(x => x.coast)) assert.ok(!a.places.length && !a.where, `${a.id}: coast only on untied activities`);
  // "Abroad" with "A weekend at most" is a shorter trip: elsewhere in Europe from the UK, Canada's provinces or Mexico from
  // the US (RUNBOOK §6x log, 28 Dec 2026: a Londoner's weekends abroad were Mardi Gras and a Door County fish boil)
  const nola = Object.assign({}, byId['see-mardi-gras-in-new-orleans'], { when: [], dates: null });
  const nbg = Object.assign({}, byId['visit-nurembergs-christkindlesmarkt'], { when: [], dates: null });
  const sugar = Object.assign({}, byId['eat-a-sugar-shack-meal-in-quebec'], { when: [], dates: null });
  const iqa = Object.assign({}, byId['hike-the-tundra-near-iqaluit'], { when: [], dates: null });
  const wk = { where: 'abroad', time: 'weekend' };
  assert.strictEqual(may([nola], 'GB', 'london', wk), null, 'New Orleans is not a weekend abroad from London');
  assert.strictEqual(may([nola], 'GB', 'london', { where: 'abroad' }), nola.id, 'but it is abroad');
  assert.strictEqual(may([nbg], 'GB', 'london', wk), nbg.id, 'Nuremberg is');
  assert.strictEqual(may([nbg], 'US', 'NY', wk), null, 'not from New York');
  assert.strictEqual(may([sugar], 'US', 'NY', wk), sugar.id, 'a Quebec sugar shack is, from New York');
  assert.strictEqual(may([iqa], 'US', 'NY', wk), null, 'Nunavut is not');
  assert.strictEqual(may([iqa], '', '', wk), iqa.id, 'with no country given nothing changes');
  const world = new Set(shapes.world.areas.map(x => x.id).concat(shapes.ca.areas.map(x => x.id)));
  for (const k of [].concat(P.NEAR.GB, P.NEAR.US)) assert.ok(world.has(k) || ['IMN', 'MLT', 'LUX'].includes(k), `${k}: a place key on the map`);
  // something saved for later comes first when it fits
  const want = acts.find(a => a.category === 'think' && a.cost === 'free' && !a.when.length && !a.places.length && a.kind === 'skill' && a.time === 'weeks' && a.effort === 'gentle' && a.regions.includes('uk'));
  const r = P.suggestYear(acts, { country: 'GB' }, { today: T, items: [{ id: want.id, cid: want.id, status: 'want' }] });
  assert.ok(r.months.some(x => x.pick && x.pick.id === want.id && x.pick.why.includes('list')), 'on your list is picked');
});

// §6x rows 8-9 (20 Dec 2026): what an email reminder may say on a given day
const S8 = Object.assign({}, data, { training: data.training });
const itemFor = (a, o) => Object.assign({ id: a.id, cid: a.id, status: 'planned', added: o.plan_made, pos: 0 }, o);
t('reminders: an organiser\'s entry date 14 and 3 days ahead, with the day we checked it; never on other days, once ticked, or for a done plan', () => {
  let a = null, r = null, d = null;
  for (const x of raceHubs) for (const y of x.races) { const z = (y.dates || []).find(q => q.date && y.day && q.date < y.day && q.date > plus(y.day, -280)); if (!a && z) { a = x; r = y; d = z; } }
  assert.ok(a, 'some race has a dated entry step');
  const made = plus(r.day, -300), it = itemFor(a, { date: r.day, plan_made: made, race: r.id, level: 'active' });
  const at = n => P.reminders([it], S8, byId, { today: plus(d.date, -n), steps: true, fresh: 100000 });
  for (const n of [14, 3]) {
    const got = at(n).deadlines.filter(x => x.on === d.date);
    assert.strictEqual(got.length, 1, `${n} days before`);
    assert.ok(got[0].step.id.startsWith('entry-') && got[0].days === n && got[0].checked === d.checked && got[0].url === d.url && got[0].title === a.title && !got[0].stale);
  }
  for (const n of [15, 13, 4, 2, 0]) assert.ok(!at(n).deadlines.some(x => x.on === d.date), `not ${n} days before`);
  const step = at(14).deadlines.find(x => x.on === d.date).step;
  const ticked = Object.assign({}, it, { ticks: { [step.id]: { done: true, at: plus(d.date, -20) + 'T09:00:00Z' } } });
  assert.ok(!P.reminders([ticked], S8, byId, { today: plus(d.date, -14), steps: true, fresh: 100000 }).deadlines.some(x => x.on === d.date), 'ticked off: no reminder');
  assert.ok(!P.reminders([Object.assign({}, it, { status: 'done' })], S8, byId, { today: plus(d.date, -14), steps: true, fresh: 100000 }).deadlines.length, 'done plan: none');
  assert.ok(!P.reminders([it], S8, byId, { today: plus(d.date, -14), steps: false, weekly: true }).deadlines.length, 'steps off: none');
  // checked more than 60 days before the email: no date is given, only the organiser's page
  const late = P.reminders([it], S8, byId, { today: plus(d.date, -14), steps: true }).deadlines.find(x => x.on === d.date);
  const age = Math.round((Date.parse(plus(d.date, -14)) - Date.parse(d.checked)) / 86400000);
  assert.strictEqual(late.stale, age > 60, 'stale exactly when checked over 60 days before');
  assert.ok(P.reminders([it], S8, byId, { today: plus(d.date, -14), steps: true, fresh: Math.max(0, age - 1) }).deadlines.find(x => x.on === d.date).stale);
});
t('reminders: a booking window from dates.yaml reminds about the organiser\'s own date (opening, else last day), with its source', () => {
  const a = acts.find(x => x.dates && x.dates.book && x.dates.book.from && x.dates.book.source.checked);
  assert.ok(a, 'an activity with a booking window');
  const B = a.dates.book, it = itemFor(a, { date: B.for, plan_made: plus(B.from, -60) });
  const on = B.from, got = P.reminders([it], S8, byId, { today: plus(on, -14), steps: true, fresh: 100000 }).deadlines;
  assert.strictEqual(got.length, 1);
  assert.ok(got[0].on === on && got[0].url === B.source.url && got[0].checked === B.source.checked && got[0].month === (B.from_month ? on.slice(0, 7) : ''));
  assert.strictEqual(got[0].step.id, 'start-' + B.step);
});
t('reminders: a plan\'s first step on its own day, once; training sessions never; nothing when both are off', () => {
  const a = byId['take-up-beekeeping'], made = '2026-11-02', it = itemFor(a, { month: '2027-04', plan_made: made });
  const steps = P.combine([{ id: a.id, title: a.title, item: it, activity: a }], S8, { today: made }).steps.filter(s => s.strand !== 'day' && !s.week);
  const day = steps[0].date;
  const got = P.reminders([it], S8, byId, { today: day, steps: true });
  assert.strictEqual(got.first.length, 1); assert.strictEqual(got.first[0].step.id, steps[0].id); assert.strictEqual(got.first[0].title, a.title);
  assert.ok(!P.reminders([it], S8, byId, { today: plus(day, 1), steps: true }).first.length, 'the day after: nothing');
  assert.ok(!P.reminders([Object.assign({}, it, { ticks: { [steps[0].id]: { done: true, at: day + 'T09:00:00Z' } } })], S8, byId, { today: day, steps: true }).first.length, 'ticked: nothing');
  const off = P.reminders([it], S8, byId, { today: day });
  assert.deepStrictEqual(off, { deadlines: [], first: [], week: [], after: [] });
  // a race with the engine's training: a session is never the "first step"
  const m = byId['run-a-marathon'], mi = itemFor(m, { date: '2027-10-03', plan_made: '2027-01-04', level: 'active' });
  for (let i = 0; i < 280; i += 1) P.reminders([mi], S8, byId, { today: plus('2027-01-04', i), steps: true }).first.forEach(f => assert.ok(!f.step.week, 'never a training session'));
});
t('reminders: the Monday note is This week (due steps and plans on in the week, nothing waiting from before), only on Mondays', () => {
  const a = byId['take-up-beekeeping'], it = itemFor(a, { month: '2026-11', plan_made: '2026-10-01' });
  const own = { id: 'own-1', title: 'Paint the shed', status: 'planned', added: '2026-10-01', date: '2026-11-05', pos: 1 };
  const mon = '2026-11-02';
  assert.strictEqual(new Date(mon + 'T00:00:00Z').getUTCDay(), 1);
  const got = P.reminders([it, own], S8, byId, { today: mon, weekly: true });
  const entries = [{ id: a.id, title: a.title, item: it, activity: a }, { id: 'own-1', title: own.title, item: own, activity: null }];
  const want = P.thisWeek(P.combine(entries, S8, { today: mon }), { today: mon }).filter(r => r.kind === 'due' || r.kind === 'day');
  assert.deepStrictEqual(got.week.map(r => r.pid + ':' + r.kind), want.map(r => r.pid + ':' + r.kind));
  assert.ok(got.week.some(r => r.pid === 'own-1' && r.kind === 'day'), 'your own thing on its day');
  assert.ok(!got.week.some(r => r.kind === 'waiting'));
  for (let i = 1; i < 7; i++) assert.ok(!P.reminders([it, own], S8, byId, { today: plus(mon, i), weekly: true }).week.length, 'not on other days');
  assert.ok(!P.reminders([it, own], S8, byId, { today: mon, steps: true }).week.length, 'weekly off: no note');
});
t('try: prices in the real catalogue are sourced and dated, and the real ones reach Under £20 / $25 (20 Dec 2026)', () => {
  const tried = acts.filter(a => a.try);
  assert.ok(tried.length >= 8, 'the checked taster prices are exported');
  for (const a of tried) {
    assert.ok(/^https:\/\//.test(a.try.url) && a.try.label && a.try.what && /^\d{4}-\d{2}-\d{2}$/.test(a.try.checked), a.id + ': try has its page, words and day');
    assert.ok(typeof a.try.gbp === 'number' || typeof a.try.usd === 'number', a.id + ': a price as the page gave it');
  }
  const T = '2026-12-21', offs = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['2027-' + String(i + 1).padStart(2, '0'), { off: true }]));
  const jb = acts.find(a => a.id === 'visit-jodrell-bank'), mc = acts.find(a => a.id === 'tour-mammoth-cave');
  assert.ok(jb && jb.try && jb.try.gbp <= 20 && mc && mc.try && mc.try.usd <= 25);
  const pickIn = (c, a) => { const r = P.suggestYear([a], { country: c, pace: 'most', months: Object.assign({}, offs, { '2027-05': { spend: 'u20' } }) }, { today: T }).months.find(x => x.month === '2027-05'); return r.pick ? r.pick.id : null; };
  assert.strictEqual(pickIn('GB', jb), jb.id, 'Jodrell Bank at £17.10 fits a UK under-£20 month');
  assert.strictEqual(pickIn('US', mc), mc.id, 'the Mammoth Cave Discovery Tour at $12 fits a US under-$25 month');
  assert.strictEqual(pickIn('US', jb), null, 'a price in pounds only does not fit a US month');
  // 28 Dec 2026: ten more, and a checked price over the line is shown but never counts as under £20 / $25
  const globe = byId['stand-at-shakespeares-globe'], thames = byId['try-a-thames-foreshore-walk'], hagley = byId['walk-the-du-pont-powder-yards-at-hagley-museum'], wb = byId['see-the-wright-brothers-national-memorial'];
  assert.ok(tried.length >= 24, 'the 28 Dec prices are exported');
  assert.strictEqual(pickIn('GB', globe), globe.id, 'a £5 Rush Globe ticket fits a UK under-£20 May');
  assert.strictEqual(pickIn('GB', thames), null, 'a £30 foreshore walk does not');
  assert.strictEqual(pickIn('US', wb), wb.id, 'the Wright Brothers memorial at $10 fits a US under-$25 month');
  assert.strictEqual(pickIn('US', hagley), hagley.id, 'Hagley at $22 fits a US under-$25 month');
  assert.strictEqual(pickIn('GB', hagley), null, 'a price in dollars only does not fit a UK month');
  // 28 Dec 2026, evening: six US prices for things tied to California, Florida, Pennsylvania and New York; $25 exactly
  // counts, $25.50 does not; each in one of its own months
  const pickAt = (c, a, M) => { const r = P.suggestYear([a], { country: c, pace: 'most', months: Object.assign({}, offs, { [M]: { spend: 'u20' } }) }, { today: T }).months.find(x => x.month === M); return r.pick ? r.pick.id : null; };
  const muir = byId['walk-among-the-redwoods'], ellis = byId['visit-ellis-island'], hawk = byId['watch-the-hawk-migration-at-hawk-mountain'], man = byId['see-manatees-in-florida'], esp = byId['tour-eastern-state-penitentiary-in-philadelphia'], ich = byId['tube-down-the-ichetucknee-river'];
  assert.ok(tried.length >= 30, 'the 28 Dec evening prices are exported');
  assert.strictEqual(pickAt('US', muir, '2027-05'), muir.id, 'Muir Woods at $25 (entry and parking) fits: the line is "at most"');
  assert.strictEqual(pickAt('US', ellis, '2027-05'), null, 'the $25.50 Ellis Island ferry is shown but does not fit');
  assert.strictEqual(pickAt('US', hawk, '2027-10'), hawk.id, 'Hawk Mountain at $10 fits a US under-$25 October');
  assert.strictEqual(pickAt('US', hawk, '2027-05'), null, 'but not out of its season');
  assert.strictEqual(pickAt('US', man, '2027-02'), man.id, 'Blue Spring at $6 a car fits a US under-$25 February');
  assert.strictEqual(pickAt('US', esp, '2027-05'), esp.id, 'Eastern State at $21 online fits');
  assert.strictEqual(pickAt('US', ich, '2027-07'), ich.id, 'Ichetucknee at $6 a car fits');
  assert.strictEqual(pickAt('GB', ich, '2027-07'), null, 'a dollar price never fits a UK month');
  // 31 Dec 2026: four more for thin US day-trip areas; three are "no fee" (0), which fits and is never printed as "$0"
  const dunes = byId['climb-the-dunes-at-great-sand-dunes'], ft = byId['walk-the-freedom-trail'], seals = byId['see-elephant-seals'], ring = byId['visit-the-ringling-in-sarasota'];
  assert.ok(tried.length >= 34, 'the 31 Dec prices are exported');
  [ft, seals, ring].forEach(a => assert.ok(a.try.usd === 0 && !a.try.from && a.cost !== 'free', a.id + ': no fee to try, though the activity can cost more'));
  assert.ok(dunes.try.usd === 25 && dunes.effort === 'demanding', 'Great Sand Dunes at $25 a car: shown on its page and in Things to do; a demanding climb is never a month pick');
  assert.strictEqual(pickAt('US', ft, '2027-05'), ft.id, 'the Freedom Trail, no fee, fits');
  assert.strictEqual(pickAt('US', seals, '2027-02'), seals.id, 'Piedras Blancas, no fee, fits in February');
  assert.strictEqual(pickAt('US', seals, '2027-07'), null, 'but not out of its season');
  assert.strictEqual(pickAt('US', ring, '2027-03'), ring.id, 'a free Monday at the Ringling fits');
  assert.strictEqual(pickAt('GB', ft, '2027-05'), null, 'a dollar "no fee" still never fits a UK month');
  // a day trip under $25 for someone in the area
  const dayAt = (c, area, a, M) => { const r = P.suggestYear([a], { country: c, area, pace: 'most', months: Object.assign({}, offs, { [M]: { where: 'daytrip', spend: 'u20' } }) }, { today: T }).months.find(x => x.month === M); return r.pick ? r.pick.id : null; };
  assert.strictEqual(dayAt('US', 'MA', ft, '2027-05'), ft.id, 'a Bostonian\'s under-$25 day trip');
});
t('part_of (1 Jan 2027): a route and a stop on it are never both in one year, and a planned one keeps the other out', () => {
  const ft = byId['walk-the-freedom-trail'], uc = byId['visit-uss-constitution'];
  assert.deepStrictEqual(ft.with, [uc.id]); assert.deepStrictEqual(uc.with, [ft.id]);
  const months = {}; ['2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09'].forEach(M => { months[M] = { where: 'daytrip' }; });
  const ans = { country: 'US', area: 'MA', interests: ['explore'], pace: 'most', months };
  const offs = {}; for (let m = 1; m <= 12; m++) { const M = '2027-' + String(m).padStart(2, '0'); if (!months[M]) offs[M] = { off: true }; }
  Object.assign(ans.months, offs);
  let both = 0, either = 0;
  for (let i = 0; i < 40; i++) {
    const ids = P.suggestYear([ft, uc].concat(acts.filter(a => a.id !== ft.id && a.id !== uc.id)), ans, { today: '2027-01-01', seed: 's' + i }).months.map(r => r.pick && r.pick.id);
    if (ids.includes(ft.id) && ids.includes(uc.id)) both++;
    if (ids.includes(ft.id) || ids.includes(uc.id)) either++;
  }
  assert.strictEqual(both, 0, 'never both'); assert.ok(either > 0, 'one of them is still offered');
  // only the two: the trail alone is offered, never the ship alongside it
  const two = P.suggestYear([ft, uc], ans, { today: '2027-01-01' }).months.filter(r => r.pick).map(r => r.pick.id);
  assert.strictEqual(two.length, 1, JSON.stringify(two));
  // the trail already planned: the ship is not suggested
  const had = P.suggestYear([ft, uc], ans, { today: '2027-01-01', items: [{ id: ft.id, cid: ft.id, month: '2027-05' }] }).months.filter(r => r.pick).map(r => r.pick.id);
  assert.deepStrictEqual(had, []);
  // everything else is as before: an activity with no part_of has no `with`
  assert.ok(acts.filter(a => a.with).length === 2);
});
t('Plan together (§6x row 12): shared() gives the sharer\'s steps with the group\'s ticks, never training sessions', () => {
  const L = require('../static/list-store.js');
  const a = byId['walk-yorkshire-three-peaks'];
  const snap = L.sharedPlan({ cid: a.id, date: '2027-06-19', plan_made: TODAY, level: 'starter', note: 'mine' });
  const own = P.combine([{ id: a.id, title: a.title, activity: a, item: Object.assign({ status: 'planned' }, snap) }], data, { today: TODAY });
  const sh = P.shared(a, snap, {}, data, { today: TODAY });
  assert.strictEqual(sh.status, 'ok');
  const mine = own.steps.filter(s => !s.week).map(s => s.id + '@' + s.date), ours = sh.steps.map(s => s.id + '@' + s.date);
  assert.deepStrictEqual(ours, mine, 'the same steps on the same days as in the sharer\'s own My year');
  assert.ok(!sh.steps.some(s => s.week), 'no training sessions');
  assert.strictEqual(sh.sessions, own.steps.filter(s => s.week).length);
  const first = sh.steps[0].id;
  const t2 = P.shared(a, snap, L.mergeMarks({ [first]: { done: true, at: '2026-11-02T10:00:00.000Z' } }, { [first]: { done: false, at: '2026-11-02T09:00:00.000Z' } }), data, { today: TODAY });
  assert.ok(t2.steps.find(s => s.id === first).done, 'the newest tick wins');
  assert.ok(!t2.past && P.shared(a, snap, {}, data, { today: '2027-06-20' }).past, 'past once the day has gone');
  assert.strictEqual(P.shared(null, snap, {}, data, { today: TODAY }).status, 'gone', 'an activity no longer listed');
  assert.strictEqual(P.shared(a, null, {}, data, { today: TODAY }).status, 'gone');
  const m = P.shared(byId['take-up-beekeeping'] || acts.find(x => !x.event), { cid: 'x', month: '2027-05', plan_made: TODAY, date: '', until: '', level: '', race: '' }, {}, data, { today: TODAY });
  assert.ok(m.status === 'ok' && m.steps.length && !m.past && m.label);
  // every activity: a shared plan a few months off builds, and its words are the plan's own
  acts.slice(0, 400).forEach(x => { const r = P.shared(x, { cid: x.id, date: '2027-09-14', month: '', until: '', plan_made: TODAY, level: '', race: '' }, {}, data, { today: TODAY }); assert.ok(['ok', 'too_soon'].includes(r.status), x.id + ' ' + r.status); });
});
t('Your year on one page (§6x row 15): review() counts only what was marked done that year, by topic, newest first', () => {
  const a = acts.find(x => x.category === 'move'), b = acts.find(x => x.category === 'explore'), c2 = acts.filter(x => x.category === 'move')[1];
  const items = [
    { id: a.id, cid: a.id, status: 'done', done_on: '2026-03-04' },
    { id: b.id, cid: b.id, status: 'done', done_on: '2026-07-01' },
    { id: c2.id, cid: c2.id, status: 'done', date: '2026-07-20', done_on: '' },
    { id: 'x-own', cid: null, title: 'Paint the shed', status: 'done', done_on: '2026-07-09' },
    { id: 'gone-activity', cid: 'gone-activity', status: 'done', done_on: '2026-05-01' },
    { id: 'planned-only', cid: a.id + '-p', status: 'planned', date: '2026-02-01' },
    { id: 'last-year', cid: b.id, status: 'done', done_on: '2025-12-31' },
  ];
  const r = P.review(items, byId, { year: 2026 });
  assert.strictEqual(r.n, 4, 'done this year only; an activity no longer listed is left out');
  assert.deepStrictEqual(r.list.map(x => x.title), [c2.title, 'Paint the shed', b.title, a.title]);
  assert.ok(r.list[0].planned && !r.list[1].planned, 'an older done item counts by its planned day and says so');
  assert.deepStrictEqual(r.cats, [{ id: 'move', n: 2 }, { id: 'explore', n: 1 }]);
  assert.strictEqual(r.months, 2, 'March and July');
  assert.strictEqual(P.review([], byId, { year: 2026 }).n, 0);
});
t('Life happened (§6x row 16): catchUp() spreads missed get-ready steps from today inside the run-up, never bookings or training', () => {
  const L = require('../static/list-store.js');
  // a plan made in the past whose early steps were never ticked
  const cands = acts.filter(x => !x.event && (x.start || []).length >= 2).slice(0, 300);
  let tried = 0;
  cands.forEach(a => {
    const made = '2026-09-01', day = '2027-02-20', today = '2026-11-20';
    const item = { status: 'planned', date: day, plan_made: made, ticks: {}, moves: {} };
    const c = P.combine([{ id: a.id, title: a.title, activity: a, item }], data, { today });
    const r = P.catchUp(c, a.id, { today });
    const plan = c.plans[0].plan; if (!plan || plan.status !== 'ok') return;
    tried++;
    const orig = Object.fromEntries(plan.steps.map(s => [s.id, s]));
    r.moves.forEach((m, i) => {
      assert.ok(m.to >= today && m.to < day, a.id + ': moved inside the run-up');
      assert.ok(orig[m.id].flexible && orig[m.id].strand !== 'day', a.id + ': only flexible steps move');
      assert.ok(P.window && orig[m.id].date < today, a.id + ': only steps gone by');
      if (i) assert.ok(m.to > r.moves[i - 1].to, a.id + ': spread out, in order');
    });
    r.fixed.forEach(f => assert.ok(!orig[f.id].flexible || orig[f.id].date >= day, a.id + ': fixed means it cannot move'));
    // saved as moves, they hold: the steps are now on their new days and nothing is gone by
    const moved = Object.fromEntries(r.moves.map(m => [m.id, { date: m.to, at: 'x' }]));
    const c2 = P.combine([{ id: a.id, title: a.title, activity: a, item: Object.assign({}, item, { moves: moved }) }], data, { today });
    r.moves.forEach(m => assert.strictEqual(c2.steps.find(s => s.id === m.id && s.pid === a.id).date, m.to, a.id + ' ' + m.id));
    assert.strictEqual(P.catchUp(c2, a.id, { today }).moves.length, 0, a.id + ': nothing left to catch up after');
  });
  assert.ok(tried > 100);
  // a training plan: sessions gone by are counted, never moved
  const ev = byId['walk-yorkshire-three-peaks'];
  const ce = P.combine([{ id: ev.id, title: 'Y', activity: ev, item: { status: 'planned', date: '2027-06-19', plan_made: '2027-01-02', level: 'starter', ticks: {}, moves: {} } }], data, { today: '2027-05-01' });
  const re = P.catchUp(ce, ev.id, { today: '2027-05-01' });
  assert.ok(re.sessions > 0 && !re.moves.some(m => /^w/.test(m.id) && ce.steps.find(s => s.id === m.id && s.week)));
  // no room: the day is tomorrow
  const a = cands[0], ct = P.combine([{ id: a.id, title: a.title, activity: a, item: { status: 'planned', date: '2026-11-21', plan_made: '2026-09-01', ticks: {}, moves: {} } }], data, { today: '2026-11-20' });
  const rt = P.catchUp(ct, a.id, { today: '2026-11-20' });
  assert.ok(rt.moves.every(m => m.to === '2026-11-20'));
  // done plans and plans whose day has gone: nothing
  assert.strictEqual(P.catchUp(ct, a.id, { today: '2026-11-22' }).moves.length, 0);
  assert.strictEqual(P.catchUp({ plans: [], steps: [] }, 'x', { today: '2026-11-20' }).moves.length, 0);
});
t('§6x row 17: reminders() asks "Did it happen?" only the morning after a plan\'s last day, and not once it is done', () => {
  const a = byId['take-up-beekeeping'];
  const it = { id: a.id, cid: a.id, status: 'planned', date: '2027-03-13', plan_made: TODAY };
  const S8 = data;
  assert.deepStrictEqual(P.reminders([it], S8, byId, { today: '2027-03-14', after: true }).after.map(x => x.pid), [a.id]);
  assert.strictEqual(P.reminders([it], S8, byId, { today: '2027-03-13', after: true }).after.length, 0, 'not on the day');
  assert.strictEqual(P.reminders([it], S8, byId, { today: '2027-03-15', after: true }).after.length, 0, 'once only');
  assert.strictEqual(P.reminders([it], S8, byId, { today: '2027-03-14', steps: true }).after.length, 0, 'only when asked for');
  assert.strictEqual(P.reminders([Object.assign({}, it, { status: 'done' })], S8, byId, { today: '2027-03-14', after: true }).after.length, 0);
  const st = Object.assign({}, it, { date: '2027-03-13', until: '2027-03-16' });
  assert.strictEqual(P.reminders([st], S8, byId, { today: '2027-03-17', after: true }).after.length, 1, 'a stay: after its last day');
  const mo = Object.assign({}, it, { date: '', month: '2027-03' });
  assert.strictEqual(P.reminders([mo], S8, byId, { today: '2027-04-01', after: true }).after.length, 1, 'a month: on the 1st of the next');
});
t('how it went (§6x row 25): "more" brings what goes with it, "not for me" takes it away, one surprise, nothing else changes', () => {
  const src = acts.find(a => (a.goes || []).length >= 4 && a.effort === 'gentle' && a.category === 'explore'), it = f => [{ id: src.id, cid: src.id, status: 'done', felt: f }];
  assert.ok(P.ideas(acts, it('more'), { today: TODAY, n: 6 }).some(x => x.with === src.id));
  assert.ok(P.ideas(acts, it(''), { today: TODAY, n: 6 }).every(x => x.kind === 'season'), 'a done thing with nothing said is not followed');
  const no = P.taste(acts, it('no')), more = P.taste(acts, it('more')); assert.ok(no.near[src.goes[0]] < 0 && more.near[src.goes[0]] > 0 && no.cat.explore === -1);
  assert.deepStrictEqual(P.taste(acts, it('glad')), { near: {}, cat: {} });
  const want = acts.filter(a => a.category === 'explore' && a.effort === 'gentle' && (a.goes || []).length >= 4).slice(0, 3).map(a => ({ id: a.id, cid: a.id, status: 'want' })), s = P.ideas(acts, want, { today: TODAY, n: 6 });
  assert.strictEqual(s.filter(x => x.kind === 'surprise').length, 1); const by = Object.fromEntries(acts.map(a => [a.id, a]));
  assert.ok(s[s.length - 1].kind === 'surprise' && by[s[s.length - 1].id].category !== src.category && by[s[s.length - 1].id].effort !== 'demanding');
  const A = { country: 'GB', pace: 'most' }, y0 = P.suggestYear(acts, A, { today: TODAY, seed: 'x', items: [] }), y1 = P.suggestYear(acts, A, { today: TODAY, seed: 'x', items: it('more') });
  const hits = y => y.months.filter(m => m.pick && src.goes.includes(m.pick.id)).length; assert.ok(hits(y1) >= hits(y0)); y1.months.forEach(m => { if (m.pick && m.pick.why.includes('more')) assert.ok(src.goes.includes(m.pick.id)); });
});

t('watch (§6x row 19): watched() tells only dates checked since asking, recent, still to come and not already on show; once per watch key', () => {
  const a = { id: 'act', title: 'Act', dates: { next: '2027-09-12', note: 'The 2027 day is 12 September.', next_src: { url: 'https://example.org/next', checked: '2027-01-10' },
    book: { from: '2027-01-01', from_month: true, by: '', note: 'A ballot in January.', source: { url: 'https://example.org/book', checked: '2027-01-12' } } },
    races: [{ id: 'r1', name: 'Race One', word: 'ride', dates: [{ date: '2027-03-05', what: 'Entries close', url: 'https://example.org/r1', checked: '2027-01-11' }, { month: '2027-02', what: 'Late fee', url: 'https://example.org/r1', checked: '2026-11-01' }] }] };
  const by = { act: a }, w = (o = {}) => ({ id: 'act', cid: 'act', status: 'want', watch: Object.assign({ on: '2027-01-05', race: '', known: [] }, o) });
  assert.ok(P.watchable(a, '') && P.watchable(a, 'r1') && !P.watchable(a, 'r2') && !P.watchable({ id: 'z' }, ''));
  assert.deepStrictEqual(P.watchKnown(a, ''), ['2027-09-12', '2027-01']); assert.deepStrictEqual(P.watchKnown(a, 'r1'), ['2027-03-05', '2027-02']);
  const r = P.watched([w()], by, { today: '2027-01-20' });
  assert.strictEqual(r.length, 1); assert.strictEqual(r[0].key, 'act||2027-01-05');
  assert.deepStrictEqual(r[0].facts.map(f => [f.kind, f.value, f.on, f.month, f.text]), [['next', '2027-09-12', '2027-09-12', '', 'The 2027 day is 12 September.'], ['book', '2027-01', '', '2027-01', 'A ballot in January.']]);
  assert.deepStrictEqual(P.watched([w({ known: ['2027-09-12', '2027-01'] })], by, { today: '2027-01-20' }), [], 'already on show when they asked: not new');
  assert.deepStrictEqual(P.watched([w({ on: '2027-01-15', known: ['2027-09-12'] })], by, { today: '2027-01-20' })[0].facts.map(f => f.kind), ['book'], 'checked before they asked but not on show then (not in known): told');
  assert.deepStrictEqual(P.watched([w()], by, { today: '2027-03-05' })[0].facts.map(f => f.kind), ['next'], 'a January window gone by: not told');
  assert.deepStrictEqual(P.watched([w()], by, { today: '2027-03-20' }), [], 'checked over 60 days ago: not told');
  const rr = P.watched([w({ race: 'r1' })], by, { today: '2027-01-20' });
  assert.deepStrictEqual(rr[0].facts.map(f => [f.kind, f.on, f.text]), [['entry', '2027-03-05', 'Entries close']], 'the race\'s dates only; one checked over 60 days ago is left out');
  assert.ok(rr[0].race_name === 'Race One' && rr[0].word === 'ride' && rr[0].key === 'act|r1|2027-01-05');
  assert.deepStrictEqual(P.watched([Object.assign(w(), { status: 'done' }), Object.assign(w(), { deleted: true }), Object.assign(w(), { cid: null }), { id: 'act', cid: 'act', status: 'want', watch: null }, Object.assign(w(), { cid: 'gone' })], by, { today: '2027-01-20' }), []);
  // the real data: every activity with dates.yaml dates can be watched, and its facts carry a page and a checked day
  acts.filter(x => x.dates).forEach(x => { assert.ok(P.watchable(x, '')); P.watchFacts(x, '').forEach(f => assert.ok(/^https:/.test(f.url) && /^\d{4}-\d\d-\d\d$/.test(f.checked) && f.text, x.id)); });
  acts.filter(x => (x.races || []).length).forEach(x => x.races.forEach(rc => P.watchFacts(x, rc.id).forEach(f => assert.ok(/^https:/.test(f.url) && f.checked && f.text, x.id + ' ' + rc.id))));
});

t('Give a plan (§6x row 20): giftPlan keeps only the choices, giftYear makes them the receiver\'s own year', () => {
  assert.strictEqual(P.giftPlan(null), null, 'nothing chosen: no plan');
  assert.strictEqual(P.giftPlan({ pace: 'most', each: 'any', interests: [] }), null, 'only the defaults: no plan');
  assert.strictEqual(P.giftPlan([1, 2]), null);
  assert.strictEqual(P.giftPlan({ interests: ['london', 'alex', 'happybday'] }), null, 'only the site\'s topics: no names or places hidden as topics');
  const g = P.giftPlan({ interests: ['move', 'explore', 'move', 'london', 'BAD', 'x', 7, 'a-b'], pace: 'weekly', goal: 'trip', each: 'taster', name: 'Alex', area: 'london', months: { '2027-01': { off: true } } });
  assert.deepStrictEqual(g, { interests: ['move', 'explore'], pace: 'weekly', goal: 'trip', each: 'taster' }, 'no names, place or months kept');
  assert.deepStrictEqual(P.giftPlan({ pace: 'fast', goal: 'win', each: 'toString' }), null, 'unknown values fall back to the defaults');
  const K = P.giftYear(g, { today: '2027-03-20', country: 'US', keep: { country: 'GB', area: 'london' } });
  assert.deepStrictEqual([K.country, K.area], ['GB', P.yearAnswers({ country: 'GB', area: 'london' }).area], 'the receiver\'s own country and area are kept');
  const A = P.giftYear(g, { today: '2027-03-20', country: 'US' });
  assert.strictEqual(A.start, '2027-04', 'after the 15th the year starts next month, as on My year');
  assert.strictEqual(A.country, 'US'); assert.strictEqual(A.area, '');
  assert.deepStrictEqual(Object.keys(A.months), ['2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10', '2027-11', '2027-12', '2028-01', '2028-02', '2028-03']);
  Object.values(A.months).forEach(m => assert.deepStrictEqual(m, { where: 'any', spend: 'any', time: 'any', taster: true, off: false }));
  assert.deepStrictEqual(P.yearAnswers(A, { today: '2027-03-20' }), A, 'already clean answers');
  const each = { free: { spend: 'free' }, u20: { spend: 'u20' }, home: { where: 'home' }, away: { where: 'away' } };
  Object.entries(each).forEach(([k, v]) => { const m = P.giftYear({ each: k }, { today: '2027-01-02' }).months['2027-01']; Object.entries(v).forEach(([f, x]) => assert.strictEqual(m[f], x, k)); });
  assert.deepStrictEqual(P.giftYear({ interests: ['curious'] }, { today: '2027-01-02' }).months, {}, '"anything" leaves every month as it is');
  assert.deepStrictEqual(P.giftYear(null, { today: '2027-01-02' }).interests, [], 'no plan: an empty form');
  // a real year comes out of it, every month a taster or honestly empty, with the giver's topics first
  const r = P.suggestYear(acts, P.giftYear({ interests: ['explore'], each: 'taster' }, { today: TODAY, country: 'GB' }), { today: TODAY, seed: 'g' });
  assert.ok(r.months.filter(m => m.pick).length >= 6, 'most months find a taster');
  r.months.filter(m => m.pick).forEach(m => { const a = byId[m.pick.id]; assert.ok(m.set.taster && (a.time === 'afternoon' || a.time === 'days'), m.month + ' ' + a.id); });
});

t('Print my year (§6x row 21): wall() puts each plan in every month it touches, with its first step not ticked off', () => {
  const W = 'walk-yorkshire-three-peaks', w = byId[W];
  const stay = acts.find(x => !x.event && x.kind === 'experience' && x.id !== W && x.start.length);
  const mon = acts.find(x => !x.event && x.id !== W && x.id !== stay.id && x.start.length);
  const es = [
    entry(W, { date: '2027-06-19' }),
    entry(stay.id, { date: '2027-03-30', until: '2027-04-02' }),
    entry(mon.id, { month: '2027-09' }),
    { id: 'own', title: 'Paint the shed', item: { status: 'planned', date: '2027-08-01' }, activity: null },
    { id: 'old', title: 'Last year', item: { status: 'planned', date: '2026-05-01' }, activity: null },
    { id: 'next', title: 'Year after', item: { status: 'planned', date: '2028-02-01' }, activity: null },
  ];
  const c = P.combine(es, data, { today: TODAY });
  const r = P.wall(c, { year: 2027, today: TODAY });
  assert.strictEqual(r.year, '2027'); assert.strictEqual(r.months.length, 12); assert.strictEqual(r.months[0].month, '2027-01');
  assert.deepStrictEqual(r.list.map(x => x.id), [stay.id, W, 'own', mon.id], 'only plans in 2027, in date order');
  const at = id => r.months.filter(m => m.plans.some(p => p.row.id === id)).map(m => m.month);
  assert.deepStrictEqual(at(stay.id), ['2027-03', '2027-04'], 'a stay over a month end is in both months');
  assert.ok(r.months[2].plans.find(p => p.row.id === stay.id).from && !r.months[3].plans.find(p => p.row.id === stay.id).from);
  assert.deepStrictEqual(at(mon.id), ['2027-09']);
  const wr = r.list.find(x => x.id === W), own = c.steps.filter(s => s.pid === W && s.strand !== 'day' && !s.week);
  assert.ok(wr.step && wr.step.text === own[0].text && wr.step.date === own[0].date, 'the first get-ready step, in combine()\'s own words');
  assert.strictEqual(wr.label, c.plans.find(p => p.id === W).label);
  const sh = r.list.find(x => x.id === 'own'); assert.ok(sh.bare && !sh.step && !sh.ready, 'a day with no saved steps is the day only');
  // prep counts: every get-ready step not ticked, dated in 2027, for plans not done
  const want = c.steps.filter(s => s.strand !== 'day' && !s.bare && !s.week && !s.done && s.date.slice(0, 4) === '2027').length;
  assert.strictEqual(r.months.reduce((n, m) => n + m.prep, 0), want);
  // ticking the first step moves the first step on; ticking all makes it ready; marking done clears it
  const ticks = Object.fromEntries(own.slice(0, 1).map(s => [s.id, { done: true, at: TODAY }]));
  const c2 = P.combine([entry(W, { date: '2027-06-19', ticks })], data, { today: TODAY });
  const r2 = P.wall(c2, { year: 2027, today: TODAY }).list[0];
  assert.ok(!r2.step || r2.step.text !== own[0].text || r2.step.date !== own[0].date, 'a ticked step is not the first step any more');
  const all = Object.fromEntries(own.map(s => [s.id, { done: true, at: TODAY }]));
  const r3 = P.wall(P.combine([entry(W, { date: '2027-06-19', ticks: all })], data, { today: TODAY }), { year: 2027, today: TODAY }).list[0];
  assert.ok(!r3.step && r3.ready, 'every get-ready step ticked: ready');
  const r4 = P.wall(P.combine([entry(W, { date: '2027-06-19', status: 'done' })], data, { today: TODAY }), { year: 2027, today: TODAY });
  assert.ok(r4.list[0].done && !r4.list[0].step && !r4.list[0].ready && r4.months.every(m => !m.prep), 'done: no steps to do');
  assert.strictEqual(P.wall(null, { year: 2027, today: TODAY }).n, 0);
  // a training plan: sessions from today not ticked
  const M = byId['run-a-marathon'];
  if (M && M.event) {
    const rm = P.wall(P.combine([entry(M.id, { date: '2027-10-03', level: 'starter' })], data, { today: TODAY }), { year: 2027, today: TODAY }).list[0];
    assert.ok(rm.sessions > 0 && rm.train >= TODAY, 'training sessions are counted, not listed');
  }
  // which years: this year always, later years with plans; next year first from 1 December when it has plans
  assert.deepStrictEqual(P.wallYears(c, { today: '2026-11-02' }), { years: [2026, 2027, 2028], pick: 2026 });
  assert.deepStrictEqual(P.wallYears(c, { today: '2026-12-01' }), { years: [2026, 2027, 2028], pick: 2027 });
  assert.deepStrictEqual(P.wallYears(P.combine([es[3]], data, { today: TODAY }), { today: '2027-12-20' }), { years: [2027], pick: 2027 });
  const span = P.combine([{ id: 'nye', title: 'New Year away', item: { status: 'planned', date: '2027-12-30', until: '2028-01-02' }, activity: null }], data, { today: TODAY });
  assert.deepStrictEqual(P.wallYears(span, { today: '2027-12-02' }).years, [2027, 2028], 'a stay over New Year counts in both years');
  assert.deepStrictEqual(P.wall(span, { year: 2028, today: TODAY }).months[0].plans.map(p => p.from), [false]);
});

t('Do what they did (row 22): one press saves the same day the activity page suggests; done, planned and training are left alone', () => {
  let plans = 0;
  for (const a of acts) {
    const r = P.storyPlan(a, null, { today: TODAY });
    if (a.event) { assert.deepStrictEqual(r, { state: 'train' }, `${a.id}: an engine event is planned on its own page`); continue; }
    const s = P.suggest(a, { today: TODAY });
    assert.strictEqual(r.state, 'plan'); assert.strictEqual(r.why, s.why); assert.strictEqual(r.soon, !!s.soon);
    assert.deepStrictEqual(r.when, s.date ? { date: s.date } : { month: s.month }, `${a.id}: not suggest()'s answer`);
    // what is saved makes a real plan, not a past or too-soon one
    const plan = P.build(a, data, Object.assign({ today: TODAY }, r.when));
    assert.strictEqual(plan.status, 'ok', `${a.id}: the one-press plan is ${plan.status}`);
    assert.strictEqual(r.label, plan.label, `${a.id}: the label is the plan's own`);
    plans++;
  }
  assert.ok(plans > 1000);
  const a = acts.find(x => !x.event);
  assert.deepStrictEqual(P.storyPlan(a, { status: 'done', date: '2026-10-01' }, { today: TODAY }), { state: 'done' });
  assert.deepStrictEqual(P.storyPlan(a, { status: 'planned', month: '2027-03' }, { today: TODAY }), { state: 'in', when: { month: '2027-03' }, label: 'March 2027', past: false });
  const st = P.storyPlan(a, { status: 'planned', date: '2026-10-30', until: '2026-11-03' }, { today: TODAY });
  assert.ok(st.state === 'in' && !st.past && st.label === '30 October to 3 November 2026', 'a stay still under way has not gone by');
  assert.strictEqual(P.storyPlan(a, { status: 'planned', date: '2026-11-01' }, { today: TODAY }).past, true);
  assert.strictEqual(P.storyPlan(a, { status: 'planned', month: '2026-11' }, { today: TODAY }).past, false, 'this month has not gone by');
  assert.strictEqual(P.storyPlan(a, { status: 'want', date: '', month: '' }, { today: TODAY }).state, 'plan', 'saved for later, no date: offer the plan');
  const ev = acts.find(x => x.event);
  assert.strictEqual(P.storyPlan(ev, { status: 'planned', date: '2027-06-01' }, { today: TODAY }).state, 'in', 'a race already planned shows its day');
  assert.strictEqual(P.storyPlan(null), null);
});

t('routes (25 Dec 2026): Plan this route on a walk uses the route words, not entry or ballot dates', () => {
  const a = byId['walk-coast-to-coast'], r = (a.races || []).find(x => x.word === 'route');
  assert.ok(r, 'the Coast to Coast row plans with its activity');
  const p = P.build(a, data, { date: '2027-06-01', level: 'active', today: RACEDAY, race: r.id });
  assert.strictEqual(p.status, 'ok');
  const st = p.steps.find(s => s.id === 'entry-check');
  assert.ok(st && st.text === P.fillText(data.steps.route_check.text, { race: r.name }) && !/entry/.test(st.text), 'route check step');
  assert.ok(st.links[0].label === P.fillText(data.notes.route_org, { race: r.name }), 'official route page link');
  assert.ok(p.notes.includes(P.fillText(data.notes.route_for_check, { race: r.name })), 'route note');
});

t('nearest fit (29 Dec 2026): it loosens only as far as it must: a band at a time, the area before close to home, a short hop before long-haul', () => {
  const T = '2026-12-18', offs = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['2027-' + String(i + 1).padStart(2, '0'), { off: true }]));
  const near = (pool, C, area, set) => P.suggestYear(pool, { country: C, area, pace: 'most', months: Object.assign({}, offs, { '2027-05': set }) }, { today: T }).months.find(x => x.month === '2027-05');
  const base = acts.find(a => a.time === 'afternoon' && a.kind === 'experience' && a.effort === 'gentle' && !a.event && !a.when.length && !a.places.length && !a.where && !a.dates && !a.try && !a.coast && a.regions.includes('us') && a.category !== 'move' && !['money', 'tech', 'earn', 'ai'].includes(a.category));
  const mk = (id, o) => Object.assign({}, base, { id, title: id }, o);
  // spend: the cheapest band that fits, not "any"
  const lowA = mk('z-low', { cost: 'low' }), midA = mk('z-mid', { cost: 'mid' }), highA = mk('z-high', { cost: 'high' });
  let r = near([highA, midA, lowA], 'US', '', { spend: 'free' });
  assert.ok(r.none && r.nearest.id === 'z-low' && r.relaxed === 'spend' && r.loose === 'low', 'free → the under £100 / $130 one first');
  r = near([highA, midA], 'US', '', { spend: 'free' });
  assert.ok(r.nearest.id === 'z-mid' && r.loose === 'mid', 'then under £500 / $650');
  r = near([highA], 'US', '', { spend: 'u20' });
  assert.ok(r.nearest.id === 'z-high' && r.loose === 'any', 'then any');
  // a day trip: something in the area taking longer than a day comes before something not tied anywhere
  const longFL = mk('z-fl-long', { places: ['FL'], pcs: ['US'], time: 'days', min_days: 3, cost: 'free' }), untied = mk('z-home', { cost: 'free' });
  r = near([untied, longFL], 'US', 'FL', { where: 'daytrip' });
  assert.ok(r.none && r.nearest.id === 'z-fl-long' && r.relaxed === 'area' && r.loose === 'area', 'in Florida, longer than a day');
  r = near([untied], 'US', 'FL', { where: 'daytrip' });
  assert.ok(r.nearest.id === 'z-home' && r.relaxed === 'where', 'only then close to home');
  r = near([untied, longFL], 'US', '', { where: 'daytrip' });
  assert.ok(r.nearest.id === 'z-home' && r.relaxed === 'where', 'with no area, close to home (nothing is "in the area")');
  // a weekend abroad: a longer stay a short hop away before a long-haul one
  const quebecLong = Object.assign({}, byId['eat-a-sugar-shack-meal-in-quebec'], { id: 'z-qc-long', when: [], dates: null, time: 'days', min_days: 5 });
  const nola = Object.assign({}, byId['see-mardi-gras-in-new-orleans'], { when: [], dates: null });
  const nbg = Object.assign({}, byId['visit-nurembergs-christkindlesmarkt'], { when: [], dates: null });
  r = near([nbg, quebecLong], 'US', 'NY', { where: 'abroad', time: 'weekend' });
  assert.ok(r.none && r.nearest.id === 'z-qc-long' && r.relaxed === 'time', 'Quebec for longer, before Nuremberg');
  r = near([nbg], 'US', 'NY', { where: 'abroad', time: 'weekend' });
  assert.ok(r.nearest && r.nearest.id === nbg.id && r.relaxed === 'time', 'Nuremberg when nothing nearer');
  assert.strictEqual(near([nola], 'GB', 'london', { where: 'abroad', time: 'weekend' }).nearest.id, nola.id, 'from London, New Orleans only as a nearest fit');
  // abroad is never something done over months (a London walk in sections is not a trip from Florida)
  const loop = Object.assign({}, nbg, { id: 'z-months', time: 'months' });
  assert.strictEqual(near([loop], 'US', 'FL', { where: 'abroad' }).pick, null, 'months abroad is not offered');
  assert.ok(!near([loop], 'US', 'FL', { where: 'abroad', time: 'weekend' }).nearest, 'not even as a nearest fit');
  for (const a of acts.filter(x => x.time === 'months' || x.time === 'year')) for (const C of ['GB', 'US']) {
    const y = near([Object.assign({}, a, { when: [], dates: null })], C, '', { where: 'abroad' });
    assert.ok(!y.pick || a.pcs.includes(C) || !a.places.length, `${a.id}: months-long, not abroad`);
  }
  // the words: what was loosened, said truly (year-build.js nearWords reads these keys)
  assert.ok(data.year.near_area && data.year.nearest.includes('{relaxed}'));
});

t('local run-up (29 Dec 2026, evening): an afternoon tied to the reader\'s own area takes the shorter local run-up in Build my year', () => {
  const T = '2027-01-01', K = data.kinds;
  // only afternoons tied to a place, with no published date, no engine event, not an Event and no lead_weeks of their own
  acts.filter(a => a.lead_local != null).forEach(a => {
    assert.ok(a.time === 'afternoon' && a.places.length && !a.dates && !a.event && a.kind !== 'event', a.id + ': lead_local where it does not belong');
    assert.ok(Number.isInteger(a.lead_local) && a.lead_local >= 0 && a.lead_local <= a.lead_weeks && K[a.kind], a.id);
  });
  assert.ok(acts.filter(a => a.lead_local != null).length >= 300);
  ['queue-for-wimbledon', 'see-the-chelsea-flower-show'].forEach(id => assert.ok(byId[id] && byId[id].lead_local == null, id + ' books up: keeps its long run-up'));
  const man = byId['see-manatees-in-florida'];
  assert.ok(man && man.lead_local === 2 && man.lead_weeks === 6);
  const pool = [man];
  const jan = (area, where) => P.suggestYear(pool, { country: 'US', area, months: { '2027-01': { where } } }, { today: T }).months.find(m => m.month === '2027-01');
  // a Floridian on New Year's Day: the manatees are a January day trip (before, nothing fitted: six weeks' run-up)
  assert.strictEqual((jan('FL', 'daytrip').pick || {}).id, man.id);
  assert.strictEqual((jan('FL', 'home').pick || {}).id, man.id);
  assert.strictEqual(P.suggestYear(pool.map(a => Object.assign({}, a, { lead_local: undefined })), { country: 'US', area: 'FL', months: { '2027-01': { where: 'daytrip' } } }, { today: T }).months[0].pick, null, 'without lead_local it did not fit (the old gap)');
  // someone travelling to it keeps the usual six weeks: not an away trip this January for a New Yorker
  const ny = P.suggestYear([Object.assign({}, man, { min_days: undefined })], { country: 'US', area: 'NY', months: { '2027-01': { where: 'any' } } }, { today: T }).months[0];
  assert.strictEqual(ny.pick, null);
  // the run-up still has to fit: on 25 January, January is too late even for a local (less than a week left)
  assert.strictEqual(P.suggestYear(pool, { country: 'US', area: 'FL', start: '2027-01', months: { '2027-01': { where: 'daytrip' } } }, { today: '2027-01-26' }).months[0].pick, null);
});

t('a month already begun (30 Dec 2026): steps run from today to a day later in the month, never before today, and the day still counts as the day', () => {
  const end = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
  let checked = 0;
  for (const today of ['2027-01-01', '2027-01-12', '2027-01-25', '2027-01-31', '2027-02-27']) {
    const month = today.slice(0, 7);
    for (const a of acts) {
      const p = P.build(a, data, { month, today });
      if (p.status !== 'ok') { assert.strictEqual(p.status, 'too_soon', a.id + ' ' + today); continue; }
      checked++;
      checkSourced(a, p);
      assert.ok(p.by_month && p.begun, a.id);
      assert.strictEqual(p.label, P.monthYear(month), a.id + ': the month reads as before');
      assert.strictEqual(p.date.slice(0, 7), month, a.id + ': the day stays in its month');
      assert.ok(p.date >= today && p.date <= end(month), a.id + ' ' + today + ': the day ' + p.date);
      const lead = a.lead_weeks * 7, room = Math.round((Date.parse(p.date) - Date.parse(today)) / 864e5);
      assert.strictEqual(room, Math.min(lead, data.begun_days, Math.round((Date.parse(end(month)) - Date.parse(today)) / 864e5)), a.id + ': the room');
      const day = p.steps.find(s => s.id === 'day');
      assert.strictEqual(day.date, p.date, a.id);
      assert.ok(p.steps.every(s => s.date >= today), a.id + ' ' + today + ': a step before today');
      // every step before the day can still be moved within the run-up; none sits after the day unless it is an after-step
      p.steps.filter(s => s.flexible && s.date < p.date).forEach(s => { const w = P.window(p, s, today); assert.ok(w && w.min >= today && w.max < p.date, a.id + ' ' + s.id); });
      if (room > 0 && !a.event) assert.ok(p.notes.some(x => x.startsWith(P.monthYear(month) + ' has already begun')) && day.why.includes('already begun'), a.id + ': says the month has begun');
      if (room > 0 && !a.event) assert.strictEqual(p.steps[0].date, today, a.id + ': the plan starts today');
      if (room === 0) assert.ok(!p.notes.some(x => x.includes('has already begun')), a.id);
    }
  }
  assert.ok(checked > acts.length * 3, 'most activities give a plan in a month already begun');
  // the manatees on New Year's Day: the first step today, the day a fortnight on, not every step on the 1st
  const m = P.build(byId['see-manatees-in-florida'], data, { month: '2027-01', today: '2027-01-01' });
  assert.strictEqual(m.date, '2027-01-15'); assert.ok(new Set(m.steps.map(s => s.date)).size >= 4, 'spread over the fortnight');
  assert.ok(m.notes.includes(P.fillText(data.notes.month_begun_squeezed, { month: 'January 2027', day: P.longDate('2027-01-15'), weeks: 6 })));
  // a plan made before this change keeps its 1st (its stored moves stay valid); a month not yet begun is just as before
  const old = P.build(byId['masters-swimming'] || acts[0], data, { month: '2026-12', today: '2026-12-30' });
  assert.strictEqual(old.date, '2026-12-01'); assert.ok(!old.begun);
  assert.strictEqual(P.build(byId['see-manatees-in-florida'], data, { month: '2027-02', today: '2027-01-01' }).date, '2027-02-01');
  // kept and seen later: rebuilt from the day it was made, so nothing drifts; the calendar file keeps the day and the steps to come
  const c = P.combine([entry('see-manatees-in-florida', { month: '2027-01', plan_made: '2027-01-01' })], data, { today: '2027-01-08' });
  const own = c.steps.filter(s => s.pid === 'see-manatees-in-florida');
  assert.strictEqual(own.find(s => s.strand === 'day').date, '2027-01-15');
  const f = P.ics([{ id: 'x', cid: 'see-manatees-in-florida', title: 'x', by_month: true, label: 'January 2027', steps: own }], data, { today: '2027-01-08', stamp: '20270108T000000Z' });
  assert.ok(f.text.includes('DTSTART;VALUE=DATE:20270115'), 'the day is in the calendar file');
  // Life happened works for it: steps gone by and not ticked move into the days before the day
  const cu = P.catchUp(c, 'see-manatees-in-florida', { today: '2027-01-08' });
  assert.ok(cu.moves.length >= 1 && cu.moves.every(x => x.to >= '2027-01-08' && x.to < '2027-01-15'), JSON.stringify(cu));
});
// 1 Jan 2027: Build my year shows only an activity's first step, so for an activity offered in both countries a US
// reader must not get a first step that names only UK services (a will or rent-a-room tax guide from GOV.UK alone).
t('first steps speak to US readers too, where a US reader is offered the activity (1 Jan 2027)', () => {
  const us = /\bUS\b|New York/;
  ['make-or-update-your-will', 'rent-out-a-spare-room', 'watch-the-deer-rut', 'go-to-a-free-lunchtime-concert'].forEach(id => {
    const a = byId[id];
    assert.ok(a.regions.includes('us') && us.test(a.start[0]), id + ': first step names no US option: ' + a.start[0]);
    assert.ok(a.links.some(l => l.region === 'us'), id + ': the US option has no sourced US link');
  });
  assert.strictEqual(byId['try-glassblowing'].cost, 'mid', 'glassblowing: its own table lists £155 to £500 for a beginner, not over £500');
});

t('named_in (2 Jan 2027): an activity named for a place in one country is offered only there, or abroad', () => {
  const jb = byId['visit-jodrell-bank'], ksc = byId['visit-kennedy-space-center'], dl = byId['see-diwali-in-leicester'], met = byId['get-rush-tickets-at-the-met-opera'], sk = byId['tour-a-sake-brewery-in-japan'];
  assert.deepStrictEqual([jb.pcs, ksc.pcs, dl.pcs, met.pcs, sk.pcs], [['GB'], ['US'], ['GB'], ['US'], ['JPN']]);
  assert.deepStrictEqual(jb.yplaces, ['north-west']); assert.ok(jb.places.includes('WV'), 'its page keeps every place');
  const year = (C, area, where, list) => {
    const months = {}; for (let m = 1; m <= 12; m++) months['2027-' + String(m).padStart(2, '0')] = { where };
    return P.suggestYear(list, { country: C, area, interests: ['explore', 'connect', 'eat'], pace: 'most', months, start: '2027-01' }, { today: '2027-01-01', seed: 'n' });
  };
  const got = r => r.months.map(x => (x.pick || x.nearest || {}).id).filter(Boolean);
  const five = [jb, ksc, dl, met, sk];
  // a West Virginian's day trips, and an American's year anywhere in the US: never Jodrell Bank or Leicester
  for (const w of ['daytrip', 'home', 'any']) {
    assert.ok(!got(year('US', 'WV', w, five)).some(id => id === jb.id || id === dl.id), 'US ' + w);
    assert.ok(!got(year('GB', 'east-midlands', w, five)).some(id => id === ksc.id || id === met.id), 'GB ' + w);
    assert.ok(!got(year('GB', 'east', w, five)).includes(sk.id), 'sake in Japan is not close to home in the East of England');
  }
  // still offered where it is, and abroad from the other country
  assert.ok(got(year('GB', 'north-west', 'daytrip', five)).includes(jb.id));
  assert.ok(got(year('US', 'FL', 'daytrip', five)).includes(ksc.id));
  assert.ok(got(year('GB', 'london', 'abroad', five)).includes(ksc.id), 'a Brit can be offered the Kennedy Space Center abroad');
  assert.ok(got(year('US', 'TX', 'abroad', five)).includes(dl.id));
  assert.strictEqual(acts.filter(a => a.yplaces).length, 5);
});

console.log(n + ' tests passed');

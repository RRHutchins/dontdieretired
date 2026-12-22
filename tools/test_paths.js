// Tests for the long view (static/paths.js, RUNBOOK §6x row 24). Run: node tools/test_paths.js
const assert = require('assert'), P = require('../static/paths.js'); let n = 0; const t = (x, f) => { f(); n++; console.log('ok  ' + x); };
const p = { lead: 9, months: [7, 8], steps: [{ act: 'a', before: 9, why: '' }, { act: 'b', before: 3, why: '' }, { act: 'c', before: 5, why: '' }] };
t('when the goal can be: its months, short ones marked, the first with enough time chosen', () => {
  const ts = P.targets(p, '2026-12'); assert.deepStrictEqual(ts.slice(0, 3).map(x => [x.month, x.short]), [['2027-07', true], ['2027-08', true], ['2028-07', false]]);
  assert.strictEqual(P.first(p, '2026-12').month, '2028-07');
  assert.deepStrictEqual(P.targets({ lead: 7, days: ['2026-08-12', '2027-08-02', '2028-07-22'], steps: [] }, '2026-12').map(x => [x.date, x.short]), [['2027-08-02', false], ['2028-07-22', false]]);
  assert.strictEqual(P.first({ lead: 1, days: ['2020-01-01'], steps: [] }, '2026-12'), null, 'all gone by: nothing');
});
t('steps count back, move earlier into season, never into the past or past the goal', () => {
  const g = { month: '2028-07' };
  assert.deepStrictEqual(P.lay(p, g, '2026-12', {}).map(s => [s.act, s.month]), [['a', '2027-10'], ['c', '2028-02'], ['b', '2028-04']]);
  assert.strictEqual(P.lay(p, g, '2026-12', { b: [1, 2] }).find(s => s.act === 'b').month, '2028-02');
  const x = P.lay(p, { month: '2027-07' }, '2027-03', { a: [5], b: [1] }), f = k => x.find(s => s.act === k);
  assert.deepStrictEqual([f('a').month, f('a').soon, f('c').month, f('b').month], ['2027-05', true, '2027-03', ''], 'later if it must; no month when none fits');
});
t('months add across years', () => { assert.strictEqual(P.add('2026-12', 1), '2027-01'); assert.strictEqual(P.add('2027-01', -13), '2025-12'); assert.strictEqual(P.gap('2026-12', '2028-01'), 13); });
console.log(`\n${n} path tests passed`);

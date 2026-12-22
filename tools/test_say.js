// Tests for "Say it in your own words" (static/year-say.js, RUNBOOK §6x row 26). Run: node tools/test_say.js
const assert = require('assert'), S = require('../static/year-say.js'); let n = 0; const t = (x, f) => { f(); n++; console.log('ok  ' + x); };
const strip = Array.from({ length: 12 }, (_, i) => (i < 12 ? '2027-' + String(i + 1).padStart(2, '0') : '')), p = s => S.parse(s, { strip }), M = (r, k) => Object.keys(r.set.months).filter(m => k(r.set.months[m])).map(m => +m.slice(5));
t("Robin's example: visitors in May, money tight until April", () => {
  const r = p("My daughter is visiting in May and money is tight until April. I'd love to see puffins and learn to paint.");
  assert.deepStrictEqual(r.set.interests, ['explore', 'think']); assert.strictEqual(r.set.goal, 'skill');
  assert.deepStrictEqual([M(r, s => s.where === 'home'), M(r, s => s.spend === 'low')], [[5], [1, 2, 3]]);
});
t('separate clauses: each month setting where it belongs', () => {
  const r = p("My daughter's here in May, but money is tight until April. In summer we'd like to go away, nothing in December please");
  assert.deepStrictEqual(M(r, s => s.spend === 'low'), [1, 2, 3]); assert.deepStrictEqual(M(r, s => s.where === 'away'), [6, 7, 8]); assert.deepStrictEqual(M(r, s => s.off), [12]);
});
t('ranges, "from", wrap-around, "we may go" is not May', () => {
  assert.deepStrictEqual(S.when('january to march', strip), [0, 1, 2]); assert.deepStrictEqual(S.when('from october', strip), [9, 10, 11]);
  assert.deepStrictEqual(S.when('november to february', strip), [0, 1, 10, 11]); assert.strictEqual(S.when('we may go somewhere', strip), null); assert.deepStrictEqual(S.when('june and september', strip), [5, 8]);
});
t('a setting with no month is for the year; no walking takes Move out; pace', () => {
  const r = p("Cheap things only. I don't like walking or running. Something every month, and I want to meet people");
  assert.strictEqual(M(r, s => s.spend === 'low').length, 12); assert.deepStrictEqual(r.set.interests, ['connect']); assert.strictEqual(r.set.pace, 'most');
});
t('health is never used, and said so; nonsense sets nothing', () => {
  const r = p('I have a bad knee. The cat sat on the mat.'); assert.ok(r.health); assert.deepStrictEqual(r.got, []); assert.deepStrictEqual(r.missed, ['I have a bad knee', 'The cat sat on the mat']); assert.deepStrictEqual(r.set.months, {});
  assert.deepStrictEqual(p('').set, { interests: [], pace: '', goal: '', months: {} }); p('x'.repeat(5000));
});
console.log(`\n${n} say tests passed`);

// Tests for "When it's right" (static/sky.js, RUNBOOK §6x row 23). Run: node tools/test_sky.js
const assert = require('assert'), S = require('../static/sky.js'), H = 3600000;
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const ms = s => Date.parse(s + 'Z'), min = (a, b) => Math.abs(a - b) / 60000;

t('new Moon at the published solar eclipses, full Moon at the lunar ones (within 20 minutes)', () => {
  // times of greatest eclipse (NASA eclipse catalogs); conjunction in longitude is within minutes of it
  for (const e of ['2024-04-08T18:17', '2026-08-12T17:46', '2027-08-02T10:07', '2028-07-22T02:55']) assert.ok(min(S.nextPhase(0, ms(e) - 5 * 24 * H), ms(e)) < 20, e);
  for (const e of ['2025-03-14T06:59', '2025-09-07T18:12', '2028-12-31T16:52']) assert.ok(min(S.nextPhase(180, ms(e) - 5 * 24 * H), ms(e)) < 20, e);
  assert.ok(S.lit(ms('2027-08-02T10:07')) < 0.002 && S.lit(ms('2028-12-31T16:52')) > 0.998);
});
t('totality: Sun and Moon in the same place in the sky at Luxor, 2 August 2027, 82° up', () => {
  const at = ms('2027-08-02T10:05'), s = S.alt('sun', at, 25.7, 32.6), m = S.alt('moon', at, 25.7, 32.6);
  assert.ok(Math.abs(s - m) < 0.6, s + ' ' + m); assert.ok(Math.abs(s - 82) < 1.5, String(s));
});
t('sunset in London on the longest and shortest days (Royal Observatory: about 21:21 BST and 15:53 GMT)', () => {
  const set = d => { for (let x = S.noonOf(d, 0); ; x += 60000) if (S.alt('sun', x, 51.5, 0) < -0.83) return x; };
  assert.ok(min(set('2027-06-21'), ms('2027-06-21T20:21')) < 4); assert.ok(min(set('2027-12-21'), ms('2027-12-21T15:53')) < 4);
});
t('dark nights gather round new Moon, never full; UK midsummer has none to speak of in the far north', () => {
  const w = S.windows({ kind: 'stars' }, { today: '2027-01-01', lat: 51.5, lon: 0, days: 40 });
  assert.ok(w.length >= 1); const full = S.nextPhase(180, ms('2027-01-01T00:00')), f = new Date(full).toISOString().slice(0, 10);
  w.forEach(x => assert.ok(!(x.from <= f && x.to >= f), 'not across the full Moon ' + JSON.stringify(x)));
  const nw = new Date(S.nextPhase(0, ms('2027-01-02T00:00'))).toISOString().slice(0, 10); assert.ok(w.some(x => x.from <= nw && x.to >= nw));
  assert.strictEqual(S.windows({ kind: 'stars' }, { today: '2027-06-10', lat: 60.2, lon: -1.2, days: 20 }).length, 0);
  assert.strictEqual(S.windows({ kind: 'stars', months: [2] }, { today: '2027-01-01', lat: 51.5, lon: 0, days: 25 }).length, 0, 'keeps to its months');
});
t('full Moon and low tide windows sit on the right days, west of Greenwich too', () => {
  const o = { today: '2027-03-01', lat: 36.8, lon: -84.3, days: 60 }, w = S.windows({ kind: 'fullmoon' }, o);
  const f = S.nextPhase(180, ms('2027-03-01T00:00')); assert.ok(ms(w[0].from + 'T00:00') < f && f < ms(S.nextDay(w[0].to, 2) + 'T00:00'));
  assert.ok((ms(w[0].to + 'T00:00') - ms(w[0].from + 'T00:00')) / 24 / H <= 4);
  const l = S.windows({ kind: 'lowtide', max: 4 }, o); assert.strictEqual(l.length, 4, 'twice each month');
});
t('meteor nights: moonlit or dark, in order, never one gone by', () => {
  const showers = [{ id: 'per', night: '2027-08-12' }, { id: 'qua', night: '2027-01-03' }, { id: 'gem', night: '2026-12-13' }];
  const w = S.windows({ kind: 'meteors' }, { today: '2026-12-22', lat: 51.5, lon: 0, showers });
  assert.deepStrictEqual(w.map(x => x.shower), ['qua', 'per']); assert.strictEqual(w[0].why, 'dark');
});
t('the forecast decides days, and is silent past its end', () => {
  const day = '2027-05-01', noon = S.noonOf(day, 0), fc = [];
  for (let i = 0; i < 72; i++) fc.push({ t: noon - 12 * H + i * H, h: 1, cloud: i < 24 ? 10 : 90, rain: i < 24 ? 5 : 80, wind: 6 });
  const o = { today: day, lat: 51.5, lon: 0, forecast: fc };
  const d = S.windows({ kind: 'day', need: { dry: true } }, o); assert.strictEqual(d.length, 1); assert.deepStrictEqual([d[0].from, d[0].to], [day, day]);
  assert.strictEqual(S.outlook(fc, noon, noon + 2 * H, { dry: true, calm: true }), 'good');
  assert.strictEqual(S.outlook(fc, noon + 30 * H, noon + 32 * H, { dry: true }), 'poor');
  assert.strictEqual(S.outlook(fc, noon + 200 * H, noon + 202 * H, { dry: true }), '', 'no forecast: says nothing');
  assert.strictEqual(S.outlook([{ t: noon, h: 6, cloud: null, rain: 0, wind: 1 }], noon, noon + H, { clear: true }), '', 'a missing figure is not a good one');
  assert.ok(S.windows({ kind: 'day', need: { dry: true } }, { ...o, forecast: null }).season, 'no forecast: in season, no day named');
  assert.strictEqual(S.windows({ kind: 'dawn', months: [4], need: {} }, { ...o, forecast: null }).starts, '2028-04-01');
});
console.log(`\n${n} sky tests passed`);

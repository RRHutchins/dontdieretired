// Tests for the forecast endpoint (worker/src/sky.js through accounts.js, RUNBOOK §6x row 23). Nothing leaves this machine.
process.removeAllListeners('warning'); process.on('warning', w => { if (w.name !== 'ExperimentalWarning') console.warn(w); });
const assert = require('assert'), d1 = require('./d1_stub.js'), H = 3600000;
const asked = []; let answer = () => new Response('{}', { status: 500 });
globalThis.fetch = async (u, i) => { asked.push([String(u), i]); return answer(String(u)); };
const kept = new Map(); globalThis.caches = { default: { match: async k => (kept.has(k.url) ? kept.get(k.url).clone() : undefined), put: async (k, v) => { kept.set(k.url, v); } } };
(async () => {
  const W = await import('../worker/src/accounts.js'), K = await import('../worker/src/sky.js');
  let n = 0; const t = async (name, fn) => { asked.length = 0; kept.clear(); await fn(); n++; console.log('ok  ' + name); };
  const env = (o = {}) => ({ DB: d1(), SALT: 's', SITE_ORIGIN: 'https://dontdieretired.com', WEATHER_MET: '0', ...o });
  const post = async (e, b, h = {}) => { const r = await W.handle(new Request('https://api.dontdieretired.com/sky', { method: 'POST', headers: { origin: 'https://dontdieretired.com', 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.1', ...h }, body: JSON.stringify(b) }), e); return { status: r.status, d: await r.json() }; };
  const now = Math.floor(Date.now() / H) * H, at = i => new Date(now + i * H).toISOString().replace('.000Z', '+00:00');
  const GRID = 'https://api.weather.gov/gridpoints/BOU/62,60';
  const nws = u => (u.includes('/points/') ? Response.json({ properties: { forecastGridData: GRID } }) : Response.json({ properties: {
    skyCover: { values: [{ validTime: at(-2) + '/PT5H', value: 40 }, { validTime: at(3) + '/P1DT1H', value: 90 }] },
    probabilityOfPrecipitation: { values: [{ validTime: at(0) + '/PT6H', value: 20 }, { validTime: at(6) + '/PT6H', value: null }] },
    windSpeed: { uom: 'wmoUnit:km_h-1', values: [{ validTime: at(0) + '/PT12H', value: 16.09 }] } } }));
  await t('US: National Weather Service, hour by hour, place rounded, asked once and then kept', async () => {
    answer = nws; const e = env(), r = await post(e, { lat: 39.7392, lon: -104.9903 });
    assert.strictEqual(r.d.source, 'nws'); assert.strictEqual(asked[0][0], 'https://api.weather.gov/points/39.7,-105'); assert.ok(/dontdieretired/.test(asked[0][1].headers['user-agent']));
    assert.deepStrictEqual(r.d.hours[2], { t: now + 2 * H, h: 1, cloud: 40, rain: 20, wind: 10 });
    assert.deepStrictEqual([r.d.hours[27].cloud, r.d.hours[28].cloud, r.d.hours[7].rain], [90, null, null], 'nothing filled in where they say nothing');
    await post(e, { lat: 39.71, lon: -105.02 }); assert.strictEqual(asked.length, 2, 'the same rounded place is not asked again');
  });
  await t('elsewhere: nothing is asked until MET Norway is switched on; then their waiting rule is kept', async () => {
    assert.deepStrictEqual((await post(env(), { lat: 51.5, lon: -0.1 })).d, { ok: true, source: null }); assert.strictEqual(asked.length, 0);
    answer = () => new Response(JSON.stringify({ properties: { timeseries: [
      { time: at(0), data: { instant: { details: { cloud_area_fraction: 12.4, wind_speed: 4 } }, next_1_hours: { details: { precipitation_amount: 0 } } } },
      { time: at(1), data: { instant: { details: { cloud_area_fraction: 80, wind_speed: 9 } }, next_6_hours: { details: { probability_of_precipitation: 55 } } } }] } }), { headers: { expires: new Date(Date.now() + 600000).toUTCString() } });
    const r = await post(env({ WEATHER_MET: '1' }), { lat: 51.5, lon: -0.1 });
    assert.strictEqual(asked[0][0], 'https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=51.5&lon=-0.1');
    assert.deepStrictEqual(r.d.hours, [{ t: now, h: 1, cloud: 12, rain: 10, wind: 9 }, { t: now + H, h: 6, cloud: 80, rain: 55, wind: 20 }]);
    assert.ok(/max-age=10800/.test([...kept.values()][0].headers.get('cache-control')));
  });
  await t('bad places, other sites, a weather service that is down, and too many requests', async () => {
    const e = env(); for (const b of [{}, { lat: '51', lon: 0 }, { lat: 91, lon: 0 }, { lat: NaN, lon: 0 }]) assert.strictEqual((await post(e, b)).status, 400);
    assert.strictEqual((await post(e, { lat: 40, lon: -100 }, { origin: 'https://evil.example' })).status, 403);
    answer = () => new Response('x', { status: 503 }); assert.strictEqual((await post(e, { lat: 40, lon: -100 })).status, 502); assert.strictEqual(kept.size, 0, 'a failure is not kept');
    answer = u => (u.includes('/points/') ? Response.json({ properties: { forecastGridData: 'https://evil.example/x' } }) : Response.json({})); asked.length = 0;
    assert.strictEqual((await post(e, { lat: 40, lon: -100 })).d.source, null); assert.strictEqual(asked.length, 1, 'only their own address is followed');
    let r; for (let i = 0; i < 60; i++) r = await post(e, { lat: 40, lon: -100 }); assert.strictEqual(r.status, 429);
  });
  await t('span(): their way of writing hours', () => { assert.deepStrictEqual(K.span('2026-12-22T06:00:00+00:00/P1DT6H'), [Date.parse('2026-12-22T06:00Z'), 30]); assert.strictEqual(K.span('x'), null); });
  console.log(`\n${n} weather tests passed`);
})().catch(e => { console.error(e); process.exit(1); });

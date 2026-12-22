// When it's right (RUNBOOK §6x row 23; Robin, 22 Dec 2026: no cost): the forecast for a place, for static/sky.js.
//   US: the National Weather Service (api.weather.gov): "open data, free to use for any purpose".
//   Elsewhere: MET Norway (api.met.no, CC BY 4.0, commercial use allowed), only with WEATHER_MET = "1". Its terms say a
//   person in authority must read and accept them first, so Robin sets the repository variable PLUS_WEATHER to "met".
// No account, no cookie. The place comes in the body, never in an address, rounded here to 0.1° (about 7 miles) whatever
// the page sent, and is kept only as the key of a cached forecast, with nothing about who asked.
const UA = 'dontdieretired.com/1.0 (hello@dontdieretired.com)';
const LIMIT_NET_HOUR = 60, LIMIT_ALL_HOUR = 3000, HOURS = 168, HOUR = 3600000;
const round = v => Math.round(v * 10) / 10 || 0;   // never -0

async function ask(url) {
  const c = AbortSignal.timeout ? { signal: AbortSignal.timeout(8000) } : {};
  const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/geo+json, application/json' }, ...c });
  return r.status === 404 ? null : r.ok ? { d: await r.json(), expires: Date.parse(r.headers.get('expires') || '') } : Promise.reject(new Error('weather ' + r.status));
}
// "2026-12-22T06:00:00+00:00/PT3H" → [start ms, hours]
export function span(v) {
  const m = /^(.+?)\/P(?:(\d+)D)?(?:T(?:(\d+)H)?)?$/.exec(v || ''); if (!m) return null;
  const t = Date.parse(m[1]), h = (+m[2] || 0) * 24 + (+m[3] || 0); return Number.isFinite(t) && h ? [t, h] : null;
}
export function fromNws(p, now) {
  const start = Math.floor(now / HOUR) * HOUR, out = Array.from({ length: HOURS }, (_, i) => ({ t: start + i * HOUR, h: 1, cloud: null, rain: null, wind: null }));
  const put = (series, key, f) => ((series && series.values) || []).forEach(x => {
    const s = span(x.validTime); if (!s || !Number.isFinite(x.value)) return;
    for (let i = 0; i < s[1]; i++) { const o = out[(s[0] + i * HOUR - start) / HOUR]; if (o) o[key] = Math.round(f(x.value)); }
  });
  put(p.skyCover, 'cloud', v => v); put(p.probabilityOfPrecipitation, 'rain', v => v);
  put(p.windSpeed, 'wind', v => (/m_s/.test(p.windSpeed.uom || '') ? v * 2.23694 : v * 0.621371));
  return out;
}
export function fromMet(d, now) {
  const ts = (d.properties && d.properties.timeseries) || [], end = now + HOURS * HOUR;
  return ts.map((x, i) => {
    const t = Date.parse(x.time), a = (x.data.instant || {}).details || {}, n = x.data.next_1_hours || x.data.next_6_hours, q = (n && n.details) || {};
    const h = ts[i + 1] ? Math.min(6, (Date.parse(ts[i + 1].time) - t) / HOUR) : x.data.next_1_hours ? 1 : 6;
    // a chance of rain where they give one; else any rain at all in the forecast counts as likely rain
    const rain = Number.isFinite(q.probability_of_precipitation) ? q.probability_of_precipitation : Number.isFinite(q.precipitation_amount) ? (q.precipitation_amount >= 0.1 ? 70 : 10) : null;
    return { t, h, cloud: Number.isFinite(a.cloud_area_fraction) ? Math.round(a.cloud_area_fraction) : null, rain, wind: Number.isFinite(a.wind_speed) ? Math.round(a.wind_speed * 2.23694) : null };
  }).filter(x => x.t + x.h * HOUR > now && x.t < end);
}
const inUS = (la, lo) => (la > 24 && la < 50 && lo > -125.5 && lo < -66) || (la > 51 && la < 72 && lo > -180 && lo < -129) || (la > 18 && la < 23 && lo > -161 && lo < -154);

// POST /sky {lat, lon} → { ok, source: 'nws' | 'met' | null, at, hours: [{ t, h, cloud, rain, wind }] }
export async function sky(env, req, body, h) {
  const la = body.lat, lo = body.lon;
  if (typeof la !== 'number' || typeof lo !== 'number' || !(Math.abs(la) <= 90) || !(Math.abs(lo) <= 180)) return h.json(env, { error: 'place' }, 400);
  const lat = round(la), lon = round(lo), us = inUS(lat, lon), met = env.WEATHER_MET === '1';
  if (!us && !met) return h.json(env, { ok: true, source: null });
  if (await h.over(env, 'sky', h.netKey(req.headers.get('cf-connecting-ip')), LIMIT_NET_HOUR)) return h.json(env, { error: 'slow down' }, 429);
  const cache = globalThis.caches && caches.default, key = new Request(`https://api.dontdieretired.com/_sky/${met ? 'm' : 'n'}/${lat},${lon}`);
  const hit = cache && (await cache.match(key));
  if (hit) return h.json(env, await hit.json());
  if (await h.over(env, 'sky-all', '', LIMIT_ALL_HOUR)) return h.json(env, { error: 'busy' }, 503);
  const now = Date.now(); let out = { ok: true, source: null }, keep = 3600;
  try {
    const p = us ? await ask(`https://api.weather.gov/points/${lat},${lon}`) : null, grid = p && p.d.properties && p.d.properties.forecastGridData;
    if (grid && /^https:\/\/api\.weather\.gov\/gridpoints\//.test(grid)) {
      const g = await ask(grid); if (g) out = { ok: true, source: 'nws', at: now, hours: fromNws(g.d.properties, now) };
    } else if (met) {
      const m = await ask(`https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${lat}&lon=${lon}`);
      // their rule: never ask again before Expires, and at least three hours outside the Nordic countries
      if (m) { out = { ok: true, source: 'met', at: now, hours: fromMet(m.d, now) }; keep = Math.max(3 * 3600, Math.ceil((m.expires - now) / 1000) || 0); }
    }
  } catch (e) { return h.json(env, { error: 'weather' }, 502); }
  if (cache) await cache.put(key, new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${keep}` } }));
  return h.json(env, out);
}

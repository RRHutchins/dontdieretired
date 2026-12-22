/* When it's right (RUNBOOK §6x row 23; Robin, 22 Dec 2026: "Don't add cost… use a different source"). PURE, no network.
   Works out, for one place, the next times that suit an activity which has no date of its own: a dark night without the
   Moon, a full Moon, a meteor shower's peak, the lower low tides around new and full Moon, or a day in its season. The
   Sun and Moon come from the standard low-precision formulas (Meeus, Astronomical Algorithms: about 0.3° for the Moon,
   plenty for "is it up" and "how bright"), so nothing is bought or fetched. A forecast, where there is one, is handed in.
   What it never does: say that anything is safe, or that something will be seen. Recipes: content/right.yaml.
   Tested by tools/test_sky.js against published new and full Moons and eclipses. */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.DDRSky = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const R = Math.PI / 180, DAY = 86400000, HOUR = 3600000;
  const sin = d => Math.sin(d * R), cos = d => Math.cos(d * R), norm = d => ((d % 360) + 360) % 360;
  const T = ms => (ms / DAY + 2440587.5 - 2451545) / 36525;
  function sun(ms) {
    const t = T(ms), M = 357.52911 + 35999.05029 * t;
    return { lon: norm(280.46646 + 36000.76983 * t + (1.914602 - 0.004817 * t) * sin(M) + 0.019993 * sin(2 * M) + 0.000289 * sin(3 * M) - 0.00569), lat: 0 };
  }
  function moon(ms) {
    const t = T(ms), L = 218.3164477 + 481267.88123421 * t, D = 297.8501921 + 445267.1114034 * t, M = 357.5291092 + 35999.0502909 * t,
      N = 134.9633964 + 477198.8675055 * t, F = 93.272095 + 483202.0175233 * t;
    const lon = L + 6.288774 * sin(N) + 1.274027 * sin(2 * D - N) + 0.658314 * sin(2 * D) + 0.213618 * sin(2 * N) - 0.185116 * sin(M) - 0.114332 * sin(2 * F)
      + 0.058793 * sin(2 * D - 2 * N) + 0.057066 * sin(2 * D - M - N) + 0.053322 * sin(2 * D + N) + 0.045758 * sin(2 * D - M) - 0.040923 * sin(M - N) - 0.03472 * sin(D) - 0.030383 * sin(M + N);
    const lat = 5.128122 * sin(F) + 0.280602 * sin(N + F) + 0.277693 * sin(N - F) + 0.173237 * sin(2 * D - F) + 0.055413 * sin(2 * D - N + F) + 0.046271 * sin(2 * D - N - F);
    return { lon: norm(lon), lat };
  }
  // height above the horizon, in degrees (the Moon's is lowered by its parallax, as seen from the ground)
  function alt(body, ms, lat, lon) {
    const p = body === 'moon' ? moon(ms) : sun(ms), t = T(ms), e = 23.439291 - 0.0130042 * t;
    const x = cos(p.lat) * cos(p.lon), y = cos(e) * cos(p.lat) * sin(p.lon) - sin(e) * sin(p.lat), z = sin(e) * cos(p.lat) * sin(p.lon) + cos(e) * sin(p.lat);
    const ra = Math.atan2(y, x) / R, dec = Math.asin(z) / R, sid = 280.46061837 + 360.98564736629 * (t * 36525) + lon, H = sid - ra;
    const a = Math.asin(sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(H)) / R;
    return body === 'moon' ? a - 0.95 * cos(a) : a;
  }
  const elong = ms => norm(moon(ms).lon - sun(ms).lon);                 // 0 new, 90 first quarter, 180 full
  const lit = ms => { const m = moon(ms), s = sun(ms); return (1 - cos(m.lat) * cos(m.lon - s.lon)) / 2; };   // 0 to 1
  // the next time the Moon reaches `phase` (0 new, 180 full) at or after ms, to about a minute
  function nextPhase(phase, ms) {
    let gap = norm(phase - elong(ms)), a = ms + gap / 12.190749 * DAY;
    for (let i = 0; i < 6; i++) { let d = norm(phase - elong(a)); if (d > 180) d -= 360; a += d / 12.190749 * DAY; }
    return a < ms - HOUR ? nextPhase(phase, ms + 2 * DAY) : a;
  }

  /* One night at a place: `noon` is midday there (ms). DARK is the Sun 12° or more below the horizon: a UK June never gets
     darker than that, and the brighter stars are out. → { dark: [from, to] | null, clear: [from, to] | null (the longest
     dark stretch with the Moon down or a thin crescent), lit } */
  const DARK = -12, THIN = 0.12, STEP = 15 * 60000;
  function night(noon, lat, lon) {
    const runs = { dark: [], clear: [] }, thin = lit(noon + DAY / 2) <= THIN;
    const add = (k, on, t) => { const r = runs[k], l = r[r.length - 1]; if (on) { if (l && l[1] === t - STEP) l[1] = t; else r.push([t, t]); } };
    for (let t = noon; t < noon + DAY; t += STEP) {
      const d = alt('sun', t, lat, lon) < DARK;
      add('dark', d, t); add('clear', d && (thin || alt('moon', t, lat, lon) < 0), t);
    }
    const best = k => runs[k].reduce((b, r) => (!b || r[1] - r[0] > b[1] - b[0] ? r : b), null);
    return { dark: best('dark'), clear: best('clear'), lit: lit(noon + DAY / 2) };
  }

  const pad = n => String(n).padStart(2, '0');
  const isoDay = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  /* noonOf(day, lon): the UTC time of midday at that longitude on a calendar day (YYYY-MM-DD): near enough to local noon to
     split one night from the next anywhere */
  const noonOf = (day, lon) => Date.parse(day + 'T12:00:00Z') - lon / 15 * HOUR;
  const nextDay = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);

  /* What the forecast says about a stretch of time, for a need. fc = [{ t (ms, start), h (hours), cloud %, rain % (chance),
     wind (mph) }]. → 'good' | 'mixed' | 'poor' | '' (no forecast that far ahead, or none at all). These limits are ours. */
  function outlook(fc, from, to, need) {
    const xs = (fc || []).filter(f => f.t < to && f.t + f.h * HOUR > from);
    if (!xs.length || xs[0].t > from + 2 * HOUR || xs[xs.length - 1].t + xs[xs.length - 1].h * HOUR < to - 2 * HOUR) return '';
    const mean = k => { const v = xs.map(f => f[k]).filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const max = k => { const v = xs.map(f => f[k]).filter(Number.isFinite); return v.length ? Math.max(...v) : null; };
    const grade = [];   // 0 good, 1 mixed, 2 poor
    if (need.clear) { const c = mean('cloud'); if (c == null) return ''; grade.push(c <= 35 ? 0 : c <= 65 ? 1 : 2); }
    if (need.dry) { const r = max('rain'); if (r == null) return ''; grade.push(r <= 25 ? 0 : r <= 50 ? 1 : 2); }
    if (need.calm) { const w = max('wind'); if (w == null) return ''; grade.push(w <= 12 ? 0 : w <= 20 ? 1 : 2); }
    if (need.breeze) { const w = mean('wind'); if (w == null) return ''; grade.push(w >= 7 && w <= 18 ? 0 : w >= 5 && w <= 24 ? 1 : 2); }
    return grade.length ? ['good', 'mixed', 'poor'][Math.max(...grade)] : '';
  }

  /* windows(recipe, { today, lat, lon, showers, forecast, days }) → the next stretches of days that suit, soonest first:
     [{ from, to, when: [ms, ms] | null, why, lit, shower, outlook: { day: 'good'… } }]   (from and to are days, YYYY-MM-DD;
     a night belongs to the day it begins on; `when` is the best stretch of the first one)
     recipe: { kind, months, need }, kind: stars | meteors | fullmoon | lowtide | day | dusk | dawn */
  function windows(recipe, o) {
    const days = o.days || 60, n = recipe.max || 3, lat = o.lat, lon = o.lon, out = [], need = recipe.need || {};
    const inSeason = d => !recipe.months || !recipe.months.length || recipe.months.includes(+d.slice(5, 7));
    const fine = (d, a, b) => outlook(o.forecast, a, b, need);
    const push = (d, why, when, extra) => {
      const l = out[out.length - 1], g = when ? fine(d, when[0], when[1]) : '';
      if (l && nextDay(l.to, 1) === d && l.shower === (extra || {}).shower) { l.to = d; if (g) l.outlook[d] = g; return; }
      out.push(Object.assign({ from: d, to: d, when: when || null, why, outlook: g ? { [d]: g } : {} }, extra));
    };
    if (recipe.kind === 'meteors') {
      (o.showers || []).filter(s => s.night >= o.today).sort((a, b) => (a.night < b.night ? -1 : 1)).slice(0, n).forEach(s => {
        const x = night(noonOf(s.night, lon), lat, lon);
        push(s.night, x.clear && x.clear[1] - x.clear[0] >= 2 * HOUR ? 'dark' : 'moonlit', x.clear && x.clear[1] - x.clear[0] >= 2 * HOUR ? x.clear : x.dark, { lit: x.lit, shower: s.id });
      });
      return out;
    }
    const near = (phase, d) => {   // days from the nearest new (0) or full (180) Moon, at midnight that evening
      const at = noonOf(d, lon) + DAY / 2, p = nextPhase(phase, at - 14 * DAY), q = nextPhase(phase, p + 20 * DAY);
      return Math.abs(p - at) < Math.abs(q - at) ? (at - p) / DAY : (at - q) / DAY;
    };
    for (let i = 0; i < days; i++) {
      const d = nextDay(o.today, i); if (!inSeason(d)) continue;
      const noon = noonOf(d, lon);
      if (recipe.kind === 'stars') {
        const x = night(noon, lat, lon);
        if (x.clear && x.clear[1] - x.clear[0] >= 2 * HOUR && x.clear[0] < noon + 11.5 * HOUR) push(d, 'dark', x.clear, { lit: x.lit });
      } else if (recipe.kind === 'fullmoon') {
        if (Math.abs(near(180, d)) <= 2.2) { const x = night(noon, lat, lon); if (x.dark) push(d, 'full', x.dark, { lit: x.lit }); }
      } else if (recipe.kind === 'lowtide') {
        const a = near(180, d), b = near(0, d), k = Math.abs(a) < Math.abs(b) ? a : b;
        if (k >= -0.5 && k <= 2.5) push(d, 'tide', [noon - 4 * HOUR, noon + 4 * HOUR]);
      } else {   // a part of a day in its season: only worth naming days when there is a forecast to choose by
        const rise = up => { for (let t = noon + (up ? -DAY / 2 : 0); t < noon + (up ? 0 : DAY / 2); t += 5 * 60000) if ((alt('sun', t, lat, lon) > -0.83) === up) return t; return null; };
        const s = recipe.kind === 'dusk' ? rise(false) : recipe.kind === 'dawn' ? rise(true) : 0;
        if (s === null) continue;
        const span = recipe.kind === 'dusk' ? [s - HOUR, s + HOUR] : recipe.kind === 'dawn' ? [s - 1.5 * HOUR, s + HOUR] : [noon - 2 * HOUR, noon + 4 * HOUR];
        const g = fine(d, span[0], span[1]);
        if (g === 'good') push(d, 'weather', span);
        else if (!g && !out.length && i === 0) { out.season = true; out.span = span; }
        if (!g && i > 0) break;   // past the end of the forecast
      }
      if (out.length > n) { out.length = n; break; }
    }
    if (!out.length && !out.season) {   // out of season: when it starts
      for (let i = 1; i < 366; i++) { const d = nextDay(o.today, i); if (inSeason(d)) { if (!inSeason(o.today)) out.starts = d; break; } }
    }
    return out;
  }
  return { sun, moon, alt, lit, elong, nextPhase, night, noonOf, nextDay, isoDay, outlook, windows };
});

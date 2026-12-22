/* When it's right (RUNBOOK §6x row 23): the page /when-its-right/ and the section of the same name on My year. The dates
   come from DDRSky.windows() (static/sky.js, pure, tested); the activities and what they wait for from /planner/right.json
   (content/right.yaml). The reader's place (a town, or their location rounded to 0.1°) is kept in this browser only; the
   accounts Worker is sent the rounded position to fetch a forecast, never a cookie. Saving is DDRList.add(), as everywhere. */
(function () {
  const S = window.DDRSky, L = window.DDRList, root = document.querySelector('[data-rt]');
  if (!S || !root) return;
  const $ = s => root.querySelector(s), page = root.dataset.rt === 'page', API = (root.dataset.api || '').replace(/\/$/, '');
  const KEY = 'ddr_place', now = new Date(), today = S.isoDay(now);
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const at = d => new Date(d + 'T12:00:00Z');
  const day = d => { const x = at(d); return DAYS[x.getUTCDay()] + ' ' + x.getUTCDate() + ' ' + MON[x.getUTCMonth()] + (d.slice(0, 4) !== today.slice(0, 4) && +d.slice(5, 7) > 2 ? ' ' + d.slice(0, 4) : ''); };
  const range = w => (w.from === w.to ? day(w.from) : day(w.from) + ' to ' + day(w.to));
  const el = (t, a, ...k) => { const e = document.createElement(t); for (const n in a || {}) { if (n === 'text') e.textContent = a[n]; else e.setAttribute(n, a[n]); } k.forEach(c => c && e.append(c)); return e; };
  const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } })();
  let D = null, place = null, fc = null, src = null;
  try { const p = JSON.parse(localStorage.getItem(KEY) || 'null'); if (p && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180) place = { lat: +p.lat, lon: +p.lon, name: String(p.name || '').slice(0, 40) }; } catch (e) { /* none kept */ }
  const say = t => { $('[data-rt-say]').textContent = t || ''; };

  function towns() {
    const sel = $('[data-rt-town]'), first = /^Europe\/|^GB/.test(tz) ? 'GB' : /^(America\/(Toronto|Vancouver|Edmonton|Winnipeg|Halifax|St_Johns|Regina))/.test(tz) ? 'CA' : /^America\/|^Pacific\/Hon/.test(tz) ? 'US' : 'GB';
    const names = { GB: 'UK', US: 'US', CA: 'Canada' };
    [first].concat(Object.keys(D.places).filter(k => k !== first)).forEach(k => sel.append(el('optgroup', { label: names[k] || k }, ...D.places[k].map(t => el('option', { value: t[1] + ',' + t[2], text: t[0] })))));
    if (place) { const v = place.lat + ',' + place.lon, o = [...sel.options].find(x => x.value === v && x.textContent === place.name); if (o) o.selected = true; else { sel.options[0].textContent = place.name || 'My location'; } }
  }
  function setPlace(p) { place = p; fc = null; src = null; try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) { /* this visit only */ } draw(); forecast(); }

  async function forecast() {
    if (!API || !place) return;
    const p = place;
    try {
      const r = await fetch(API + '/sky', { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lat: p.lat, lon: p.lon }) });
      const d = r.ok ? await r.json() : null;
      if (p !== place || !d || !d.source) return;
      fc = d.hours; src = d.source; draw();
    } catch (e) { /* the dates stand without a forecast */ }
  }

  const shower = id => (D.showers.list.find(s => s.id === id) || {}).name || '';
  const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const near = t => clock(Math.round(t / 900000) * 900000);
  const okDays = w => Object.keys(w.outlook).filter(d => w.outlook[d] === 'good').sort();
  function best(r, w) {   // the day to offer: one the forecast likes, else the darkest or middle of the run
    const g = okDays(w); if (g.length) return g[0];
    if (r.kind !== 'stars' && r.kind !== 'fullmoon') return w.from;
    let b = w.from, bs = Infinity; for (let d = w.from; d <= w.to; d = S.nextDay(d, 1)) { const l = S.lit(Date.parse(d + 'T23:00:00Z')), v = r.kind === 'stars' ? l : -l; if (v < bs - 1e-9) { bs = v; b = d; } } return b;
  }
  function look(r) {
    const spot = r.at || place, own = !r.at;
    const ws = S.windows(r, { today, lat: spot.lat, lon: spot.lon, showers: D.showers.list, forecast: own ? fc : null, days: 75 });
    return { r, ws, spot };
  }
  // times only where this device's clock can be the place's clock (within about three hours of it by the Sun)
  const sameClock = spot => Math.abs(-new Date().getTimezoneOffset() / 60 - spot.lon / 15) < 3;
  const far = r => !!r.at && !!place && (Math.abs(r.at.lon - place.lon) > 20 || Math.abs(r.at.lat - place.lat) > 15);
  function line(r, w, spot) {
    const li = el('li', {}), g = okDays(w), poor = Object.keys(w.outlook).filter(d => w.outlook[d] === 'poor');
    li.append(el('strong', { text: (w.shower ? shower(w.shower) + ': night of ' : '') + range(w) }));
    let t = '';
    if (r.kind === 'stars') t = 'No Moon ' + (w.from === w.to ? 'for a good part of the dark' : 'for at least two hours each night') + (w.when && sameClock(spot) ? '; on the first, from about ' + near(w.when[0]) : '') + '.';
    if (r.kind === 'meteors') t = w.why === 'dark' ? 'The Moon is out of the way for part of the night' + (w.when && sameClock(spot) ? ', from about ' + near(w.when[0]) + ' to ' + near(w.when[1]) : '') + '.' : 'A bright Moon will hide the fainter ones.';
    if (r.kind === 'fullmoon') t = 'Around the full Moon.';
    if (r.kind === 'lowtide') t = 'Around ' + (S.lit(Date.parse(w.from + 'T12:00:00Z')) > 0.5 ? 'full' : 'new') + ' Moon, when low tides are at their lowest.';
    if (w.why === 'weather') t = 'The forecast looks good' + (r.kind === 'day' || !sameClock(spot) ? '' : ', around ' + near((w.when[0] + w.when[1]) / 2)) + '.';
    else if (g.length) t += ' Forecast looks good on ' + g.map(day).join(', ') + '.';
    else if (poor.length && poor.length === Object.keys(w.outlook).length) t += ' The forecast is poor so far.';
    li.append(' ' + t); return li;
  }
  function card(x) {
    const { r, ws, spot } = x, li = el('li', { class: 'rt-card', 'data-cat': r.category });
    li.append(el('h3', { class: 'h4' }, el('a', { href: '/list/' + r.id + '/', text: r.title })));
    li.append(el('p', { class: 'meta', text: 'Waits for ' + r.wait + (r.at ? ' (nights for ' + r.at.name + ')' : '') + '.' }));
    if (ws.length) {   // meteor showers each have their own words; otherwise the next one in full and the rest as days
      const all = r.kind === 'meteors' ? ws : ws.slice(0, 1), rest = ws.slice(all.length);
      li.append(el('ul', { class: 'rt-when' }, ...all.map(w => line(r, w, spot))));
      if (rest.length) li.append(el('p', { class: 'meta', text: 'Then ' + rest.map(range).join('; ') + '.' }));
    }
    else if (ws.season) { const n = r.need || {}; li.append(el('p', { text: (r.months ? 'In season now. ' : '') + (fc ? 'Nothing in the forecast stands out yet: worth another look in a day or two.' : 'Pick a ' + [n.dry && 'dry', n.calm && 'still'].filter(Boolean).join(', ') + ' one from your local forecast.') })); }
    else if (ws.starts) li.append(el('p', { text: 'Comes round again from ' + MON[+ws.starts.slice(5, 7) - 1] + (ws.starts.slice(0, 4) !== today.slice(0, 4) ? ' ' + ws.starts.slice(0, 4) : '') + '.' }));
    else li.append(el('p', { text: r.kind === 'stars' ? 'No properly dark, moonless night in the next few weeks here.' : 'Nothing stands out in the forecast yet: worth another look in a day or two.' }));
    li.append(el('p', { class: 'meta', text: r.tip }));
    if (r.tide_note) li.append(el('p', { class: 'rt-safe', text: r.safety }));
    const acts = el('p', { class: 'pl-acts' });
    if (ws.length) { const d = best(r, ws[0]); acts.append(el('a', { class: 'btn btn-small', href: '/list/' + r.id + '/?on=' + d + '&from=right#plan', text: 'Plan it for ' + day(d) })); }
    if (L && page) {
      const it = L.get(r.id), b = el('button', { type: 'button', class: 'btn btn-small btn-ghost', text: it ? 'Saved: see it in My year' : 'Save for later' });
      if (it) b.disabled = true; else b.addEventListener('click', () => { L.add(r.id); draw(); say(r.title + ' is saved. My year shows when it next looks right.'); const h = root.querySelector('[href="/list/' + r.id + '/"]'); if (h) h.focus(); });
      acts.append(b);
    }
    if (acts.childNodes.length) li.append(acts);
    return li;
  }
  const first = x => (x.ws.length ? x.ws[0].from : x.ws.season ? S.nextDay(today, 8) : x.ws.starts || '9');
  function draw() {
    if (!D) return;
    let rs = D.activities;
    if (!page) {
      const want = new Set(L ? L.live(L.load()).filter(it => it.cid && !it.date && !it.month && it.status !== 'done').map(it => it.cid) : []);
      rs = rs.filter(r => want.has(r.id)); root.hidden = !rs.length; if (!rs.length) return;
    }
    const list = $('[data-rt-list]');
    if (!place && page) return;   // the plain cards stay until a place is chosen
    const xs = rs.filter(r => place || r.at || r.kind === 'meteors' || r.kind === 'lowtide').map(r => look(place || r.at ? r : Object.assign({}, r, { at: /^Europe/.test(tz) ? { lat: 52, lon: -1.5, name: 'central England' } : { lat: 39, lon: -95, name: 'the middle of the US' } })))
      .sort((a, b) => far(a.r) - far(b.r) || (first(a) < first(b) ? -1 : first(a) > first(b) ? 1 : 0));
    const week = S.nextDay(today, 7), soon = page ? xs.filter(x => x.ws.length && x.ws[0].from <= week && !far(x.r)) : [];
    if (page) { $('[data-rt-soon-wrap]').hidden = !soon.length; $('[data-rt-soon]').replaceChildren(...soon.map(card)); $('[data-rt-next-h]').textContent = 'Coming up'; }
    list.replaceChildren(...xs.filter(x => !soon.includes(x)).map(card));
    const q = $('[data-rt-src]'); q.textContent = '';
    if (src === 'nws') q.append('Forecast: ', el('a', { href: 'https://www.weather.gov/', rel: 'noopener', target: '_blank', text: 'US National Weather Service' }), '. Times are in your device’s time zone, and left out for places far from it.');
    else if (src === 'met') q.append('Forecast: ', el('a', { href: 'https://www.met.no/en', rel: 'noopener', target: '_blank', text: 'MET Norway' }), ' (', el('a', { href: 'https://creativecommons.org/licenses/by/4.0/', rel: 'noopener', target: '_blank', text: 'CC BY 4.0' }), '), judged by our own limits. Times are in your device’s time zone, and left out for places far from it.');
    else if (place) q.append('Times are in your device’s time zone. No forecast is included for this place: check your local one before you go.');
  }

  root.addEventListener('submit', e => { if (e.target.matches('[data-rt-place]')) e.preventDefault(); });
  $('[data-rt-town]').addEventListener('change', e => { const o = e.target.selectedOptions[0]; if (!o || !o.value) return; const v = o.value.split(','); setPlace({ lat: +v[0], lon: +v[1], name: o.textContent }); say('Showing what is coming up near ' + o.textContent + '.'); });
  const here = $('[data-rt-here]'); if (!navigator.geolocation) here.hidden = true;
  here.addEventListener('click', () => { say('Finding you…'); navigator.geolocation.getCurrentPosition(p => { const r = v => Math.round(v * 10) / 10; const s = $('[data-rt-town]'); s.value = ''; s.options[0].textContent = 'My location'; setPlace({ lat: r(p.coords.latitude), lon: r(p.coords.longitude), name: 'My location' }); say('Showing what is coming up near you.'); }, () => say('Your browser did not share a location. Choose the nearest town instead.'), { maximumAge: 3600000, timeout: 15000 }); });
  if (L && !page) document.addEventListener('click', () => setTimeout(draw, 60));   // something saved, dated or removed further up My year
  if (L) { window.addEventListener('storage', e => { if (e.key === L.KEY) draw(); }); }
  fetch('/planner/right.json').then(r => (r.ok ? r.json() : Promise.reject())).then(d => { D = d; towns(); draw(); forecast(); }).catch(() => { if (page) say('The dates could not load just now. Reload the page to try again.'); });
})();

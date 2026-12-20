/* Fifty at Fifty (RUNBOOK §6h): the catalogue page, the reader's own list, and the challenge pages.
   The list itself is read and written ONLY through DDRList (static/list-store.js).
   Nothing here leaves the browser except anonymous Plausible events (never a note or an own-challenge title). */
(function () {
  const L = window.DDRList; if (!L) return;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const track = (name, props) => { if (window.plausible) window.plausible(name, { props }); };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STATUS = { want: 'Want to', planned: 'Planned', doing: 'Doing', done: 'Done' };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const monthName = m => MONTHS[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4);   // "2027-06" → "June 2027" (My year plans)
  const shortDate = d => new Date(d + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });   // "14 Aug 2027"
  const count = () => { const l = L.live(L.load()); return { n: l.length, done: l.filter(i => i.status === 'done').length }; };
  // In My year (Planner Plus interface day, RUNBOOK §6t row 24a): anything with a date or a month shows in My year
  const inYear = it => !!(it && (it.date || it.month));
  const whenText = it => (it.date ? shortDate(it.date) + (it.until ? ' to ' + shortDate(it.until) : '') : monthName(it.month));
  const yearHref = it => '/my-year/#' + (it.date || it.month);

  /* ---------- "Save for later" buttons (catalogue cards, challenge pages, invite line) ----------
     Two choices everywhere an activity has buttons (Robin, 21 Nov 2026, RUNBOOK §6t row 24a): "Add to my year" (a link
     to the plan box: a date and a step-by-step plan) and "Save for later" (data-fl-add: on the list with no date, what
     "Add to my list" did). Once the activity has a date or month, both give way to "In my year: <date> · See it". */
  // Removing (20 Nov 2026, Robin: "I added an activity to my list and now can't remove it"). Every "Add to my list"
  // button outside the invite line gets a "Remove" beside it while the activity is on the list; a removal can be undone.
  let undoSnap = null, undoTimer = 0;
  const say = (() => { let el = null; return t => { if (!el) { el = document.createElement('p'); el.className = 'sr-only'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.appendChild(el); } el.textContent = ''; setTimeout(() => { el.textContent = t; }, 50); }; })();
  function paintAdds() {
    $$('[data-fl-add]').forEach(b => {
      const id = b.dataset.flAdd, on = L.has(id);
      b.setAttribute('aria-pressed', String(on));
      b.textContent = on ? 'Saved ✓' : 'Save for later';
      if (b.closest('[data-fl-invited]')) return;
      let r = b.parentNode.classList.contains('fl-addrow') ? $('[data-fl-unadd]', b.parentNode) : null;
      if (!r) {
        const row = document.createElement('span'); row.className = 'fl-addrow';
        b.parentNode.insertBefore(row, b); row.appendChild(b);
        r = document.createElement('button'); r.type = 'button'; r.className = 'chip fl-unadd'; r.dataset.flUnadd = id;
        row.appendChild(r);
      }
      const undo = !on && !!undoSnap && undoSnap.id === id;
      r.hidden = !on && !undo;
      r.textContent = undo ? 'Undo' : 'Remove';
      r.setAttribute('aria-label', undo ? 'Undo: put it back on my list' : 'Remove from my list');
      r.dataset.undo = undo ? '1' : '';
    });
    const ml = $('[data-fl-minelink]'), pg = $('[data-fl-challenge]');
    if (ml && pg) { const it = L.get(pg.dataset.flChallenge); ml.hidden = !it || inYear(it); }
    paintYear(); if (window.DDRNavYear) window.DDRNavYear();
    const c = count();
    $$('[data-fl-n]').forEach(e => { e.textContent = c.n ? '(' + c.n + ')' : ''; });
  }
  // Cards: the "Add to my year" chip becomes one "In my year: <date> · See it" link, and Save for later steps aside.
  // The activity page: the two choices give way to the "In my year" line (data-fl-inyear) with a link to the plan.
  function paintYear() {
    const byId = {}; L.live(L.load()).forEach(it => { byId[it.id] = it; });   // one read for every card on the page
    $$('[data-fl-year]').forEach(a => {
      const id = a.dataset.flYear, it = byId[id], on = inYear(it), acts = a.closest('.fl-cardacts');
      a.classList.toggle('is-planned', on);
      if (on) { a.href = yearHref(it); a.innerHTML = 'In my year: ' + esc(whenText(it)) + ' · <span class="fl-see">See it<span class="sr-only"> in My year</span></span>'; }
      else { a.href = '/list/' + encodeURIComponent(id) + '/#plan'; a.textContent = 'Add to my year'; }
      if (acts) $$('[data-fl-add]', acts).forEach(b => { const row = b.closest('.fl-addrow') || b; row.hidden = on; });
    });
    const pg = $('[data-fl-challenge]'), box = pg && $('[data-fl-inyear]', pg);
    if (box) {
      const it = byId[pg.dataset.flChallenge], on = inYear(it);
      box.hidden = !on; $$('[data-fl-choice]', pg).forEach(c => { c.hidden = on; });
      $$('[data-fl-invited] [data-fl-add]', pg).forEach(b => { b.hidden = on; });   // a friend's invite: already in the year
      if (on) { $('[data-fl-inyear-when]', box).textContent = whenText(it); $('[data-fl-inyear-see]', box).href = yearHref(it); }
    }
  }
  window.DDRListPaint = paintAdds;   // plan-page.js calls this after saving or removing a plan
  const changedHere = () => document.dispatchEvent(new CustomEvent('ddr:list'));
  // take the item out (keeping a copy, plan and note included, for Undo) or put it back
  function takeOut(id) {
    const it = L.get(id); if (!it) return null;
    undoSnap = JSON.parse(JSON.stringify(it)); L.remove(id); track('list_remove', {});
    clearTimeout(undoTimer); undoTimer = setTimeout(() => { undoSnap = null; paintAdds(); }, 15000);
    changedHere(); return undoSnap;
  }
  function putBack() {
    if (!undoSnap) return; L.reinstate(undoSnap); undoSnap = null; clearTimeout(undoTimer); changedHere();
  }
  document.addEventListener('click', e => {
    const r = e.target.closest('[data-fl-unadd]'); if (!r) return;
    const id = r.dataset.flUnadd;
    if (r.dataset.undo) { putBack(); say('Back on your list.'); }
    else if (takeOut(id)) say('Removed from your list. Press Undo to put it back.');
    paintAdds(); if (root) { renderMine(); renderSuggest(); }
    r.focus();
  });
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-fl-add]'); if (!b) return;
    const id = b.dataset.flAdd;
    if (L.has(id)) { if ($('[data-fl]')) showView('mine'); else location.href = '/list/#mine'; return; }
    if (undoSnap && undoSnap.id === id) { undoSnap = null; clearTimeout(undoTimer); }
    L.add(id); track('list_add', { id, from: b.closest('[data-home]') ? 'home' : b.closest('[data-fl-invited]') ? 'invite' : b.closest('[data-fl-suggest]') ? 'suggestion' : $('[data-fl]') ? 'catalogue' : 'challenge' });
    paintAdds(); if (root) { renderMine(); renderSuggest(); }
  });

  /* ---------- challenge page: invite a friend, and the line a friend sees ---------- */
  const page = $('[data-fl-challenge]');
  if (page) {
    const id = page.dataset.flChallenge, qs = new URLSearchParams(location.search);
    const inv = $('[data-fl-invited]', page);
    if (qs.get('do') === id && inv) {
      inv.hidden = false;   // one slim line in the page flow; never blocks reading
      $('[data-fl-invited-close]', inv).addEventListener('click', () => { inv.hidden = true; });
      qs.delete('do'); qs.delete('via');
      try { history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : '') + location.hash); } catch (e) {}
      track('list_invite_arrival', { id });
    }
    const ib = $('[data-fl-invite]', page), msg = $('[data-fl-invite-msg]', page);
    if (ib) ib.addEventListener('click', async () => {
      const url = ib.dataset.url, title = 'Fancy doing this with me? ' + page.dataset.title;
      if (navigator.share) { try { await navigator.share({ title, text: title, url }); track('list_invite', { id, via: 'device' }); } catch (e) {} return; }
      let ok = false;
      try { await navigator.clipboard.writeText(title + ' ' + url); ok = true; } catch (e) {
        try { const t = document.createElement('textarea'); t.value = title + ' ' + url; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select(); ok = document.execCommand('copy'); t.remove(); } catch (e2) {}
      }
      msg.textContent = ok ? 'Invite copied. Paste it into a message to your friend.' : 'Could not copy. Share this page with the Share button instead.';
      if (ok) track('list_invite', { id, via: 'copy' });
    });
    $$('[data-fl-out]', page).forEach(a => a.addEventListener('click', () => track('list_link', { id })));
  }

  /* ---------- home page and anywhere else: a quiet progress badge ---------- */
  $$('[data-fl-badge]').forEach(el => { const c = count(), d = L.load(); if (c.n) { el.textContent = c.done ? c.done + ' of ' + d.target + ' done' : c.n + ' on your list'; el.hidden = false; } });

  const root = $('[data-fl]');
  if (!root) { paintAdds(); window.addEventListener('storage', ev => { if (ev.key === L.KEY) paintAdds(); }); return; }

  /* ================= the /list/ page ================= */
  const items = $$('.fl-item', root);
  const cat = {}; items.forEach(li => { cat[li.dataset.id] = li; });
  const titleOf = it => it.cid ? (cat[it.cid] ? cat[it.cid].dataset.title : null) : it.title;

  /* ---------- views ---------- */
  function showView(v) {
    $$('[data-fl-view]', root).forEach(s => { s.hidden = s.dataset.flView !== v; });
    $$('.fl-tab', root).forEach(t => t.setAttribute('aria-selected', String(t.dataset.flTab === v)));
    try { history.replaceState(null, '', v === 'mine' ? '#mine' : location.pathname + location.search); } catch (e) {}
    if (v === 'mine') { renderMine(); active(); }
  }
  root.addEventListener('click', e => { const t = e.target.closest('[data-fl-tab]'); if (t) { showView(t.dataset.flTab); if (!t.classList.contains('fl-tab')) window.scrollTo({ top: root.offsetTop - 80 }); } });

  /* ---------- region: time zone only, as elsewhere on the site ---------- */
  let tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
  const region = /^Europe\/(London|Belfast|Jersey|Guernsey|Isle_of_Man)$/.test(tz) ? 'uk'
    : (/^(America\/(New_York|Detroit|Chicago|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Menominee|Indiana|Kentucky|North_Dakota)|Pacific\/Honolulu|US\/)/.test(tz) ? 'us' : '');
  const inRegion = (li, r) => !r || (r === 'anywhere' ? li.dataset.regions === 'anywhere' : (' ' + li.dataset.regions + ' ').includes(' ' + r + ' ') || li.dataset.regions === 'anywhere');

  /* ---------- search and filters ---------- */
  const q = $('[data-fl-q]', root), sels = $$('[data-fl-f]', root), countEl = $('[data-fl-count]', root), none = $('[data-fl-none]', root), clear = $('[data-fl-clear]', root);
  const regSel = sels.find(s => s.dataset.flF === 'region');
  try { const sp = new URLSearchParams(location.search), ts = sels.find(s => s.dataset.flF === 'taster'), cs = sels.find(s => s.dataset.flF === 'cost');
    if (sp.get('try') === '1' && ts) ts.value = '1';   // /list/?try=1 arrives with Tasters chosen (§6x)
    if (sp.get('cost') === 'u20' && cs) cs.value = 'u20'; } catch (e) {}
  try { const tp = new URLSearchParams(location.search).get('topic'), cs = sels.find(s => s.dataset.flF === 'category'); if (tp && cs && [...cs.options].some(o => o.value === tp)) cs.value = tp; } catch (e) {}   // /list/?topic=move arrives with that topic chosen
  if (region) regSel.value = region;   // start with what can be done from where the reader is; one tap shows everything
  // The map (27 Oct 2026, Robin): tap a UK area or a US state to see the activities tied to that place.
  let place = '';
  const mapBox = $('[data-fl-map]', root);
  const areaName = id => { if (id === 'CA*') return 'Canada'; const pth = mapBox && $('[data-area="' + id + '"]', mapBox); return pth ? pth.dataset.name : id; };
  const areaCountry = id => (/^CA[-*]/.test(id) ? 'ca' : /^[A-Z]{3}$/.test(id) ? 'world' : /^[A-Z]{2}$/.test(id) ? 'us' : 'uk');
  const CNAME = { uk: 'the UK', us: 'the USA', ca: 'Canada', world: 'the rest of the world' };
  function matches(li) {
    if (place === 'CA*' ? !/(^| )(CA-[A-Z]{2}|CAN)( |$)/.test(li.dataset.places) : place && !(' ' + li.dataset.places + ' ').includes(' ' + place + ' ')) return false;   // CA*: anywhere in Canada
    if (qWords && !(F ? (loose ? F.some(li.dataset.text, qWords) > 0 : F.match(li.dataset.text, qWords)) : qWords.every(w => li.dataset.text.includes(w)))) return false;
    return sels.every(s => {
      const k = s.dataset.flF, v = s.value; if (!v) return true;
      if (k === 'region') return inRegion(li, v);
      // Under £20 / $25 (§6x, 20 Dec 2026): free, or a taster price we checked; in the reader's own currency when the
      // Country filter says UK or US, either currency otherwise
      if (k === 'cost' && v === 'u20') { const u = ' ' + (li.dataset.u20 || '') + ' ', r = regSel.value; return r === 'uk' ? u.includes(' gb ') : r === 'us' ? u.includes(' us ') : u.trim() !== ''; }
      if (k === 'taster') return li.dataset.taster === '1';
      if (k === 'insp') return v === 'film' ? li.dataset.insp.includes('film') : !!li.dataset.insp.trim();
      if (k === 'setting' || k === 'company') return li.dataset[k] === v || li.dataset[k] === 'either';
      return li.dataset[k] === v;
    });
  }
  // Results bar (27 Oct 2026, Robin: make it obvious that results have arrived): a solid bar that says
  // how many matched and what was searched for, flashes on each change, and the matching cards fade in.
  const calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const replay = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
  // search words (13 Nov 2026): stems and plain synonyms through static/find.js, best matches first
  const F = window.DDRFind, grid = $('[data-fl-grid]', root);
  let qWords = null, ordered = false, loose = false;
  function filter(fromUser) {
    const raw = q.value.trim();
    qWords = raw ? (F ? F.words(raw) : raw.toLowerCase().split(/\s+/)) : null;
    if (qWords && F && grid) {
      const sc = li => F.score(li.dataset.title + ' ' + (li.dataset.key || ''), li.dataset.text, qWords);
      items.map((li, i) => [sc(li), i, li]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(x => grid.appendChild(x[2])); ordered = true;
    } else if (ordered && grid) { items.forEach(li => grid.appendChild(li)); ordered = false; }
    let n = 0; const shown = [];
    const pass = () => { n = 0; shown.length = 0; (grid ? $$('.fl-item', grid) : items).forEach(li => { const m = matches(li); li.hidden = !m; if (m) { n++; shown.push(li); } li.classList.remove('fl-picked'); }); };
    loose = false; pass();
    if (!n && F && qWords && qWords.length > 1) { loose = true; pass(); }   // not every word matched anything: show the closest
    const words = q.value.trim(), filtered = words || place || sels.some(s => s.value);
    const regionOnly = !place && regSel.value === region && region && !words && sels.every(s => s === regSel || !s.value);
    const what = n === 1 ? '1 activity' : n + ' activities';
    let html;
    if (place) {
      const c = areaCountry(place), cn = CNAME[c];
      html = (n ? '<strong>' + what + '</strong> tied to ' + esc(areaName(place)) : '<strong>Nothing tied to ' + esc(areaName(place)) + ' yet</strong>')
        + ' <button type="button" class="fl-results-btn" data-map-wide="' + c + '">See everything you can do in ' + cn + ' →</button>';
    }
    else if (!filtered) html = '<strong>Everything</strong> <span class="fl-results-of">Search, pick a filter or tap the map to narrow it down</span>';
    else if (regionOnly) html = '<strong>' + what + '</strong> you can do from the ' + region.toUpperCase();
    else if (!n) html = '<strong>No activities match</strong>' + (words ? ' “' + esc(words) + '”' : ' those filters');
    else if (loose) html = '<strong>Nothing has every word of “' + esc(words) + '”</strong> <span class="fl-results-of">Here are the closest ' + what + '</span>';
    else html = '<strong>' + what + '</strong> ' + (words ? 'match “' + esc(words) + '”' : 'match your filters');
    countEl.innerHTML = html;
    countEl.classList.toggle('is-filtered', !!filtered); countEl.classList.toggle('is-none', !n);
    if (fromUser === true && !calm) {
      replay(countEl, 'fl-flash');
      shown.slice(0, 12).forEach((li, i) => { li.style.setProperty('--i', i); replay(li, 'fl-in'); });
    }
    none.hidden = n > 0 || !!place; clear.hidden = !filtered;
    if (mapBox) $$('[data-area]', mapBox).forEach(pth => pth.classList.toggle('sel', pth.dataset.area === place));
    return n;
  }
  // bring the results into view when the reader has finished choosing (Enter in the box, a filter or an area picked),
  // but never while they are still typing, so the box does not jump away from under them
  const toResults = () => { const r = countEl.getBoundingClientRect(); if (r.top < 70 || r.top > innerHeight * 0.6) countEl.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' }); };
  const reset = () => { q.value = ''; place = ''; sels.forEach(s => { s.value = ''; }); const pk = mapBox && $('[data-map-pick]', mapBox); if (pk) pk.value = ''; filter(true); };
  q.addEventListener('input', () => filter(true));
  q.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); filter(true); q.blur(); toResults(); } });
  sels.forEach(s => s.addEventListener('change', () => { filter(true); toResults(); }));
  if (mapBox) {
    const showMap = k => {
      $$('[data-map]', mapBox).forEach(w => { w.hidden = w.dataset.map !== k; });
      $$('[data-map-show]', mapBox).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mapShow === k)));
      $('[data-map-cname]', mapBox).textContent = { uk: 'the UK', us: 'the USA', ca: 'Canada', world: 'the rest of the world' }[k]; mapBox.dataset.country = k;
      const w = $('[data-map="' + k + '"][data-src]', mapBox);
      if (w && !w.dataset.loaded) {   // the world map is a separate file, fetched the first time its tab is opened
        w.dataset.loaded = '1';
        fetch(w.dataset.src).then(r => r.text()).then(t => { w.innerHTML = t; filter(); }).catch(() => { w.innerHTML = '<p class="meta">The world map could not load. Use the list below it instead.</p>'; });
      }
    };
    const pickArea = id => {
      // an area narrows to that place only: clear the other filters so nothing hides what the reader just asked for
      place = id; q.value = ''; sels.forEach(s => { s.value = ''; });
      showMap(areaCountry(id)); $('[data-map-pick]', mapBox).value = id === 'CA*' ? '' : id;
      filter(true); toResults(); track('list_map', { area: id });
    };
    const wide = c => { if (c === 'ca') return pickArea('CA*'); place = ''; q.value = ''; sels.forEach(s => { s.value = ''; }); regSel.value = c; $('[data-map-pick]', mapBox).value = ''; showMap(c); filter(true); toResults(); };
    showMap(region === 'us' ? 'us' : region === 'uk' ? 'uk' : ($('[data-map="world"]', mapBox) ? 'world' : 'uk'));
    mapBox.addEventListener('click', e => {
      const j = e.target.closest('path.jump'); if (j) return showMap(j.dataset.jump);
      const a = e.target.closest('path.has'); if (a) return pickArea(a.dataset.area);
      const t = e.target.closest('[data-map-show]'); if (t) return showMap(t.dataset.mapShow);
      if (e.target.closest('[data-map-country]')) wide(mapBox.dataset.country);
    });
    mapBox.addEventListener('keydown', e => { const a = e.target.closest('path.has'); if (a && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); if (a.dataset.jump) showMap(a.dataset.jump); else pickArea(a.dataset.area); } });
    $('[data-map-pick]', mapBox).addEventListener('change', e => { if (e.target.value) pickArea(e.target.value); else { place = ''; filter(true); } });
    countEl.addEventListener('click', e => { const b = e.target.closest('[data-map-wide]'); if (b) wide(b.dataset.mapWide); });
  }
  clear.addEventListener('click', reset); $('[data-fl-clear2]', root).addEventListener('click', reset);
  $('[data-fl-surprise]', root).addEventListener('click', () => {
    let pool = items.filter(li => !li.hidden && !L.has(li.dataset.id));
    if (!pool.length) pool = items.filter(li => !li.hidden);
    if (!pool.length) return;
    const li = pool[Math.floor(Math.random() * pool.length)];
    items.forEach(x => x.classList.remove('fl-picked')); li.classList.add('fl-picked');
    li.scrollIntoView({ behavior: 'smooth', block: 'center' }); const a = $('a', li); if (a) a.focus({ preventScroll: true });
    track('list_surprise', { id: li.dataset.id });
  });

  /* ---------- suggestions from the profile the reader has already given (never asked for here) ---------- */
  const profile = () => {
    let p = {}; try { p = JSON.parse(localStorage.getItem('ddr_profile') || '{}'); } catch (e) {}
    try { p.interests = JSON.parse(localStorage.getItem('ddr_interests') || '[]'); } catch (e) { p.interests = []; }
    return p;
  };
  const FIT = { starter: { gentle: 3, moderate: 0, demanding: -5 }, active: { gentle: 1, moderate: 3, demanding: 1 }, advanced: { gentle: -2, moderate: 1, demanding: 3 } };
  const LEVEL_WHY = { starter: 'A gentle way in', active: 'A good fit for someone already active', advanced: 'A proper challenge' };
  const catLabel = li => $('.kicker', li).textContent.split(' · ')[0];
  let turn = 0;
  function renderSuggest() {
    const box = $('[data-fl-suggest]', root), ask = $('[data-fl-ask]', root), p = profile();
    const ints = p.interests || [], lvl = FIT[p.level] ? p.level : '';
    if (!ints.length && !lvl) { box.hidden = true; ask.hidden = false; return; }
    ask.hidden = true;
    const pool = items.filter(li => inRegion(li, region) && !L.has(li.dataset.id));
    const score = li => (lvl ? FIT[lvl][li.dataset.effort] : 0);
    const by = arr => arr.map((li, i) => [score(li), i, li]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(x => x[2]);
    const rot = (arr, n) => { if (arr.length <= n) return arr; const s = (turn * n) % arr.length; return arr.slice(s).concat(arr.slice(0, s)).slice(0, n); };
    // spread the picks across the reader's interests rather than six from one topic
    let mine = [];
    if (ints.length) {
      const groups = ints.map(c => by(pool.filter(li => li.dataset.category === c && score(li) >= 0))).filter(g => g.length);
      for (let r = 0; mine.length < 40 && groups.some(g => g[r]); r++) groups.forEach(g => { if (g[r]) mine.push(g[r]); });
    } else mine = by(pool.filter(li => score(li) > 0));
    const picks = rot(mine, 4);
    const stretch = ints.length ? rot(by(pool.filter(li => !ints.includes(li.dataset.category) && score(li) >= 0)), 2) : [];
    if (!picks.length && !stretch.length) { box.hidden = true; return; }
    const why = li => ints.includes(li.dataset.category) ? 'Because you picked ' + catLabel(li) + (lvl && FIT[lvl][li.dataset.effort] === 3 ? '. ' + LEVEL_WHY[lvl] : '') : LEVEL_WHY[lvl] || '';
    const cardOf = (li, reason) => '<li data-cat="' + esc(li.dataset.category) + '"><p class="kicker">' + esc(reason) + '</p><h3><a href="/list/' + li.dataset.id + '/">' + esc(li.dataset.title) + '</a></h3><p class="fl-meta">' + esc($('.fl-meta', li).textContent) + '</p><p class="fl-go" aria-hidden="true">How to start and where to go <span>→</span></p><div class="fl-cardacts"><a class="chip fl-year" href="/list/' + li.dataset.id + '/#plan" data-fl-year="' + li.dataset.id + '">Add to my year</a><button type="button" class="chip fl-add" data-fl-add="' + li.dataset.id + '" aria-pressed="false">Save for later</button></div></li>';
    box.innerHTML = '<div class="fl-suggest-head"><h2>Suggested for you</h2><p class="meta">From the interests and starting point you gave us. <button type="button" class="linklike" data-open-segments2>Change them</button></p></div><ul class="fl-grid">'
      + picks.map(li => cardOf(li, why(li))).join('') + stretch.map(li => cardOf(li, 'Something different: ' + catLabel(li))).join('')
      + '</ul>' + (mine.length > 4 ? '<p><button type="button" class="linklike" data-fl-more>Show me different ones</button></p>' : '');
    box.hidden = false; paintAdds();
  }
  root.addEventListener('click', e => {
    if (e.target.closest('[data-fl-more]')) { turn++; renderSuggest(); }
    if (e.target.closest('[data-open-segments2]')) { if (window.DDR && DDR.openProfile) DDR.openProfile(); }
  });
  // when the reader finishes or skips the profile questions, refresh the suggestions
  document.addEventListener('click', e => { if (e.target.closest('[data-profile-done],[data-close-segments]')) setTimeout(renderSuggest, 50); });

  /* ---------- my list ---------- */
  const rows = $('[data-fl-rows]', root), prog = $('[data-fl-progress]', root), kind = $('[data-fl-kind]', root), toolmsg = $('[data-fl-toolmsg]', root);
  const KIND = n => n === 1 ? 'First one done. That is how every list starts.' : n === 5 ? 'Five done. You are properly under way.' : n === 10 ? 'Ten done. Most people never write the list, never mind this.' : n === 25 ? 'Twenty-five. That is a lot of living.' : '';
  function renderHead() {
    const d = L.load(), c = count();
    $$('[data-fl-title]').forEach(e => { e.textContent = d.title; });
    prog.innerHTML = c.n ? '<p><strong>' + c.done + ' of ' + d.target + ' done</strong><span class="meta"> · ' + c.n + ' on your list</span></p><div class="fl-bar" role="img" aria-label="' + c.done + ' of ' + d.target + ' done"><i style="width:' + Math.min(100, Math.round(c.done / d.target * 100)) + '%"></i></div>' : '';
    $('[data-fl-empty]', root).hidden = c.n > 0;
    const nm = $('[data-fl-name]', root), tg = $('[data-fl-target]', root);
    if (document.activeElement !== nm) nm.value = d.title; if (document.activeElement !== tg) tg.value = d.target;
    const rem = $('[data-fl-remind]', root), last = L.flag('backup_at'), closed = L.flag('remind_closed');
    // a signed-in Planner Plus member's list is on the account too (DDRList sync), so "this device only" would be untrue
    const onAcct = L.flag('acct') === '1' && L.flag('plus') === '1';
    rem.hidden = onAcct || !(c.n >= 5 && !last && !closed);
    const kh = $('[data-fl-kept-here]', root), ka = $('[data-fl-kept-acct]', root); if (kh && ka) { kh.hidden = onAcct; ka.hidden = !onAcct; }
    paintAdds(); mail();
  }
  function renderMine() {
    if (!rows) return;
    const l = L.live(L.load()).sort((a, b) => a.pos - b.pos);
    const my = $('[data-fl-myyear]', root); if (my) my.hidden = !l.some(it => it.date || it.month);
    rows.innerHTML = l.map((it, i) => {
      const t = titleOf(it), gone = it.cid && t === null;
      return '<li class="fl-row' + (it.status === 'done' ? ' is-done' : '') + '" data-id="' + esc(it.id) + '">'
        + '<div class="fl-row-main"><span class="fl-row-title">' + (it.cid && !gone ? '<a href="/list/' + esc(it.cid) + '/">' + esc(t) + '</a>' : esc(gone ? 'An activity we no longer list (' + it.cid + ')' : t)) + (it.cid ? '' : ' <span class="fl-reg">Yours</span>') + '</span>'
        + '<span class="fl-row-ctl"><label class="sr-only" for="st-' + i + '">Status</label><select id="st-' + i + '" data-fl-status>' + L.STATUSES.map(s => '<option value="' + s + '"' + (s === it.status ? ' selected' : '') + '>' + STATUS[s] + '</option>').join('') + '</select>'
        + '<button type="button" class="fl-row-x" data-fl-remove aria-label="Remove ' + esc(gone ? 'this activity' : t) + ' from my list"><span aria-hidden="true">✕</span> Remove</button></span></div>'
        + '<details><summary>' + (it.date || it.month || it.note ? esc([it.date ? shortDate(it.date) + (it.until ? ' to ' + shortDate(it.until) : '') : it.month ? monthName(it.month) : '', it.note].filter(Boolean).join(' · ').slice(0, 70)) : 'Add a date or note, or move it') + '</summary>'
        + '<div class="fl-row-more">' + (it.cid && !gone ? '<p class="fl-row-plan"><a href="/list/' + esc(it.cid) + '/#plan">' + ((it.date || it.month) && it.plan_made ? 'See the plan' : 'Add to my year') + ' <span aria-hidden="true">→</span></a>' + (inYear(it) ? ' · <a href="' + esc(yearHref(it)) + '">See it in My year</a>' : '') + (it.month ? ' <span class="meta">Planned for ' + esc(monthName(it.month)) + '</span>' : '') + '</p>' : '')
        + '<label>Date <small>(planned for, or done on)</small><input type="date" data-fl-date value="' + esc(it.date) + '"></label>'
        + '<label>Note<textarea rows="2" maxlength="500" data-fl-note placeholder="Who with, where, how it went">' + esc(it.note) + '</textarea></label>'
        + '<p class="fl-row-acts"><button type="button" class="chip" data-fl-move="-1"' + (i === 0 ? ' disabled' : '') + '>Move up</button><button type="button" class="chip" data-fl-move="1"' + (i === l.length - 1 ? ' disabled' : '') + '>Move down</button></p></div></details></li>';
    }).join('');
    renderPrintOnly();
    renderHead();
  }
  if (rows) {
    rows.addEventListener('change', e => {
      const li = e.target.closest('.fl-row'); if (!li) return; const id = li.dataset.id;
      if (e.target.matches('[data-fl-status]')) {
        const before = count().done; L.update(id, { status: e.target.value });
        li.classList.toggle('is-done', e.target.value === 'done');
        const c = count(), d = L.load();
        if (e.target.value === 'done') { track('list_done', { id: id.startsWith('x-') ? 'own' : id }); if (c.done > before) kind.textContent = c.done === d.target ? 'That is your whole list done. Remarkable. Time for a new number?' : (c.done * 2 === d.target ? 'Halfway to your number.' : KIND(c.done)) || 'Done. Well played.'; }
        else kind.textContent = '';
        renderHead(); renderPrintOnly();
      }
      if (e.target.matches('[data-fl-date]')) { L.update(id, { date: e.target.value }); renderPrintOnly(); mail(); }
      if (e.target.matches('[data-fl-note]')) { L.update(id, { note: e.target.value.slice(0, 500) }); renderPrintOnly(); }
    });
    rows.addEventListener('click', e => {
      const li = e.target.closest('.fl-row'); if (!li) return; const id = li.dataset.id;
      const mv = e.target.closest('[data-fl-move]');
      if (mv) { L.move(id, +mv.dataset.flMove); renderMine(); const again = $('.fl-row[data-id="' + CSS.escape(id) + '"] details', rows); if (again) again.open = true; }
      if (e.target.closest('[data-fl-remove]')) {
        const t = $('.fl-row-title', li).textContent.replace(/ Yours$/, '');
        if (!takeOut(id)) return;
        renderMine(); renderSuggest();
        kind.innerHTML = 'Removed “' + esc(t) + '”. <button type="button" class="linklike fl-undo" data-fl-undo>Undo</button>';
        $('[data-fl-undo]', kind).focus();
      }
    });
    kind.addEventListener('click', e => {
      if (!e.target.closest('[data-fl-undo]')) return;
      const id = undoSnap && undoSnap.id; putBack(); kind.textContent = 'Back on your list.'; renderMine(); renderSuggest();
      const again = id && $('.fl-row[data-id="' + CSS.escape(id) + '"] [data-fl-remove]', rows); if (again) again.focus();
    });
  }
  function renderPrintOnly() {
    const l = L.live(L.load()).sort((a, b) => a.pos - b.pos);
    $('[data-fl-printout]', root).innerHTML = l.map(it => '<li>' + (it.status === 'done' ? '☑ ' : '☐ ') + esc(titleOf(it) || it.cid) + ' <small>' + STATUS[it.status] + (it.date ? ', ' + esc(it.date + (it.until ? ' to ' + it.until : '')) : it.month ? ', ' + esc(monthName(it.month)) : '') + (it.note ? '. ' + esc(it.note) : '') + '</small></li>').join('');
  }
  $('[data-fl-custom]', root).addEventListener('submit', e => {
    e.preventDefault(); const inp = $('input', e.target), v = inp.value.trim(); if (!v) return;
    L.add(null, v); inp.value = ''; track('list_custom', {});   // count only: never the words
    renderMine();
  });
  $('[data-fl-name]', root).addEventListener('change', e => { const v = e.target.value.trim(); if (v) L.settings({ title: v.slice(0, 60) }); renderHead(); });
  $('[data-fl-target]', root).addEventListener('change', e => { const v = parseInt(e.target.value, 10); if (v >= 1 && v <= 500) L.settings({ target: v }); renderHead(); });

  /* ---------- print, backup, restore, email ---------- */
  $('[data-fl-print]', root).addEventListener('click', () => { track('list_print', {}); window.print(); });
  $$('[data-fl-backup]', root).forEach(b => b.addEventListener('click', () => {
    const d = L.load(), day = new Date().toISOString().slice(0, 10);
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'dontdieretired-list', saved: new Date().toISOString(), ...d }, null, 1)], { type: 'application/json' }));
      a.download = 'my-list-backup-' + day + '.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      L.flag('backup_at', day); toolmsg.textContent = 'Backup saved to your downloads as ' + a.download + '. Keep it somewhere safe.'; track('list_backup', { kind: 'save' }); renderHead();
    } catch (e) { toolmsg.textContent = 'This browser would not save the file. Try "Email my list to myself" instead.'; }
  }));
  $('[data-fl-remind-close]', root).addEventListener('click', () => { L.flag('remind_closed', '1'); renderHead(); });
  $('[data-fl-restore]', root).addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const inc = JSON.parse(r.result);
        if (!inc || !Array.isArray(inc.items)) throw 0;
        const before = count().n; L.restore(inc); const after = count().n;
        toolmsg.textContent = 'Backup restored. ' + (after > before ? (after - before) + ' added to what was here.' : 'Everything in it was already here, or newer here.') + ' Nothing was removed.';
        track('list_backup', { kind: 'restore' }); renderMine(); renderSuggest();
      } catch (err) { toolmsg.textContent = 'That file is not one of our backups, so nothing was changed.'; }
      e.target.value = '';
    };
    r.readAsText(f);
  });
  function mail() {
    const a = $('[data-fl-email]', root); if (!a) return;
    const d = L.load(), l = L.live(d).sort((x, y) => x.pos - y.pos);
    let body = d.title + '\n\n', left = 0;
    l.forEach(it => { const line = (it.status === 'done' ? '[x] ' : '[ ] ') + (titleOf(it) || it.cid) + (it.status !== 'want' && it.status !== 'done' ? ' (' + STATUS[it.status].toLowerCase() + ')' : '') + (it.date ? ' ' + it.date + (it.until ? ' to ' + it.until : '') : it.month ? ' ' + monthName(it.month) : '') + '\n'; if (body.length + line.length < 1500) body += line; else left++; });
    if (left) body += '...and ' + left + ' more. Use "Save a backup" for the full list.\n';
    body += '\nhttps://dontdieretired.com/list/';
    a.href = 'mailto:?subject=' + encodeURIComponent(d.title + ': my list') + '&body=' + encodeURIComponent(body);
  }
  $('[data-fl-email]', root).addEventListener('click', () => track('list_backup', { kind: 'email' }));

  /* ---------- one anonymous "still using it" count per browser per month (3 or more items) ---------- */
  function active() {
    const m = new Date().toISOString().slice(0, 7), c = count();
    if (c.n >= 3 && L.flag('active') !== m) { L.flag('active', m); track('list_active', { items: c.n >= 25 ? '25+' : c.n >= 10 ? '10-24' : '3-9' }); }
  }

  const topic = new URLSearchParams(location.search).get('topic'), catSel = sels.find(s => s.dataset.flF === 'category');
  if (topic && [...catSel.options].some(o => o.value === topic)) catSel.value = topic;
  // /list/?q=swim arrives from the home page finder (13 Nov 2026) with the search filled in and the results in view
  const qp = (new URLSearchParams(location.search).get('q') || '').trim().slice(0, 80);
  if (qp) { q.value = qp; track('home_find', {}); }   // the words themselves never leave the browser
  filter(); renderSuggest(); renderMine();
  if ((qp || topic || /[?&](try=1|cost=u20)/.test(location.search)) && location.hash !== '#mine') requestAnimationFrame(() => countEl.scrollIntoView({ block: 'start' }));
  // the list changed in another tab, or arrived from the reader's account (day 13): show it
  window.addEventListener('storage', ev => { if (ev.key === L.KEY) { paintAdds(); renderSuggest(); renderMine(); } });
  if (location.hash === '#mine') showView('mine'); else if (count().n >= 3) active();
})();

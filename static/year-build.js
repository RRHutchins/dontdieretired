/* Build my year for me (RUNBOOK §6x rows 4-5; Robin, 17 Dec 2026: "It must be a great tool, not a useless diary").
   The form and month strip on /my-year/ (templates/my-year.html), the suggestions from DDRPlan.suggestYear() (pure, in
   static/planner.js, tested in tools/test_planner.js), and Keep / Swap / Remove. The reader's answers are kept with their
   list through DDRList.year(); what they keep becomes ordinary plans through DDRList.plan(), so it shows on the calendar,
   in This week and in the calendar file like any other plan. Every suggestion is a real activity with its own sourced
   first step; the words round it are content/planner.yaml → year. Nothing leaves the browser (a signed-in Planner Plus
   member's list, answers included, goes to their account as before).
   static/my-year.js calls DDRYearBuild.init() once the planner data has loaded. */
(function () {
  const P = window.DDRPlan, L = window.DDRList, root = document.querySelector('[data-yb]');
  if (!P || !L || !root) return;
  const $ = (s, r = root) => r.querySelector(s), $$ = (s, r = root) => [...r.querySelectorAll(s)];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fill = (t, v) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
  const cap = t => t.charAt(0).toUpperCase() + t.slice(1), low = t => t.charAt(0).toLowerCase() + t.slice(1);
  const and = xs => (xs.length < 3 ? xs.join(' and ') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);

  let S = null, byId = {}, W = {}, today = '', redraw = () => {}, res = null, state = {}, tries = 0, sel = [0, 0];
  const form = $('[data-yb-form]'), monthName = m => P.MONTHS[+m.slice(5, 7) - 1], monthYear = m => P.monthYear(m);
  const topic = id => { const i = $('input[name="yb-int"][value="' + id + '"]'); return i ? i.dataset.label : id; };
  let strip = [], months = {};   // the twelve months on the strip, and the reader's settings for each (only those set)

  /* ---------- the answers ---------- */
  function readForm() {
    const r = n => { const x = $('input[name="' + n + '"]:checked'); return x ? x.value : ''; };
    return { interests: $$('input[name="yb-int"]:checked').map(x => x.value), country: r('yb-c'), area: $('[data-yb-area]').value, pace: r('yb-pace') || 'most', goal: r('yb-goal'), start: strip[0], months };
  }
  function fillForm(A) {
    $$('input[name="yb-int"]').forEach(x => { x.checked = A.interests.includes(x.value); });
    const set = (n, v) => { const x = $('input[name="' + n + '"][value="' + v + '"]'); if (x) x.checked = true; };
    set('yb-c', A.country); set('yb-pace', A.pace); set('yb-goal', A.goal);
    areas(A.country); $('[data-yb-area]').value = A.area && $('[data-yb-area] option[value="' + A.area + '"]:not([disabled])') ? A.area : '';
    months = {}; strip.forEach(m => { if (A.months[m]) months[m] = A.months[m]; });
  }
  // the area list follows the country: only that country's areas can be picked
  function areas(c) {
    const sel_ = $('[data-yb-area]');
    $$('optgroup', sel_).forEach(g => { const on = !!c && g.dataset.c === c; g.hidden = !on; $$('option', g).forEach(o => { o.disabled = !on; }); });
    $('[data-yb-areawrap]').hidden = !c;
    if (sel_.selectedOptions[0] && sel_.selectedOptions[0].disabled) sel_.value = '';
  }

  /* ---------- the month strip ---------- */
  const setWords = s => {
    const p = [];
    if (s.where !== 'any') p.push(W['where_' + s.where]);
    if (s.spend !== 'any') p.push(W['spend_' + s.spend]);
    if (s.time !== 'any') p.push(W['time_' + s.time]);
    if (s.taster) p.push(W.sum_taster);
    return p.length ? cap(and(p.map(low))) : W.month_default;
  };
  function drawStrip() {
    $('[data-yb-months]').innerHTML = strip.map((m, i) => {
      const s = P.monthSet(months[m]), on = i >= sel[0] && i <= sel[1];
      return '<li><button type="button" class="yb-m' + (on ? ' is-on' : '') + (s.off ? ' is-off' : '') + '" data-yb-m="' + i + '" aria-pressed="' + on + '"><span class="yb-mn">' + esc(monthName(m).slice(0, 3)) + '<span class="sr-only">' + esc(monthName(m).slice(3)) + ' ' + m.slice(0, 4) + '</span></span>'
        + '<span class="yb-ms">' + esc(s.off ? W.q_off.replace(/ in these months$/i, '') : setWords(s)) + '</span></button></li>';
    }).join('');
    const opt = strip.map((m, i) => '<option value="' + i + '">' + esc(monthYear(m)) + '</option>').join('');
    $('[data-yb-from]').innerHTML = opt; $('[data-yb-to]').innerHTML = opt;
    $('[data-yb-from]').value = sel[0]; $('[data-yb-to]').value = sel[1];
  }
  function loadSet() {   // the settings of the first chosen month into the radios
    const s = P.monthSet(months[strip[sel[0]]]);
    ['where', 'spend', 'time'].forEach(k => { const x = $('input[name="yb-' + k + '"][value="' + s[k] + '"]'); if (x) x.checked = true; });
    $('[data-yb-taster]').checked = s.taster; $('[data-yb-off]').checked = s.off;
    awayTime();
  }
  // An away adventure takes a few days or weeks, so "An afternoon" cannot go with it (RUNBOOK §6x log, 28 Dec 2026: every
  // such month came back "nothing fits"). While Away is chosen that choice is greyed out, with a line saying why.
  function awayTime() {
    const away = ($('input[name="yb-where"]:checked') || {}).value === 'away', aft = $('input[name="yb-time"][value="afternoon"]'), note = $('[data-yb-awaytime]');
    if (!aft) return;
    if (away && aft.checked) { aft.checked = false; const x = $('input[name="yb-time"][value="any"]'); if (x) x.checked = true; }
    aft.disabled = away; if (note) note.hidden = !away;
  }
  const rangeWords = () => (sel[0] === sel[1] ? monthYear(strip[sel[0]]) : monthYear(strip[sel[0]]) + ' to ' + monthYear(strip[sel[1]]));
  function setRange(apply) {
    const r = n => ($('input[name="yb-' + n + '"]:checked') || {}).value || 'any';
    const s = apply ? P.monthSet({ where: r('where'), spend: r('spend'), time: r('time'), taster: $('[data-yb-taster]').checked, off: $('[data-yb-off]').checked }) : P.monthSet({});
    for (let i = sel[0]; i <= sel[1]; i++) { if (s.where === 'any' && s.spend === 'any' && s.time === 'any' && !s.taster && !s.off) delete months[strip[i]]; else months[strip[i]] = s; }
    drawStrip(); if (!apply) loadSet();
    const msg = $('[data-yb-setmsg]'); msg.textContent = '';
    setTimeout(() => { msg.textContent = rangeWords() + ': ' + (s.off ? W.q_off.toLowerCase().replace(/ in these months$/, '') : low(setWords(s))) + '.'; }, 30);
  }

  /* ---------- the suggestions ---------- */
  const actOf = p => (p ? byId[p.id] : null);
  function price(t) {
    const c = res.answers.country, f = t.from ? 'from ' : '';
    // a price of 0 reads "no fee", never "$0" (RUNBOOK §6x log, 31 Dec 2026)
    const m = n => (n % 1 ? n.toFixed(2) : String(n)), one = (sym, n) => (n === 0 ? 'no fee' : f + sym + m(n));
    const g = typeof t.gbp === 'number' ? one('£', t.gbp) : '', u = typeof t.usd === 'number' ? one('$', t.usd) : '';
    return c === 'GB' ? g || u : c === 'US' ? u || g : [...new Set([g, u].filter(Boolean))].join(' / ');
  }
  function whyWords(row, p) {
    const a = actOf(p), w = p.why, out = [];
    if (w.includes('goal')) out.push(W.why_goal);
    if (w.includes('habit')) out.push(fill(W.why_habit, { month: monthYear(p.when.month) }));
    if (w.includes('asked') && row) out.push(fill(W.why_asked, { settings: setWords(row.set), month: monthName(row.month) }));
    if (w.includes('list')) out.push(W.why_list);
    if (w.includes('interest')) out.push(fill(W.why_interest, { topic: topic(a.category) }));
    else if (w.includes('other') && !w.includes('list')) out.push(fill(W.why_other, { topic: topic(a.category) }));
    if (w.includes('fixed')) out.push(fill(W.why_fixed, { date: P.longDate(p.when.date) }));
    else if (w.includes('season')) out.push(fill(W.why_season, { months: P.monthsText((a.dates && a.dates.months) || a.when) }));
    else if (w.includes('any') && !w.includes('habit')) out.push(W.why_any);
    if (w.includes('more')) out.push(W.why_more);
    if (w.includes('near')) out.push(W.why_near);
    return out.join(' ');
  }
  function pickHtml(row, p, key) {
    const a = actOf(p), url = '/list/' + encodeURIComponent(a.id) + '/', st = state[key] || '';
    let h = '<p class="yb-t"><a href="' + url + '">' + esc(a.title) + '</a></p><p class="meta">' + esc(whyWords(row, p)) + '</p>';
    if (a.try && (row ? row.set.taster || row.set.spend === 'u20' : false)) h += '<p class="meta">' + esc(fill(W.why_try, { what: cap(a.try.what), price: price(a.try), label: a.try.label, checked: P.longDate(a.try.checked) })) + ' <a href="' + esc(a.try.url) + '" target="_blank" rel="noopener">' + esc(a.try.label) + '</a></p>';
    h += '<p class="yb-first"><strong>' + esc(W.first_step) + ':</strong> ' + esc(a.start[0]) + '</p>';
    if (row && row.set.taster && a.start.length > 1) h += '<details class="yb-more"><summary>' + esc(W.carry_on) + '</summary><ul>' + a.start.slice(1).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul><p class="meta"><a href="' + url + '">' + esc(a.title) + '</a></p></details>';
    if (st === 'kept') return h + '<p class="yb-kept"><span class="pl-tag">' + esc(W.kept) + '</span> <a href="' + url + '#plan">See the plan<span class="sr-only">: ' + esc(a.title) + '</span></a></p>';
    const sr = '<span class="sr-only">: ' + esc(a.title) + '</span>';
    return h + '<p class="pl-acts yb-acts"><button type="button" class="btn btn-small" data-yb-keep="' + esc(key) + '">' + esc(W.keep) + sr + '</button>'
      + (key !== 'habit' ? '<button type="button" class="btn btn-small btn-ghost" data-yb-swap="' + esc(key) + '">' + esc(W.swap) + sr + '</button>' : '')
      + '<button type="button" class="btn btn-small btn-ghost" data-yb-remove="' + esc(key) + '">' + esc(W.remove) + sr + '</button></p>';
  }
  // what the nearest fit loosened, in words (RUNBOOK §6x log, 29 Dec 2026): a dearer band names the band it is in; a day trip
  // that found something in the area taking longer says so; otherwise "not" and the setting asked for
  function nearWords(row) {
    const s = row.set, k = row.relaxed;
    if (k === 'area') return W.near_area;
    if (k === 'spend' && row.loose && row.loose !== 'any') return low(W['spend_' + row.loose]) + ', not ' + low(W['spend_' + s.spend]);
    return 'not ' + low(k === 'where' ? W['where_' + s.where] : k === 'taster' ? W.sum_taster : k === 'time' ? W['time_' + s.time] : W['spend_' + s.spend]);
  }
  function rowHtml(row) {
    const head = '<p class="yb-mon"><span class="yb-mname">' + esc(monthYear(row.month)) + '</span>' + (!row.off && !(row.set.where === 'any' && row.set.spend === 'any' && row.set.time === 'any' && !row.set.taster) ? ' <span class="meta">· ' + esc(setWords(row.set)) + '</span>' : '') + '</p>';
    let body;
    const st = state[row.month] || '';
    if (row.off) body = '<p class="meta">' + esc(W.month_off) + '</p>';
    else if (row.rest) body = '<p class="meta">' + esc(W.rest) + '</p>';
    else if (st === 'removed') body = '<p class="meta">' + esc(W.removed) + '</p><p class="pl-acts"><button type="button" class="btn btn-small btn-ghost" data-yb-swap="' + row.month + '">' + esc(W.swap) + '<span class="sr-only">: ' + esc(monthYear(row.month)) + '</span></button></p>';
    else if (row.pick) body = pickHtml(row, row.pick, row.month) + (row.swapNone ? '<p class="meta">' + esc(W.swap_none) + '</p>' : '');
    else {
      const noArea = row.set.where === 'daytrip' && !res.answers.area;
      body = '<p class="meta">' + esc(noArea ? W.none_area : fill(W.none_fit, { settings: low(setWords(row.set)), month: monthName(row.month) })) + '</p>';
      if (row.nearest) {
        body += '<div class="yb-near"><p class="meta">' + esc(fill(W.nearest, { relaxed: nearWords(row) })) + '</p>'
          + '<p class="yb-t"><a href="/list/' + encodeURIComponent(row.nearest.id) + '/">' + esc(actOf(row.nearest).title) + '</a></p>'
          + '<p class="pl-acts"><button type="button" class="btn btn-small btn-ghost" data-yb-near="' + row.month + '">' + esc(W.use_nearest) + '<span class="sr-only">: ' + esc(actOf(row.nearest).title) + '</span></button></p></div>';
      }
    }
    return '<li class="yb-row' + (row.off || row.rest ? ' is-quiet' : '') + '" data-yb-row="' + row.month + '">' + head + body + '</li>';
  }
  function drawOut() {
    const out = $('[data-yb-out]'); out.hidden = !res; if (!res) return;
    const hab = res.habit ? '<li class="yb-row yb-habit" data-yb-row="habit"><p class="yb-mon"><span class="yb-mname">' + esc(fill(W.why_habit, { month: monthYear(res.habit.when.month) }).replace(/\.$/, '')) + '</span></p>'
      + (state.habit === 'removed' ? '<p class="meta">' + esc(W.removed.split('.')[0]) + '.</p>' : pickHtml(null, res.habit, 'habit')) + '</li>' : '';
    $('[data-yb-list]').innerHTML = hab + res.months.map(rowHtml).join('');
    const mx = P.yearMix(res, S.activities, p => state[p === res.habit ? 'habit' : (res.months.find(r => r.pick === p) || {}).month] !== 'removed'), bands = [];
    ['free', 'low', 'mid', 'high'].forEach(k => { if (mx[k]) bands.push(fill(W['mix_' + k], { n: mx[k] })); });
    if (mx.away) bands.push(fill(W.mix_away, { n: mx.away })); if (mx.abroad) bands.push(fill(W.mix_abroad, { n: mx.abroad }));
    $('[data-yb-mix]').textContent = bands.length ? fill(W.mix, { bands: and(bands) }) : '';
    $('[data-yb-keepall]').hidden = !pending().length;
  }
  const pending = () => (res ? res.months.filter(r => r.pick && !state[r.month]).map(r => [r.month, r.pick]).concat(res.habit && !state.habit ? [['habit', res.habit]] : []) : []);
  const say = t => { const m = $('[data-yb-msg]'); m.textContent = ''; setTimeout(() => { m.textContent = t; }, 30); };
  const items = () => L.live(L.load());
  function build() {
    const A = readForm();
    L.year(A);
    res = P.suggestYear(S.activities, A, { today, seed: today + '#' + tries, items: items() });
    state = {};
    if (L.count) L.count('year_built');   // §6x row 7: an anonymous count, the name only
    drawOut(); $('[data-yb-out-h]').focus();
  }
  function keep(key) {
    const p = key === 'habit' ? res.habit : res.months.find(r => r.month === key).pick, a = actOf(p);
    if (!p || state[key]) return;
    L.plan(p.id, p.when.date ? { date: p.when.date } : { month: p.when.month }, today);
    state[key] = 'kept';
    return a.title + ', ' + (p.when.date ? P.longDate(p.when.date) : monthYear(p.when.month));
  }
  // after a redraw, put focus back on the same row (its first button, else its title)
  function refocus(key) {
    const r = $$('[data-yb-row]').find(x => x.dataset.ybRow === key); if (!r) return;
    const f = r.querySelector('.yb-acts button, [data-yb-swap], [data-yb-near], .yb-kept a, .yb-t a'); if (f) f.focus();
  }

  /* ---------- say it in your own words (§6x row 26): fills in the form, says what it took and what it did not ---------- */
  function sayIt() {
    const box = $('[data-yb-sayout]'), r = window.DDRSay.parse($('#yb-say').value, { strip }), S_ = r.set; box.textContent = '';
    const p = t => { const e = document.createElement('p'); e.textContent = t; box.append(e); };
    if (!r.got.length) p('Nothing in that matched a question below. Try naming a month, what you enjoy, or how far you would like to go.');
    else {
      S_.interests.forEach(k => { const x = $('input[name="yb-int"][value="' + k + '"]'); if (x) x.checked = true; });
      const set = (n, v) => { const x = v && $('input[name="' + n + '"][value="' + v + '"]'); if (x) x.checked = true; };
      set('yb-pace', S_.pace); set('yb-goal', S_.goal);
      Object.keys(S_.months).forEach(m => { months[m] = P.monthSet(Object.assign({}, months[m], S_.months[m])); });
      drawStrip(); loadSet();
      const bits = S_.interests.map(topic), by = {};
      Object.keys(S_.months).sort().forEach(m => { const s = P.monthSet(S_.months[m]), w = s.off ? 'nothing planned' : low(setWords(s)); (by[w] = by[w] || []).push(m); });
      if (bits.length) p('What interests you: ' + and(bits) + '.');
      if (S_.goal) p('One big goal: ' + low(W['goal_' + S_.goal]) + '.');
      Object.keys(by).forEach(w => p((by[w].length === 12 ? 'All year' : and(by[w].map(monthName))) + ': ' + w + '.'));
      p('It is filled in below. Change anything that is not right, then press ' + W.build + '.');
    }
    if (r.health) p('We cannot plan around anything to do with health. Each activity says how demanding it is; check with a health professional if you are not sure one is right for you.');
    const left = r.missed.filter(x => !/^(hi|hello|please|thanks)/i.test(x)); if (left.length && r.got.length) p('Not used: “' + left.join('”, “') + '”.');
  }
  if (window.DDRSay) { $('[data-yb-saybox]').hidden = false; $('[data-yb-saygo]').addEventListener('click', sayIt); }

  root.addEventListener('click', e => {
    const m = e.target.closest('[data-yb-m]');
    if (m) { const i = +m.dataset.ybM; sel = [i, i]; drawStrip(); loadSet(); const b = $('[data-yb-m="' + i + '"]'); if (b) b.focus(); return; }
    if (e.target.closest('[data-yb-set]')) { setRange(true); return; }
    if (e.target.closest('[data-yb-clear]')) { setRange(false); return; }
    if (e.target.closest('[data-yb-again]')) { tries++; build(); return; }
    const k = e.target.closest('[data-yb-keep]');
    if (k) { const t = keep(k.dataset.ybKeep); drawOut(); redraw(); refocus(k.dataset.ybKeep); if (t) say(W.kept + ': ' + t + '.'); return; }
    const sw = e.target.closest('[data-yb-swap]');
    if (sw) {
      const key = sw.dataset.ybSwap;
      res = P.swapYear(S.activities, res.answers, res, key, { today, seed: today + '#' + tries, items: items() });
      const row = res.months.find(r => r.month === key);
      if (!row.swapNone) delete state[key];
      drawOut(); refocus(key); say(row.swapNone ? W.swap_none : monthYear(key) + ': ' + actOf(row.pick).title + '.'); return;
    }
    const rm = e.target.closest('[data-yb-remove]');
    if (rm) { const key = rm.dataset.ybRemove; state[key] = 'removed'; drawOut(); refocus(key); say(key === 'habit' ? W.removed.split('.')[0] + '.' : monthYear(key) + ': ' + W.removed); return; }
    const nr = e.target.closest('[data-yb-near]');
    if (nr) {
      const key = nr.dataset.ybNear, row = res.months.find(r => r.month === key);
      // the reader chose the nearest fit: it becomes this month's suggestion, with the same buttons
      res = Object.assign({}, res, { months: res.months.map(r => (r === row ? Object.assign({}, r, { pick: Object.assign({}, r.nearest, { why: r.nearest.why.filter(x => x !== 'asked') }), nearest: null, none: false }) : r)) });
      drawOut(); refocus(key); say(monthYear(key) + ': ' + actOf(row.nearest).title + '.'); return;
    }
    if (e.target.closest('[data-yb-keepall]')) {
      const done = pending().map(([key]) => keep(key)).filter(Boolean);
      drawOut(); redraw();
      $('[data-yb-out-h]').focus(); say(fill(W.kept_all, { n: done.length }));
    }
  });
  root.addEventListener('change', e => {
    if (e.target.name === 'yb-c') areas(e.target.value);
    if (e.target.name === 'yb-where') awayTime();
    if (e.target.matches('[data-yb-from], [data-yb-to]')) {
      let a = +$('[data-yb-from]').value, b = +$('[data-yb-to]').value;
      if (e.target.matches('[data-yb-from]') && b < a) b = a; if (e.target.matches('[data-yb-to]') && a > b) a = b;
      sel = [a, b]; drawStrip(); loadSet();
    }
  });
  form.addEventListener('submit', e => { e.preventDefault(); build(); });

  window.DDRYearBuild = {
    /* opts: { today, draw (redraw My year), country (the page's guess: list, else time zone), empty (nothing planned yet) } */
    init(data, ids, opts) {
      S = data; byId = ids; W = data.year || {}; today = opts.today; redraw = opts.draw || redraw;
      if (!W.head) return;
      const saved = (L.load().year) || null;
      let prof = []; try { prof = JSON.parse(localStorage.getItem('ddr_interests') || '[]'); } catch (e) {}
      const A = P.yearAnswers(saved || { interests: Array.isArray(prof) ? prof : [], country: opts.country || '' }, { today });
      strip = Array.from({ length: 12 }, (_, i) => { const y = +A.start.slice(0, 4), mo = +A.start.slice(5, 7) - 1 + i; return (y + Math.floor(mo / 12)) + '-' + String(mo % 12 + 1).padStart(2, '0'); });
      sel = [0, 0];
      fillForm(Object.assign({}, A, saved ? {} : { country: opts.country || '' }));
      if (!saved && !opts.country) { const x = $('input[name="yb-c"][value=""]'); if (x) x.checked = true; }
      drawStrip(); loadSet();
      root.hidden = false;
      // §6x row 20: from a gift's ready-made year (the account page saved its choices as the answers, through DDRList.year)
      const gift = location.hash === '#gift' && !!saved && !!(data.gift_year && data.gift_year.opened);
      if (gift) { const nt = $('[data-yb-giftnote]'); nt.textContent = data.gift_year.opened; nt.hidden = false; }
      if (opts.empty || location.hash === '#build' || gift) $('[data-yb-wrap]').open = true;
      if (location.hash === '#build' || gift) root.scrollIntoView({ block: 'start' });
    },
  };
})();

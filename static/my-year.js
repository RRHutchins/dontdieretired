/* My year: every saved plan together (RUNBOOK §6s, day 4).
   Reads the reader's list ONLY through static/list-store.js (DDRList) and the planner data from /planner/activities.json;
   static/planner.js (DDRPlan.combine) rebuilds each saved plan, flags clashes and moves flexible steps, each with its reason.
   Ticks and the reader's own moves are saved through DDRList.tick / DDRList.shift. A plan's training sessions (from the
   guidance engine, /planner/training/<event>.json, day 6) are shown a week at a time, each with its own Done box. Every word of a plan comes from the
   activity's own fields or content/planner.yaml; the words around it (headings, buttons) are this page's. Nothing leaves
   the browser.
   Free for everyone in the browser since 17 Dec 2026 (RUNBOOK §6x row 2; from the 24 Nov launch until then a reader
   without Plus saw their plans read-only). Planner Plus (static/plus.js) now changes only the words at the foot: "kept on
   your account" for a signed-in member, and one line on what Plus adds for a guest. */
(function () {
  const P = window.DDRPlan, L = window.DDRList, root = document.querySelector('[data-my]');
  if (!P || !L || !root) return;
  const $ = (s, r = root) => r.querySelector(s), $$ = (s, r = root) => [...r.querySelectorAll(s)];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pad = n => String(n).padStart(2, '0');
  const now = new Date(), today = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()), thisMonth = today.slice(0, 7);
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = P.MONTHS.map(m => m.slice(0, 3));
  const dayText = s => { const d = P.parse(s); return DAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; };
  const daysText = s => (s.until ? dayText(s.date) + ' to ' + dayText(s.until) : dayText(s.date));   // a stay of more than one day
  // a step belongs to month m if it falls in it; a stay that runs into later months shows in each of them too
  const onMonth = (s, m) => s.date.slice(0, 7) === m || (!!s.until && s.date.slice(0, 7) < m && s.until.slice(0, 7) >= m);
  const STRAND = { book: 'Book', learn: 'Get ready', train: 'Train', travel: 'Getting there', kit: 'Kit', safety: 'Stay safe', day: 'The day', after: 'Afterwards' };
  const AFF_REL = 'sponsored nofollow noopener', affUrl = (u, k) => (window.DDR && DDR.affUrl ? DDR.affUrl(u, k) : u);
  const addMonths = (m, n) => { const y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + n; return (y + Math.floor(mo / 12)) + '-' + pad(((mo % 12) + 12) % 12 + 1); };

  let S = null, byId = {}, view = 'year', month = thisMonth, all = null, gated = false;
  const ro = false;   // §6x row 2: nobody's plans are read-only any more (kept so the drawing code reads as before)
  let plus = 'pending';   // static/plus.js: 'open' | 'member' | 'guest'; words only
  let calMonth = thisMonth, calSel = '', opened = false;   // the calendar (row 24b): the month shown and the day picked

  /* ---------- put everything together ---------- */
  function gather() {
    const d = L.load(), live = L.live(d);
    const entries = live.filter(it => it.date || it.month).map(it => {
      const a = it.cid ? byId[it.cid] : null;
      return { id: it.id, title: it.cid ? (a ? a.title : null) : it.title, item: it, activity: a || null };
    }).filter(e => e.title);   // an activity we no longer list has no title to show; it stays on the list page
    all = P.combine(entries, S, { today });
    all.undated = live.filter(it => !it.date && !it.month && it.status !== 'done').length;
    all.items = Object.fromEntries(live.map(it => [it.id, it]));
  }
  const planOf = id => all.plans.find(p => p.id === id);
  const link = p => (p.cid ? '/list/' + encodeURIComponent(p.cid) + '/#plan' : '/list/#mine');

  /* ---------- the clashes box ---------- */
  function drawClashes() {
    const box = $('[data-my-clashes]');
    box.hidden = !all.clashes.length;
    $('[data-my-clash-list]').innerHTML = all.clashes.map(c => '<li>' + esc(c.text) + ' <span class="my-cl-links">'
      + c.ids.map(id => { const p = planOf(id); return '<a href="' + link(p) + '">Change the date for ' + esc(p.title) + '</a>'; }).join(' ') + '</span></li>').join('');
  }

  /* ---------- the year: one card per month ---------- */
  function months() {
    let last = addMonths(thisMonth, 11);
    all.plans.forEach(p => { const m = (p.until || p.date || p.month + '-01').slice(0, 7); if (m > last) last = m; });
    const out = []; for (let m = thisMonth; m <= last && out.length < 37; m = addMonths(m, 1)) out.push(m);
    return out;
  }
  function drawYear() {
    const clashDays = new Set(all.clashes.filter(c => c.kind === 'day').map(c => c.date));
    const overlaps = new Set([].concat(...all.clashes.filter(c => c.kind === 'span').map(c => c.ids)));
    $('[data-my-grid]').innerHTML = months().map(m => {
      const days = all.steps.filter(s => s.id === 'day' && onMonth(s, m));
      const inM = all.steps.filter(s => s.id !== 'day' && s.date.slice(0, 7) === m);
      const prep = inM.filter(s => !s.week), ses = inM.filter(s => s.week);
      const open = prep.filter(s => !s.done && s.date >= today).length, sopen = ses.filter(s => !s.done && s.date >= today).length;
      const things = days.map(s => {
        const p = planOf(s.pid);
        return '<li class="my-thing' + (p.status === 'done' ? ' is-done' : '') + '"><span class="my-when">' + (s.by_month ? 'Some time this month' : '<time datetime="' + s.date + '">' + esc(daysText(s)) + '</time>') + '</span> '
          + '<a href="' + link(p) + '">' + esc(p.title) + '</a>' + (p.status === 'done' ? ' <span class="pl-tag">Done</span>' : '') + (clashDays.has(s.date) && !s.by_month ? ' <span class="pl-tag my-tag-clash">Same day</span>' : overlaps.has(s.pid) && !s.by_month ? ' <span class="pl-tag my-tag-clash">Overlaps</span>' : '') + '</li>';
      }).join('');
      const label = P.monthYear(m);
      return '<li class="my-card' + (days.length ? ' has-day' : '') + '"><h3 class="h4">' + esc(label) + '</h3>'
        + (things ? '<ul class="my-things">' + things + '</ul>' : '<p class="meta">' + (inM.length ? 'Getting ready' : 'Nothing planned') + '</p>')
        + (prep.length ? '<p class="meta">' + prep.length + (prep.length === 1 ? ' step' : ' steps') + ' to get ready' + (open && open < prep.length ? ', ' + open + ' still to do' : '') + '</p>' : '')
        + (ses.length ? '<p class="meta">' + ses.length + (ses.length === 1 ? ' training session' : ' training sessions') + (sopen && sopen < ses.length ? ', ' + sopen + ' still to do' : '') + '</p>' : '')
        + (days.length || inM.length ? '<button type="button" class="chip my-open" data-my-goto="' + m + '">See ' + esc(P.MONTHS[+m.slice(5) - 1]) + '<span class="sr-only"> ' + m.slice(0, 4) + '</span></button>' : '')
        + '</li>';
    }).join('');
  }

  /* ---------- one month, every step ---------- */
  function linkHtml(l) {
    const aff = l.aff || null, reg = l.region === 'uk' ? ' <span class="fl-reg">UK</span>' : l.region === 'us' ? ' <span class="fl-reg">US</span>' : '';
    return '<li><a href="' + esc(aff ? affUrl(l.url, aff) : l.url) + '" target="_blank" rel="' + (aff ? AFF_REL : 'noopener') + '">' + esc(l.label) + '</a>' + reg + (l.why ? '<span class="pl-lwhy">' + esc(l.why) + '</span>' : '') + '</li>';
  }
  /* Where it is and getting there (Planner Plus day 8): opens from the day; the place is changed on the activity's plan page */
  function tripHtml(p, s) {
    const T = S.trip, a = p.cid ? byId[p.cid] : null; if (!T || !a) return '';
    const it = all.items[p.id] || {}, r = P.trip(a, S, Object.assign({ place: it.where || '', when: p.plan.label, date: p.plan.date, until: p.plan.until, by_month: p.plan.by_month }, p.plan.until ? { from: P.longDate(p.plan.date), to: P.longDate(p.plan.until) } : {}));
    let h = '<details class="pl-trip my-trip"><summary>' + esc(r.head) + '</summary>';
    if (r.needs) return h + '<p class="meta"><a href="' + link(p) + '">' + esc(T.my_needs) + '</a></p></details>';
    h += '<p class="pl-where"><strong>' + esc(T.where_label) + ':</strong> ' + esc(r.label) + '</p>' + (r.note ? '<p class="pl-detail">' + esc(r.note) + '</p>' : '');
    if (r.source) h += '<p class="meta">' + esc(T.where_source).replace('{label}', '<a href="' + esc(r.source.url) + '" target="_blank" rel="noopener">' + esc(r.source.label) + '</a>').replace('{checked}', esc(P.longDate(r.source.checked))) + '</p>';
    return h + '<ul class="pl-links">' + r.where.map(linkHtml).join('') + '</ul><p class="pl-wkh">' + esc(T.getting) + '</p><p class="meta">' + esc(r.help) + '</p><ul class="pl-links">' + r.getting.map(linkHtml).join('') + '</ul>' + stayEatHtml(r, T) + nearHtml(r, T, p) + '</details>';
  }
  /* While you're there and Goes well with (Planner Plus day 10), as on the activity's plan page */
  const ex = p => P.extras(byId[p.cid], S, { plan: p.plan, items: all.items, acts: byId, today });
  function xHtml(e, T) {
    let h = '<li class="pl-x" data-my-x="' + esc(e.id) + '"><p class="pl-xt"><a href="' + esc(e.url) + '" data-my-xt>' + esc(e.title) + '</a>'
      + (e.area ? ' <span class="pl-lwhy pl-xarea">' + esc(fill(T.near_area, { area: e.area })) + '</span>' : '') + '</p>';
    if (e.planned) h += '<p class="meta">' + esc(fill(T.added, { when: e.planned })) + ' · <a href="' + esc(e.url) + '#plan">' + esc(T.see_plan) + '</a></p>';
    else if (e.when && !ro) h += '<p class="pl-acts"><button type="button" class="btn btn-small btn-ghost" data-my-add="' + esc(e.id) + '" data-my-when="' + esc(JSON.stringify(e.when)) + '"' + (e.with ? ' data-my-with="' + esc(e.with) + '"' : '') + '>'
      + esc(T.add) + ' <span class="pl-xwhen">' + esc(fill(T.add_on, { when: e.when.date ? P.longDate(e.when.date) : P.monthYear(e.when.month) })) + '</span></button></p>';
    else h += '<p class="meta"><a href="' + esc(e.url) + '#plan">' + esc(T.pick_date) + '</a>' + (e.pick === 'event' ? ': ' + esc(T.pick_why_event) : e.pick === 'fixed' ? ': ' + esc(T.pick_why_fixed) : e.pick === 'long' ? ': ' + esc(T.pick_why_long) : '') + '</p>';
    return h + '</li>';
  }
  function nearHtml(r, T, p) {
    if (!r.near || !T.near) return '';
    const x = ex(p), n = x.nearby;
    let h = '<p class="pl-wkh">' + esc(T.near) + '</p>';
    if (n.length) h += '<p class="meta">' + esc(x.after && T.near_help_after ? T.near_help_after : T.near_help) + '</p><ul class="pl-xs">' + n.map(e => xHtml(e, T)).join('') + '</ul>';
    return h + '<p class="pl-wkh pl-wkh-sub">' + esc(r.near.head) + '</p><p class="meta">' + esc(r.near.help) + '</p><ul class="pl-links">' + r.near.links.map(linkHtml).join('') + '</ul>';
  }
  function goesHtml(p) {
    const T = S.trip; if (!T || !T.goes || !p.cid || !byId[p.cid] || !p.plan || p.plan.status !== 'ok') return '';
    const g = ex(p).goes; if (!g.length) return '';
    return '<details class="pl-trip my-trip my-goes"><summary>' + esc(T.goes) + '</summary><p class="meta">' + esc(T.goes_help) + '</p><ul class="pl-xs">' + g.map(e => xHtml(e, T)).join('') + '</ul></details>';
  }
  /* Where to stay and where to eat (Planner Plus day 9), as on the activity's plan page */
  function stayEatHtml(r, T) {
    let h = '';
    if (r.stay) {
      const body = '<p class="meta">' + esc(r.stay.help) + '</p><ul class="pl-links">' + r.stay.links.map(linkHtml).join('') + '</ul>'
        + (r.stay.more.length ? '<p class="pl-wkh pl-wkh-sub">' + esc(T.stay_more) + '</p><ul class="pl-links">' + r.stay.more.map(linkHtml).join('') + '</ul>' : '');
      h += r.stay.open ? '<p class="pl-wkh">' + esc(T.stay) + '</p>' + body
        : '<details class="pl-stay"><summary>' + esc(T.stay) + ': ' + esc(T.stay_fold) + '</summary>' + body + '</details>';
    }
    if (r.eat) h += '<p class="pl-wkh">' + esc(T.eat) + '</p><p class="meta">' + esc(r.eat.help) + '</p><ul class="pl-links">' + r.eat.links.map(linkHtml).join('') + '</ul>';
    return h;
  }
  function stepHtml(s, n, inPanel) {
    const p = planOf(s.pid), gone = s.date < today && !s.done, uid = 'my-s' + n;
    if (s.bare) {
      return '<li class="pl-step is-day" data-strand="day"><p class="pl-date"><time datetime="' + s.date + '">' + esc(s.by_month ? 'Some time this month' : daysText(s)) + '</time> <span class="pl-tag">The day</span>' + (p.status === 'done' ? ' <span class="pl-tag">Done</span>' : '') + '</p>'
        + '<p class="pl-text">' + esc(s.text) + '</p>'
        + '<p class="pl-why">' + (p.cid ? 'No get-ready plan saved for this yet. <a href="' + link(p) + '">Get the steps: Add to my year</a>' : 'One of your own, so there is no get-ready plan for it. <a href="/list/#mine">Change it on your list</a>') + '</p></li>';
    }
    // where it may move: judged from where the plan first put it, so a step moved once can still be moved again
    const w = s.done ? null : P.window(p.plan, Object.assign({}, s, { date: s.moved ? s.moved.from : s.date }), today) || P.window(p.plan, s, today);
    const after = (s.moved ? s.moved.from : s.date) > p.plan.date;
    const links = s.links || [], items = s.items || [];
    return '<li class="pl-step' + (s.strand === 'day' ? ' is-day' : '') + (gone ? ' is-gone' : '') + (s.done ? ' is-done' : '') + '" data-strand="' + esc(s.strand) + '" data-pid="' + esc(s.pid) + '" data-sid="' + esc(s.id) + '">'
      + '<p class="pl-date"><time datetime="' + s.date + '">' + esc(s.by_month && s.strand === 'day' ? 'Some time this month' : s.strand === 'day' ? daysText(s) : dayText(s.date)) + '</time> <span class="pl-tag">' + esc(STRAND[s.strand] || s.strand) + '</span>'
      + (s.moved ? ' <span class="pl-tag my-tag-moved">Moved</span>' : '') + (gone ? ' <span class="pl-tag pl-tag-gone">Gone by</span>' : '') + '</p>'
      + (s.strand === 'day' ? '<p class="pl-text"><a href="' + link(p) + '">' + esc(s.text) + '</a></p>' : '<p class="my-for"><a href="' + link(p) + '">' + esc(p.title) + '</a></p><p class="pl-text">' + esc(s.text) + '</p>')
      + (s.detail ? '<p class="pl-detail">' + esc(s.detail) + '</p>' : '')
      + (links.length ? '<ul class="pl-links">' + links.map(linkHtml).join('') + '</ul>' : '')
      + (items.length ? P.kitItemsHtml(items, S.notes, { esc, aff: affUrl, pid: s.pid, tick: !ro }) : '')
      + (s.picks ? P.picksHtml(s.picks, S.picks, { esc, aff: u => affUrl(u, 'amazon') }) : '')
      // a stay that began in an earlier month: point back to it rather than repeating "everything above is ready"
      + (s.strand === 'day' && s.until && !inPanel && view === 'month' && s.date.slice(0, 7) !== month
        ? '<p class="pl-why">Your stay began in ' + esc(P.MONTHS[+s.date.slice(5, 7) - 1]) + '. <button type="button" class="linklike" data-my-goto="' + s.date.slice(0, 7) + '">See ' + esc(P.monthYear(s.date.slice(0, 7))) + '</button> for the steps to get ready.</p>'
        : s.why ? '<p class="pl-why"><span>Why then:</span> ' + esc(s.why) + '</p>' : '')
      + (s.moved ? '<p class="pl-why my-moved">' + esc(s.moved.why) + '</p>' : '')
      + (s.with ? '<p class="meta my-with">' + esc(s.with) + '</p>' : '')
      + (s.strand === 'day' ? tripHtml(p, s) + goesHtml(p) : ro ? '' : '<div class="my-acts">'
        + '<label class="my-tick"><input type="checkbox" data-my-tick' + (s.done ? ' checked' : '') + '> Done<span class="sr-only">: ' + esc(s.text) + '</span></label>'
        + (w ? '<details class="my-move"><summary>Move this step</summary><div class="my-move-in"><label for="' + uid + '">Move to</label> <input type="date" id="' + uid + '" min="' + w.min + '" max="' + w.max + '" value="' + s.date + '" data-my-to> '
          + '<button type="button" class="btn btn-small" data-my-shift>Move</button>' + (s.moved && s.moved.by === 'you' ? ' <button type="button" class="btn btn-small btn-ghost" data-my-back>Put it back</button>' : '')
          + '<p class="meta">Between ' + esc(P.longDate(w.min)) + ' and ' + esc(P.longDate(w.max)) + ', so it stays ' + (after ? 'after the day.' : 'before the day.') + '</p></div></details>' : '')
        + '</div>')
      + '</li>';
  }
  /* the engine's training sessions (day 6): one block per plan and week, each session with its own Done box */
  function weekHtml(s, steps, n) {
    const p = planOf(s.pid), tr = p.plan.train, wk = tr.list[s.week - 1];
    const ss = steps.filter(x => x.pid === s.pid && x.week === s.week), done = ss.filter(x => x.done).length;
    const first = ss[0].date, last = ss[ss.length - 1].date;
    return '<li class="pl-step pl-week' + (done === ss.length ? ' is-done' : '') + '" data-strand="train">'
      + '<p class="pl-date"><time datetime="' + first + '">' + esc(first === last ? dayText(first) : dayText(first) + ' to ' + dayText(last)) + '</time> <span class="pl-tag">Train</span>'
      + (done ? ' <span class="pl-tag">' + done + ' of ' + ss.length + ' done</span>' : '') + '</p>'
      + '<p class="my-for"><a href="' + link(p) + '">' + esc(p.title) + '</a></p>'
      + '<p class="pl-text">' + esc(fill(S.notes.train_week, { w: s.week, weeks: tr.weeks, head: wk.head })) + '</p>'
      + '<p class="pl-detail">' + esc(wk.bullets[0]) + '</p>'
      + '<details class="pl-wk"' + (ss.some(x => x.date === today) ? ' open' : '') + '><summary>The ' + ss.length + (ss.length === 1 ? ' session' : ' sessions') + (wk.from.slice(0, 7) !== month || wk.to.slice(0, 7) !== month ? ' of this week in ' + P.MONTHS[+month.slice(5) - 1] : ' this week') + ', and why</summary><ol class="pl-sessions">'
      + ss.map(x => { const gone = x.date < today && !x.done; return '<li class="pl-ses' + (x.done ? ' is-done' : '') + (gone ? ' is-gone' : '') + '" data-pid="' + esc(x.pid) + '" data-sid="' + esc(x.id) + '">'
        + '<p class="pl-date"><time datetime="' + x.date + '">' + esc(dayText(x.date)) + '</time>' + (gone ? ' <span class="pl-tag pl-tag-gone">Gone by</span>' : '') + '</p>'
        + '<p class="pl-stext">' + esc(x.text) + '</p>' + (x.detail ? '<p class="pl-detail">' + esc(x.detail) + '</p>' : '')
        + '<p class="pl-why"><span>Why:</span> ' + esc(x.why) + '</p>'
        + (ro ? '' : '<div class="my-acts"><label class="my-tick"><input type="checkbox" data-my-tick' + (x.done ? ' checked' : '') + '> Done<span class="sr-only">: ' + esc(dayText(x.date) + ', ' + x.text) + '</span></label></div>') + '</li>'; }).join('')
      + '</ol>' + (wk.bullets.length > 1 ? '<p class="pl-wkh">Why this week looks like this</p><ul class="pl-wkwhy">' + wk.bullets.slice(1).map(b => '<li>' + esc(b) + '</li>').join('') + '</ul>' : '')
      + '</details></li>';
  }
  const fill = (t, v) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
  function listHtml(steps, n0) {
    let n = n0; const seen = new Set();
    return steps.map(s => {
      if (s.week) { const k = s.pid + '|' + s.week; if (seen.has(k)) return ''; seen.add(k); return weekHtml(s, steps, n++); }
      return stepHtml(s, n++);
    }).join('');
  }
  function drawMonth(focus) {
    const ms = months(), first = all.steps.length && all.steps[0].date.slice(0, 7) < thisMonth ? all.steps[0].date.slice(0, 7) : thisMonth, last = ms[ms.length - 1];
    if (month < first) month = first; if (month > last) month = last;
    $('[data-my-mtitle]').textContent = P.monthYear(month);
    const prev = addMonths(month, -1), next = addMonths(month, 1), bp = $('[data-my-step="-1"]'), bn = $('[data-my-step="1"]');
    bp.hidden = prev < first; bn.hidden = next > last;
    $('[data-my-prev]').textContent = P.MONTHS[+prev.slice(5) - 1]; $('[data-my-next]').textContent = P.MONTHS[+next.slice(5) - 1];
    const steps = all.steps.filter(s => onMonth(s, month));
    // a month plan's "day" is the month itself, so it heads the month rather than sitting on the 1st
    const head = steps.filter(s => s.strand === 'day' && s.by_month), rest = steps.filter(s => !(s.strand === 'day' && s.by_month));
    let html = '', n = 0;
    if (head.length) html += '<h3 class="pl-month">Some time this month</h3><ol class="pl-steps">' + head.map(s => stepHtml(s, n++)).join('') + '</ol>';
    if (rest.length) html += (head.length ? '<h3 class="pl-month">Day by day</h3>' : '') + '<ol class="pl-steps">' + listHtml(rest, n) + '</ol>';
    if (!steps.length) html = '<p class="meta">Nothing planned this month.</p>';
    $('[data-my-mbody]').innerHTML = html;
    if (focus) { const sec = $('[data-my-month]'); sec.focus({ preventScroll: true }); sec.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' }); }
  }

  /* ---------- the calendar (Robin, 21 Nov 2026; RUNBOOK §6t row 24b) ----------
     A month grid, Monday first, above the year and month views, from the same steps (all.steps from DDRPlan.combine):
     each planned day shows its activity as a coloured bar (one bar across the days of a stay), and a dot marks a day
     with steps to get ready (training sessions included). Every day is a real button; the arrow keys move between days
     (Home and End: start and end of the week; Page Up and Page Down: a month), Enter or a tap opens the day under the
     grid with its plans and steps, ticks and moves as in the month view. Read-only plans show the same grid. */
  const FULL_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const isoOf = d => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  const addDays = (iso, n) => { const d = P.parse(iso); d.setUTCDate(d.getUTCDate() + n); return isoOf(d); };
  const longDay = iso => { const d = P.parse(iso); return FULL_DAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + P.MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
  const covers = (s, d) => s.strand === 'day' && !s.by_month && (s.date === d || (!!s.until && s.date <= d && s.until >= d));
  const catOf = p => (p && p.cid && byId[p.cid] ? byId[p.cid].category : '');
  function calRange() {   // from the earliest step (or this month) to the last month the year view shows
    const ms = months(), first = all.steps.length && all.steps[0].date.slice(0, 7) < thisMonth ? all.steps[0].date.slice(0, 7) : thisMonth;
    return [first, ms[ms.length - 1]];
  }
  function dayInfo(d) {
    const days = all.steps.filter(s => covers(s, d)), prep = all.steps.filter(s => s.strand !== 'day' && s.date === d);
    return { days, prep: prep.filter(s => !s.week), ses: prep.filter(s => s.week) };
  }
  function drawCal(focusDay) {
    const [lo, hi] = calRange();
    if (calMonth < lo) calMonth = lo; if (calMonth > hi) calMonth = hi;
    $('[data-cal-title]').textContent = P.monthYear(calMonth); $('[data-cal-cap]').textContent = P.monthYear(calMonth);
    const prev = addMonths(calMonth, -1), next = addMonths(calMonth, 1);
    const bp = $('[data-cal-step="-1"]'), bn = $('[data-cal-step="1"]');
    bp.hidden = prev < lo; bn.hidden = next > hi;
    $('[data-cal-prev]').textContent = P.MONTHS[+prev.slice(5) - 1]; $('[data-cal-next]').textContent = P.MONTHS[+next.slice(5) - 1];
    // month plans ("some time in"): one line above the grid, since they have no day of their own
    const mp = all.steps.filter(s => s.strand === 'day' && s.by_month && s.date.slice(0, 7) === calMonth);
    const mb = $('[data-cal-mplans]'); mb.hidden = !mp.length;
    mb.innerHTML = mp.length ? '<strong>Some time this month:</strong> ' + mp.map(s => { const pl = planOf(s.pid); return '<a href="' + link(pl) + '"><span class="cal-mdot" data-cat="' + esc(catOf(pl)) + '" aria-hidden="true"></span>' + esc(pl.title) + '</a>'; }).join(', ') : '';
    const first = P.parse(calMonth + '-01'), lead = (first.getUTCDay() + 6) % 7;   // Monday first
    const dim = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    const inMonth = d => d.slice(0, 7) === calMonth;
    let tab = calSel && inMonth(calSel) ? calSel : inMonth(today) ? today : calMonth + '-01';
    let html = '<tr>' + '<td class="cal-blank"></td>'.repeat(lead);
    for (let i = 1; i <= dim; i++) {
      const d = calMonth + '-' + pad(i), col = (lead + i - 1) % 7, info = dayInfo(d);
      if (col === 0 && i > 1) html += '</tr><tr>';
      const bars = info.days.slice(0, 2).map(s => {
        const pl = planOf(s.pid), start = s.date === d || col === 0 || i === 1;   // the name at the start of the bar and of each week
        return '<span class="cal-bar' + (s.date === d ? ' is-start' : '') + (!s.until || s.until === d ? ' is-end' : '') + (pl.status === 'done' ? ' is-done' : '') + '" data-cat="' + esc(catOf(pl)) + '">'
          + (start ? '<span class="cal-bt">' + esc(pl.title) + '</span>' : '') + '</span>';
      }).join('') + (info.days.length > 2 ? '<span class="cal-more">+' + (info.days.length - 2) + '</span>' : '');
      const nPrep = info.prep.length, nSes = info.ses.length;
      const words = [longDay(d) + (d === today ? ', today' : '')]
        .concat(info.days.map(s => planOf(s.pid).title + (s.until ? ' (' + daysText(s) + ')' : '')))
        .concat(nPrep ? [nPrep + (nPrep === 1 ? ' step' : ' steps') + ' to get ready'] : [])
        .concat(nSes ? [nSes + (nSes === 1 ? ' training session' : ' training sessions')] : []);
      if (!info.days.length && !nPrep && !nSes) words.push('nothing planned');
      html += '<td><button type="button" class="cal-day' + (d === today ? ' is-today' : '') + (d === calSel ? ' is-sel' : '') + (d < today ? ' is-past' : '') + (info.days.length ? ' has-day' : '') + '" data-cal-day="' + d + '" aria-pressed="' + (d === calSel) + '"' + (d === today ? ' aria-current="date"' : '') + ' tabindex="' + (d === tab ? 0 : -1) + '" aria-label="' + esc(words.join('. ')) + '">'
        + '<span class="cal-n" aria-hidden="true">' + i + '</span>' + (bars ? '<span class="cal-bars" aria-hidden="true">' + bars + '</span>' : '')
        + (nPrep || nSes ? '<span class="cal-dot" aria-hidden="true"></span>' : '') + '</button></td>';
    }
    html += '<td class="cal-blank"></td>'.repeat((7 - (lead + dim) % 7) % 7) + '</tr>';
    $('[data-cal-body]').innerHTML = html;
    drawPanel();
    if (focusDay) { const b = $('[data-cal-day="' + focusDay + '"]'); if (b) b.focus(); }
  }
  function sesHtml(x) {   // one training session in the day panel, with its Done box (as in the month view's weeks)
    const p = planOf(x.pid), gone = x.date < today && !x.done, tr = p.plan && p.plan.train;
    return '<li class="pl-step pl-ses' + (x.done ? ' is-done' : '') + (gone ? ' is-gone' : '') + '" data-strand="train" data-pid="' + esc(x.pid) + '" data-sid="' + esc(x.id) + '">'
      + '<p class="pl-date"><span class="pl-tag">Train</span>' + (tr ? ' <span class="meta">' + esc(fill(S.notes.train_week, { w: x.week, weeks: tr.weeks, head: tr.list[x.week - 1].head })) + '</span>' : '') + (gone ? ' <span class="pl-tag pl-tag-gone">Gone by</span>' : '') + '</p>'
      + '<p class="my-for"><a href="' + link(p) + '">' + esc(p.title) + '</a></p><p class="pl-text">' + esc(x.text) + '</p>' + (x.detail ? '<p class="pl-detail">' + esc(x.detail) + '</p>' : '')
      + '<p class="pl-why"><span>Why:</span> ' + esc(x.why) + '</p>'
      + (ro ? '' : '<div class="my-acts"><label class="my-tick"><input type="checkbox" data-my-tick' + (x.done ? ' checked' : '') + '> Done<span class="sr-only">: ' + esc(x.text) + '</span></label></div>') + '</li>';
  }
  function drawPanel() {
    const box = $('[data-cal-panel]');
    if (!calSel || calSel.slice(0, 7) !== calMonth) { box.innerHTML = '<p class="meta cal-hint">Tap a day to see its plans and the steps to get ready.</p>'; return; }
    const info = dayInfo(calSel);
    let n = 5000;   // ids apart from the month view's
    const items = info.days.map(s => stepHtml(s, n++, true)).concat(info.prep.map(s => stepHtml(s, n++, true))).concat(info.ses.map(sesHtml));
    box.innerHTML = '<h3 class="cal-dayh" tabindex="-1">' + esc(longDay(calSel)) + (calSel === today ? ' <span class="pl-tag">Today</span>' : '') + '</h3>'
      + (items.length ? '<ol class="pl-steps">' + items.join('') + '</ol>' : '<p class="meta">Nothing planned on this day. <a href="/list/">Find something in Things to do</a>.</p>');
  }
  function pickDay(d, focus) {
    calSel = d; calMonth = d.slice(0, 7);
    const inf = dayInfo(d), n = inf.days.length + inf.prep.length + inf.ses.length, say = $('[data-cal-say]');   // a short line for screen readers, not the whole panel
    if (say) { say.textContent = ''; setTimeout(() => { say.textContent = longDay(d) + ': ' + (n ? n + (n === 1 ? ' thing' : ' things') + ' below the calendar.' : 'nothing planned.'); }, 30); }
    try { history.replaceState(null, '', '#' + d); } catch (e) {}
    drawCal(focus ? d : null);
  }

  /* ---------- Saved for later and Suggested for you (Robin, 25 Nov 2026) ----------
     The list's undated activities, each with a time it could fit (DDRPlan.fit: its own best months, skipping months that
     already have a plan), and up to six suggestions (DDRPlan.ideas: goes well with the list, or in season soon). Add to
     my year uses the same handler as everywhere on this page; Save for later only adds to the list (free, so it works
     read-only too). The member's country: the one their list's activities are in, else their time zone, else none. */
  function country() {
    const c = {}; L.live(L.load()).forEach(it => { const a = it.cid && byId[it.cid]; if (a && a.country) c[a.country] = (c[a.country] || 0) + 1; });
    const k = Object.keys(c).sort((x, y) => c[y] - c[x]); if (k.length) return k[0];
    let tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    return tz === 'Europe/London' ? 'GB' : /^America\/(New_York|Chicago|Denver|Phoenix|Los_Angeles|Anchorage|Detroit|Boise|Indiana|Kentucky|North_Dakota)|^Pacific\/Honolulu/.test(tz) ? 'US' : '';
  }
  function whenWords(f, a) {
    const at = f.date ? P.longDate(f.date) : P.monthYear(f.month);
    const base = f.why === 'fixed' ? 'Next date we found: ' + at + '. Check it with the organiser before you book.'
      : f.why === 'season' ? 'Best ' + P.monthsText((a.dates && a.dates.months) || a.when) + '.' : 'Any time of year.';
    return base + (f.free && f.why !== 'fixed' ? ' ' + P.monthYear((f.month || f.date).slice(0, 7)) + ' has nothing planned yet.' : '')
      + (f.soon && f.why === 'season' ? ' That is sooner than our usual run-up, so start soon.' : '');
  }
  function ideaHtml(a, f, why, canSave) {
    const url = '/list/' + encodeURIComponent(a.id) + '/', at = f.date ? P.longDate(f.date) : P.monthYear(f.month);
    return '<li class="my-idea"><p class="my-idea-t"><a href="' + url + '">' + esc(a.title) + '</a></p>'
      + '<p class="meta">' + esc((why ? why + ' ' : '') + whenWords(f, a)) + '</p><p class="pl-acts">'
      + (ro ? '<a class="btn btn-small btn-ghost" href="' + url + '#plan">See it</a>'
        : '<button type="button" class="btn btn-small" data-my-add="' + esc(a.id) + '" data-my-when="' + esc(JSON.stringify(f.date ? { date: f.date } : { month: f.month })) + '">Add to my year <span class="pl-xwhen">for ' + esc(at) + '</span></button>'
          + '<a class="my-idea-other" href="' + url + '#plan">Choose another time</a>')
      + (canSave ? '<button type="button" class="btn btn-small btn-ghost" data-my-save="' + esc(a.id) + '">Save for later</button>' : '')
      + '</p></li>';
  }
  function drawIdeas() {
    const live = L.live(L.load());
    const busy = new Set(all.steps.filter(x => x.id === 'day').map(x => x.date.slice(0, 7)));
    const und = live.filter(it => !it.date && !it.month && it.status !== 'done');
    const shown = und.slice(0, 10);
    $('[data-my-list]').hidden = !und.length;
    $('[data-my-list-items]').innerHTML = shown.map(it => {
      const a = it.cid && byId[it.cid];
      if (!a) return '<li class="my-idea"><p class="my-idea-t">' + esc(it.title || '') + '</p><p class="meta">Your own idea. Give it a date on <a href="/list/#mine">your list</a>.</p></li>';
      const f = P.fit(a, busy, { today }); busy.add((f.month || f.date).slice(0, 7));   // one suggestion per month, so the times spread out
      return ideaHtml(a, f, '', false);
    }).join('');
    const more = $('[data-my-list-more]'); more.hidden = und.length <= shown.length;
    more.innerHTML = und.length > shown.length ? (und.length - shown.length) + ' more on <a href="/list/#mine">your list</a>.' : '';
    const id = P.ideas(S.activities, live, { today, busy, country: country(), n: 6 });
    $('[data-my-ideas]').hidden = !id.length;
    $('[data-my-ideas-help]').textContent = id.length && id[0].kind === 'goes' ? 'Picked because they go well with things on your list, at times that fit around your plans.' : 'In season in the next few months. Save one for later or add it to your year.';
    $('[data-my-idea-items]').innerHTML = id.map(x => {
      const a = byId[x.id], w = x.with && byId[x.with];
      return ideaHtml(a, { date: x.when.date, month: x.when.month, why: x.why, free: x.free, soon: x.soon }, w ? 'Goes well with ' + w.title + '.' : x.kind === 'surprise' ? S.notes.idea_surprise : '', true);
    }).join('');
  }

  /* ---------- Print my year (§6x row 21): the years with plans in them, this year or next first ---------- */
  function drawPrint() {
    const box = $('[data-my-print]'); if (!box) return;
    const wy = P.wallYears(all, { today }), years = wy.years.filter(y => P.wall(all, { year: y, today }).n);
    box.hidden = !years.length || !window.DDRYearPrint; if (box.hidden) return;
    const sel = $('[data-my-pr-year]'), was = +sel.value;
    const pick = years.includes(was) ? was : years.includes(wy.pick) ? wy.pick : years[0];
    sel.innerHTML = years.map(y => '<option value="' + y + '"' + (y === pick ? ' selected' : '') + '>' + y + '</option>').join('');
    $('[data-my-pr-ywrap]').hidden = years.length < 2;
    $('[data-my-pr]').textContent = fill(S.notes.print_btn, { year: pick });
  }
  /* ---------- the whole page ---------- */
  function draw(focus) {
    gather();
    root.removeAttribute('aria-busy'); $('[data-my-loading]').hidden = true;
    const any = all.plans.length > 0;
    $('[data-my-empty]').hidden = any || ro; $('[data-my-main]').hidden = !any; $('[data-my-rest]').hidden = !any;
    drawIdeas();
    drawDone();
    if (!any) return;
    if (!calSel && !location.hash) { const t = dayInfo(today); if (t.days.length || t.prep.length || t.ses.length) calSel = today; }   // today, when there is something on it
    if (!opened && !calSel && !location.hash) {   // open on the first month with something in it, not an empty one (review, 24 Nov 2026)
      const first = all.steps.map(x => x.date.slice(0, 7)).filter(m => m >= thisMonth).sort()[0];
      if (first && !all.steps.some(x => x.date.slice(0, 7) === thisMonth)) calMonth = first;
    }
    opened = true;
    drawWeek();
    drawCal();
    drawClashes();
    drawKit();
    drawPrint();
    $$('[data-my-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.myView === view)));
    $('[data-my-year]').hidden = view !== 'year'; $('[data-my-month]').hidden = view !== 'month';
    if (view === 'year') drawYear(); else drawMonth(focus);
    const u = $('[data-my-undated]');
    u.hidden = !all.undated; u.innerHTML = all.undated ? (all.undated === 1 ? 'One more thing on <a href="/list/#mine">your list</a> has no date yet.' : all.undated + ' more things on <a href="/list/#mine">your list</a> have no date yet.') + ' Give one a day or a month with Add to my year on its page.' : '';
    // the tour searches under "While you're there" (day 10) carry affiliate ids too
    const aff = all.steps.some(s => (s.links || []).some(l => l.aff) || (s.items || []).some(x => x.aff) || s.picks) || all.plans.some(p => p.plan && p.plan.status === 'ok' && p.away && p.cid && byId[p.cid]
      && P.trip(byId[p.cid], S, { place: (all.items[p.id] || {}).where || '', until: p.until }).near);
    const ad = $('[data-my-aff]'); ad.hidden = !(aff && view === 'month'); ad.textContent = S.notes.affiliate;
    savedLine();
    $('[data-my-calhelp]').textContent = S.notes.cal_help;
  }
  /* ---------- This week and Done this year (RUNBOOK §6x row 3, 17 Dec 2026) ----------
     This week: one row per plan not marked done (DDRPlan.thisWeek): its next step with why now and a Done box; the day
     itself when it falls this week; and, for a day gone by in the last month, "Did it happen?" with Mark it done.
     Done this year: everything marked done this year (DDRPlan.doneList), newest first, each with "Not done after all".
     The steps are the plans' own words; the words round them are content/planner.yaml → notes.week_* and done_*. */
  const WEEK_SHOW = 6;
  function weekRow(r) {
    const p = planOf(r.pid), N = S.notes, s = r.step, tickable = s && !s.bare && s.strand !== 'day' && (r.kind === 'due' || r.kind === 'waiting' || r.kind === 'next');
    const when = r.kind === 'due' ? (r.date === today ? N.week_today : dayText(r.date))
      : r.kind === 'waiting' ? fill(N.week_waiting, { day: dayText(r.date) })
      : r.kind === 'next' ? fill(N.week_next, { day: dayText(r.date) })
      : r.kind === 'day' ? fill(p.date === today ? N.week_today_day : N.week_day, { day: p.label })
      : r.kind === 'ready' ? fill(N.week_ready, { day: p.label })
      : r.kind === 'later' ? fill(p.plan ? N.week_day : N.week_later, { day: p.label })
      : fill(N.week_ask, { day: p.label });
    let h = '<li class="my-wk my-wk-' + r.kind + '"' + (tickable ? ' data-wpid="' + esc(r.pid) + '" data-wsid="' + esc(s.id) + '"' : '') + '>'
      + '<p class="my-wk-when">' + (tickable && s.strand ? '<span class="pl-tag">' + esc(STRAND[s.strand] || s.strand) + '</span> ' : '') + esc(when) + '</p>'
      + '<p class="my-for"><a href="' + link(p) + '">' + esc(p.title) + '</a></p>';
    if (tickable) {
      h += '<p class="pl-text">' + esc(s.text) + '</p>'
        + (s.why ? '<p class="pl-why"><span>' + (s.week ? 'Why:' : 'Why then:') + '</span> ' + esc(s.why) + '</p>' : '')
        + (r.more ? '<p class="meta">' + esc(fill(N.week_more, { n: r.more })) + '</p>' : '')
        + '<div class="my-acts"><label class="my-tick"><input type="checkbox" data-my-tick data-my-wtick> Done<span class="sr-only">: ' + esc(s.text) + '</span></label></div>';
      // Life happened (§6x row 16): steps gone by and not ticked can be spread over the days ahead in one go
      const cu = r.kind === 'waiting' ? P.catchUp(all, r.pid, { today, busy: S.busy }) : null;
      if (cu && cu.moves.length) h += '<p class="meta my-catch-help">' + esc(fill(N.catch_help, { day: p.label })) + '</p><p class="pl-acts"><button type="button" class="btn btn-small btn-ghost" data-my-catch="' + esc(r.pid) + '">'
        + esc(cu.moves.length === 1 ? N.catch_btn_one : fill(N.catch_btn, { n: cu.moves.length })) + '<span class="sr-only">: ' + esc(p.title) + '</span></button></p>';
    } else if (r.kind === 'ask' || (r.kind === 'day' && (p.date || p.month + '-01') <= today)) {
      h += '<p class="pl-acts"><button type="button" class="btn btn-small" data-my-mark="' + esc(r.pid) + '">' + esc(N.week_mark) + '<span class="sr-only">: ' + esc(p.title) + '</span></button>'
        + (r.kind === 'ask' ? '<a class="my-idea-other" href="' + link(p) + '">' + esc(N.week_newdate) + '<span class="sr-only">: ' + esc(p.title) + '</span></a>' : '') + '</p>';
    } else if (r.kind === 'later' && p.cid) {   // a date with no saved plan; or a saved plan whose date gave no steps
      h += '<p class="pl-acts"><a class="my-idea-other" href="' + link(p) + '">' + esc(p.plan ? N.week_see : N.week_steps) + '<span class="sr-only">: ' + esc(p.title) + '</span></a></p>';
    }
    return h + '</li>';
  }
  function drawWeek() {
    const box = $('[data-my-week]'); if (!box) return;
    const rows = P.thisWeek(all, { today });
    box.hidden = !rows.length; if (!rows.length) return;
    $('[data-my-week-h]').textContent = S.notes.week_head;
    $('[data-my-week-help]').textContent = S.notes.week_help;
    $('[data-my-week-items]').innerHTML = rows.slice(0, WEEK_SHOW).map(weekRow).join('');
    const rest = $('[data-my-week-rest]'), n = rows.length - WEEK_SHOW;
    rest.hidden = n <= 0; rest.textContent = n > 0 ? fill(S.notes.week_rest, { n }) : '';
  }
  const titleOf = it => (it.cid ? (byId[it.cid] ? byId[it.cid].title : '') : it.title);
  function doneRow(x) {
    const it = x.item, t = titleOf(it); if (!t) return '';
    const on = /^\d{4}-\d{2}$/.test(x.on) ? P.monthYear(x.on) : dayText(x.on);
    return '<li class="my-done-i"><span class="my-done-on"><time datetime="' + esc(x.on) + '">' + esc(on) + '</time>' + (x.planned ? ' <span class="meta">(' + esc(S.notes.done_planned) + ')</span>' : '') + '</span> '
      + (it.cid ? '<a href="/list/' + encodeURIComponent(it.cid) + '/">' + esc(t) + '</a>' : '<span>' + esc(t) + '</span>')
      + ' <button type="button" class="linklike my-undo" data-my-undone="' + esc(it.id) + '">' + esc(S.notes.done_undo) + '<span class="sr-only">: ' + esc(t) + '</span></button>'
      + (it.cid ? '<div class="my-felt" role="group" aria-label="' + esc(S.notes.felt_q + ' ' + t) + '"><span aria-hidden="true">' + esc(S.notes.felt_q) + '</span> ' + ['more', 'glad', 'no'].map(k => '<button type="button" class="chip" data-my-felt="' + k + '" data-id="' + esc(it.id) + '" aria-pressed="' + (it.felt === k) + '">' + esc(S.notes['felt_' + k]) + '</button>').join('') + '</div>' : '') + '</li>';
  }
  function drawDone() {
    const box = $('[data-my-done]'); if (!box) return;
    const live = L.live(L.load()), y = +today.slice(0, 4);
    const now = P.doneList(live, { year: y }).map(doneRow).filter(Boolean), last = P.doneList(live, { year: y - 1 }).map(doneRow).filter(Boolean);
    box.hidden = !now.length && !last.length; if (box.hidden) return;
    // early in a new year, with nothing done yet, the section looks back at last year rather than heading an empty list (1 Jan 2027)
    const back = !now.length && !!S.notes.done_head_back;
    $('[data-my-done-h]').textContent = back ? fill(S.notes.done_head_back, { year: y - 1 }) : S.notes.done_head;
    $('[data-my-done-help]').textContent = now.length ? fill(S.notes.done_help, { year: y }) : back ? fill(S.notes.done_help_back, { year: y - 1, next: y }) : '';
    $('[data-my-done-help]').hidden = !now.length && !back;
    $('[data-my-done-items]').innerHTML = now.join('');
    $('[data-my-done-items]').hidden = !now.length;
    const lw = $('[data-my-done-lastwrap]'); lw.hidden = !last.length;
    $('[data-my-done-lastsum]').textContent = fill(S.notes.done_last, { year: y - 1, n: last.length });
    $('[data-my-done-last]').innerHTML = last.join('');
    if (!now.length && last.length) lw.open = true;   // early in a new year, last year's list is the one to see
    const rb = $('[data-my-review]:not([data-my-review-last])');
    if (rb) { rb.hidden = !now.length || !window.DDRYearReview; rb.dataset.year = y; rb.textContent = fill(S.notes.review_open, { year: y }); }
    const rl = $('[data-my-review-last]');   // last year's picture stays on offer after New Year (31 Dec 2026)
    if (rl) { rl.hidden = !last.length || !window.DDRYearReview; rl.dataset.year = y - 1; rl.textContent = fill(S.notes.review_open, { year: y - 1 }); }
    const rv = $('[data-my-rev]'); if (rv && !rv.hidden && window.DDRYearReview) DDRYearReview.close(rv);   // review: never an old picture
  }
  /* ---------- the kit list (Robin, 17 Dec 2026: "kit lists on the planner; planning should be seamless") ----------
     Every item the plans still to come say to get (DDRPlan.kitList), once each, with the plans that need it and when by.
     "Got it" here ticks it in every plan that needs it; the plan's kit step then shows Done once all its items are got. */
  function kitRow(k) {
    const by = k.need.filter(n => !n.got).length ? k.need.filter(n => !n.got) : k.need;
    const titles = by.map(n => '<a href="' + link(planOf(n.pid)) + '">' + esc(n.title) + '</a>');
    const tt = titles.length < 3 ? titles.join(' and ') : titles.slice(0, -1).join(', ') + ' and ' + titles[titles.length - 1];
    const byLine = '<p class="meta my-kit-by">' + esc(S.notes.kit_list_by).replace('{date}', () => esc(dayText(k.by))).replace('{titles}', () => tt) + '</p>';
    // each plan's own reason when they differ (they are the activities' own words, review 17 Dec 2026)
    const whys = [...new Set(k.need.map(n => n.why))];
    const item = { key: k.key, name: k.name, url: k.url, aff: k.aff, type: k.type, got: k.got, why: k.why };
    if (whys.length > 1) item.whys = k.need.filter((n, i, a) => a.findIndex(m => m.why === n.why) === i).map(n => n.title + ': ' + n.why);
    return P.kitItemsHtml([item], S.notes, { esc, aff: affUrl, pid: '', tick: !ro, under: () => byLine })
      .replace('<ul class="pl-links pl-kit">', '').replace(/<\/ul>$/, '').replace(/^<li( class="is-got")?>/, m => '<li class="my-kit-i' + (k.got ? ' is-got' : '') + '" data-kit-key="' + esc(k.key) + '">');
  }
  function drawKit() {
    const box = $('[data-my-kit]'); if (!box) return;
    all.kit = P.kitList(all.steps, { today });
    box.hidden = !all.kit.length;
    if (!all.kit.length) return;
    const need = all.kit.filter(k => !k.got), got = all.kit.filter(k => k.got);
    $('[data-my-kit-h]').textContent = S.notes.kit_list_head;
    $('[data-my-kit-help]').textContent = S.notes.kit_list_help;
    $('[data-my-kit-items]').innerHTML = need.map(kitRow).join('');
    const gw = $('[data-my-kit-gotwrap]'); gw.hidden = !got.length;
    $('[data-my-kit-gotsum]').textContent = S.notes.kit_list_got.replace('{n}', got.length);
    $('[data-my-kit-got]').innerHTML = got.map(kitRow).join('');
    const ka = $('[data-my-kit-aff]'); ka.hidden = !all.kit.some(k => k.aff); ka.textContent = S.notes.kit_list_aff;
  }
  // where the plans are kept (the foot of the page): on the account too for a signed-in member, else this browser, with
  // one line on what Planner Plus adds for a reader without it once the paywall is on (§6x row 2)
  function savedLine() {
    const el = $('[data-my-saved]'), PP = S.plus || {}; if (!el) return;
    const acct = plus === 'member' && L.flag && L.flag('acct') === '1' && S.notes.saved_account;
    el.innerHTML = esc(acct ? S.notes.saved_account : S.notes.saved) + (plus === 'guest' && PP.adds ? ' ' + esc(PP.adds) + ' <a href="/planner-plus/">' + esc(PP.adds_link) + '</a>' : '');
  }
  /* ---------- Add to my calendar (day 5): every plan still to come, as this page shows it (moves included) ---------- */
  function saveCalendar() {
    const msg = $('[data-my-calmsg]');
    // the same pure function the members' live calendar feed uses (day 17), so the file and the feed never differ
    const f = P.calendar(L.live(L.load()), S, byId, { today, site: location.origin, name: 'My year' });
    if (!f.count) { msg.textContent = 'Nothing left to add: every step is done or has gone by.'; return; }
    const u = URL.createObjectURL(new Blob([f.text], { type: 'text/calendar;charset=utf-8' })), a = document.createElement('a');
    a.href = u; a.download = 'my-year.ics'; a.hidden = true; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 10000);
    if (L.count) L.count('ics');   // §6x row 7: an anonymous count, the name only (the file itself never leaves the browser)
    msg.textContent = 'Calendar file saved, with ' + f.count + (f.count === 1 ? ' entry' : ' entries') + ' from ' + f.plans + (f.plans === 1 ? ' plan.' : ' plans.') + ' Open it to add them to your calendar.';
  }
  function setHash() { try { history.replaceState(null, '', view === 'month' ? '#' + month : '#year'); } catch (e) {} }
  const say = t => { const m = $('[data-my-msg]'); m.textContent = ''; setTimeout(() => { m.textContent = t; }, 30); };

  root.addEventListener('click', e => {
    const cd = e.target.closest('[data-cal-day]');
    if (cd) { pickDay(cd.dataset.calDay, true); return; }
    const cs = e.target.closest('[data-cal-step]');
    if (cs) { calMonth = addMonths(calMonth, +cs.dataset.calStep); drawCal(); if (cs.hidden) { const o = $('.cal-step:not([hidden])'); if (o) o.focus(); } return; }
    const v = e.target.closest('[data-my-view]');
    if (v) { view = v.dataset.myView; draw(); setHash(); return; }
    const g = e.target.closest('[data-my-goto]');
    if (g) { view = 'month'; month = g.dataset.myGoto; draw(true); setHash(); return; }
    const st = e.target.closest('[data-my-step]');
    if (st) { month = addMonths(month, +st.dataset.myStep); draw(); setHash(); if (st.hidden) $('[data-my-month]').focus({ preventScroll: true }); return; }
    if (e.target.closest('[data-my-ics]')) { saveCalendar(); return; }
    const sv = e.target.closest('[data-my-save]');
    if (sv) {   // Save for later: onto the list with no date (free, so read-only readers can too)
      const xid = sv.dataset.mySave; L.add(xid); draw();
      const t = $$('[data-my-list-items] .my-idea-t a').find(x => x.getAttribute('href') === '/list/' + encodeURIComponent(xid) + '/'); if (t) t.focus();
      say('Saved for later: ' + (byId[xid] ? byId[xid].title : '') + '.'); return;
    }
    const ck = e.target.closest('[data-my-catch]');
    if (ck) {   // Life happened (§6x row 16): the gone-by steps onto the days ahead, saved as the reader's own moves
      const pid = ck.dataset.myCatch, cu = P.catchUp(all, pid, { today, busy: S.busy }), p = planOf(pid); if (!cu.moves.length || !p) return;
      cu.moves.forEach(m => L.shift(pid, m.id, m.to)); draw();
      const N = S.notes, msg = [fill(cu.moves.length === 1 ? N.catch_done_one : N.catch_done, { n: cu.moves.length, first: dayText(cu.moves[0].to) })];
      if (cu.fixed.length) msg.push(fill(N.catch_fixed, { list: cu.fixed.map(f => f.text.replace(/[.\s]+$/, '') + ' (' + dayText(f.date) + ')').join('; ') }));
      if (cu.left.length) msg.push(fill(N.catch_left, { day: p.label }));
      if (cu.sessions) msg.push(N.catch_sessions);
      const r = $$('[data-my-week-items] > li').find(x => x.dataset.wpid === pid);
      const f = r && (r.querySelector('[data-my-wtick]') || r.querySelector('a')); if (f) f.focus(); else { const hh = $('[data-my-week-h]'); if (hh) hh.focus(); }
      say(p.title + ': ' + msg.join(' ')); return;
    }
    if (e.target.closest('[data-my-pr]') && window.DDRYearPrint) {   // Print my year (§6x row 21)
      const y = +$('[data-my-pr-year]').value || +today.slice(0, 4);
      $('[data-my-pr-msg]').textContent = S.notes.print_said;
      DDRYearPrint.print(P.wall(all, { year: y, today }), { words: S.notes, fill, today, plans: Object.fromEntries(all.plans.map(p => [p.id, p])) });
      return;
    }
    const rv = e.target.closest('[data-my-review]');
    if (rv && window.DDRYearReview) {   // Your year on one page (§6x row 15)
      const y = +rv.dataset.year || +today.slice(0, 4), labels = {};
      $$('input[name="yb-int"]', document).forEach(i => { labels[i.value] = i.dataset.label; });
      DDRYearReview.open(P.review(L.live(L.load()), byId, { year: y }), { words: S.notes, labels, box: $('[data-my-rev]'), fill, month: s => MON[+s.slice(5, 7) - 1] });
      return;
    }
    const mk = e.target.closest('[data-my-mark]');
    if (mk) {   // This week: "Yes, mark it done" (§6x row 3)
      const pid = mk.dataset.myMark, t = (planOf(pid) || {}).title || '';
      L.update(pid, { status: 'done', done_on: today }); draw();
      const h = $('[data-my-done]:not([hidden]) [data-my-done-h]') || $('[data-my-week-h]'); if (h) h.focus();
      say('Marked done: ' + t + '. It is in Done this year.'); return;
    }
    const fe = e.target.closest('[data-my-felt]');
    if (fe) {   // How it went (§6x row 25): pressing the same one again takes it back
      const id = fe.dataset.id, k = fe.dataset.myFelt, off = (L.get(id) || {}).felt === k; L.update(id, { felt: off ? '' : k }); draw();
      const b = $$('[data-my-felt="' + k + '"]').find(x => x.dataset.id === id); if (b) b.focus();
      say(off ? S.notes.felt_off : S.notes['felt_said_' + k]); return;
    }
    const un = e.target.closest('[data-my-undone]');
    if (un) {   // Done this year: "Not done after all" puts it back as planned (or on the list if it has no date)
      const id = un.dataset.myUndone, it = L.get(id); if (!it) return;
      L.update(id, { status: it.date || it.month ? 'planned' : 'want' }); draw();
      const h = $('[data-my-done]:not([hidden]) [data-my-done-h]') || $('[data-my-week]:not([hidden]) [data-my-week-h]'); if (h) h.focus();
      say('Back in your plans: ' + titleOf(it) + '.'); return;
    }
    if (ro) return;   // nothing below changes a plan
    const add = e.target.closest('[data-my-add]');
    if (add) {   // Add to my year (day 10): a plan of its own for that activity, on the date shown
      let w; try { w = JSON.parse(add.dataset.myWhen); } catch (x) { return; }
      const xid = add.dataset.myAdd, open = [...$$('details[open]')].map(d => { const li = d.closest('[data-sid]'); return li ? li.dataset.pid + '|' + d.className : ''; });
      L.plan(xid, Object.assign({}, w, add.dataset.myWith ? { with: add.dataset.myWith } : {}), today);
      draw();
      $$('details').forEach(d => { const li = d.closest('[data-sid]'); if (li && open.includes(li.dataset.pid + '|' + d.className)) d.open = true; });
      const row = $$('[data-my-x]').find(x => x.dataset.myX === xid && x.closest('details[open]')), t = row && $('[data-my-xt]', row); if (t) t.focus();
      say('Added to your year: ' + (byId[xid] ? byId[xid].title : '') + ', ' + (w.date ? P.longDate(w.date) : P.monthYear(w.month)) + '.');
      return;
    }
    const li = e.target.closest('[data-sid]'); if (!li) return;
    const pid = li.dataset.pid, sid = li.dataset.sid;
    if (e.target.closest('[data-my-shift]')) {
      const to = $('[data-my-to]', li).value, inp = $('[data-my-to]', li);
      if (!P.parse(to) || to < inp.min || to > inp.max) { say('Choose a day between ' + P.longDate(inp.min) + ' and ' + P.longDate(inp.max) + '.'); inp.focus(); return; }
      L.shift(pid, sid, to); month = to.slice(0, 7); draw(); setHash(); say('Moved to ' + P.longDate(to) + '.');
      const back = $$('[data-sid]').find(x => x.dataset.pid === pid && x.dataset.sid === sid);
      if (back) { const t = $('.pl-text', back); t.setAttribute('tabindex', '-1'); t.focus(); }
      return;
    }
    if (e.target.closest('[data-my-back]')) {
      L.shift(pid, sid, ''); draw(); say('Put back where the plan had it.');
    }
  });
  root.addEventListener('keydown', e => {   // the calendar: arrow keys between days
    const b = e.target.closest && e.target.closest('[data-cal-day]'); if (!b) return;
    const d = b.dataset.calDay, dow = (P.parse(d).getUTCDay() + 6) % 7;
    const to = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -dow, End: 6 - dow }[e.key];
    let nd = to !== undefined ? addDays(d, to) : e.key === 'PageUp' ? addMonths(d.slice(0, 7), -1) + d.slice(7) : e.key === 'PageDown' ? addMonths(d.slice(0, 7), 1) + d.slice(7) : '';
    if (!nd) return;
    e.preventDefault();
    if (!P.parse(nd) || P.parse(nd).toISOString().slice(0, 10) !== nd) {   // 31 Jan → the last day of February
      const m = nd.slice(0, 7), last = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate(); nd = m + '-' + pad(Math.min(+d.slice(8), last));
    }
    const [lo, hi] = calRange(); if (nd.slice(0, 7) < lo || nd.slice(0, 7) > hi) return;
    if (nd.slice(0, 7) !== calMonth) { calMonth = nd.slice(0, 7); drawCal(); }
    $$('[data-cal-day]').forEach(x => { x.tabIndex = x.dataset.calDay === nd ? 0 : -1; });
    const t = $('[data-cal-day="' + nd + '"]'); if (t) t.focus();
  });
  root.addEventListener('change', e => {
    if (e.target.matches('[data-my-pr-year]')) { $('[data-my-pr]').textContent = fill(S.notes.print_btn, { year: e.target.value }); $('[data-my-pr-msg]').textContent = ''; return; }
    const g = !ro && e.target.closest('[data-kit-got]');
    if (g) {   // a kit item got (or not): in every plan still to come that needs it, else just this plan
      const key = g.dataset.kitGot, k = (all.kit || []).find(x => x.key === key), inList = !!g.closest('[data-my-kit]');
      const pids = [...new Set((k ? k.need.map(n => n.pid) : []).concat(g.dataset.kitPid ? [g.dataset.kitPid] : []))];
      pids.forEach(pid => L.tick(pid, key, g.checked));
      const was = g.checked, rows = $$('[data-my-kit-items] > li'), at = rows.indexOf(g.closest('li'));
      draw();
      let back = $$(inList ? '[data-my-kit] [data-kit-got]' : '[data-sid] [data-kit-got]').find(x => x.dataset.kitGot === key && (inList || x.dataset.kitPid === g.dataset.kitPid));
      if (back && back.closest('details') && !back.closest('details').open) {   // it moved into the folded "Got already": go to the next thing still to get
        const left = $$('[data-my-kit-items] [data-kit-got]');
        back = left[Math.min(Math.max(at, 0), left.length - 1)] || $('[data-my-kit-gotsum]');
      }
      if (back) back.focus({ preventScroll: !inList });
      say(was ? 'Got it: ticked off in ' + (pids.length === 1 ? 'its plan.' : pids.length + ' plans.') : 'Back on the list.');
      return;
    }
    if (ro || !e.target.matches('[data-my-tick]')) return;
    if (e.target.matches('[data-my-wtick]')) {   // This week: the plan's next step comes up in its place
      // focus stays with the same plan (rows re-sort by date), and the message says what comes up next for it
      const w = e.target.closest('[data-wsid]'), pid = w.dataset.wpid, done = e.target.checked;
      L.tick(pid, w.dataset.wsid, done); draw();
      const r = $$('[data-my-week-items] > li').find(x => x.dataset.wpid === pid || ($('[data-my-mark]', x) || {}).dataset && $('[data-my-mark]', x).dataset.myMark === pid)
        || $$('[data-my-week-items] > li').find(x => { const a = $('.my-for a', x); return a && a.getAttribute('href') === link(planOf(pid)); });
      const f = r && (r.querySelector('[data-my-wtick]') || r.querySelector('[data-my-mark]') || r.querySelector('a')); if (f) f.focus(); else { const h = $('[data-my-week-h]'); if (h) h.focus(); }
      const nx = r && r.dataset.wsid && $('.pl-text', r);
      say((done ? 'Ticked off.' : 'Not done yet.') + (done && nx ? ' ' + fill(S.notes.week_next_for, { title: planOf(pid).title, step: nx.textContent }) : '') + (done ? ' You can untick it in the calendar below.' : '')); return;
    }
    const li = e.target.closest('[data-sid]'), done = e.target.checked;
    L.tick(li.dataset.pid, li.dataset.sid, done);
    if (li.querySelector('[data-kit-got]')) {   // a kit step's Done ticks (or unticks) every item on it: redraw, focus back
      const pid = li.dataset.pid, sid = li.dataset.sid; draw();
      const b = $$('[data-sid]').find(x => x.dataset.pid === pid && x.dataset.sid === sid); const c = b && $('[data-my-tick]', b); if (c) c.focus();
      say(done ? 'Ticked off, with everything on it.' : 'Not done yet.'); return;
    }
    li.classList.toggle('is-done', done);   // no full redraw, so keyboard focus stays on the box
    // the same step can be on screen twice (the day under the calendar and the month view): keep both the same
    $$('[data-sid]').forEach(x => { if (x !== li && x.dataset.pid === li.dataset.pid && x.dataset.sid === li.dataset.sid) { x.classList.toggle('is-done', done); const c = $('[data-my-tick]', x); if (c) c.checked = done; } });
    gather(); drawWeek(); say(done ? 'Ticked off.' : 'Not done yet.');   // This week moves on to the plan's next step
  });
  // a link to a day or a month on this page (or Back to one): show it
  window.addEventListener('hashchange', () => {
    if (!S || !gated) return;
    const hh = location.hash.slice(1);
    if (/^\d{4}-\d{2}-\d{2}$/.test(hh) && P.parse(hh) && (hh !== calSel || hh.slice(0, 7) !== calMonth)) { pickDay(hh); $('[data-cal]').scrollIntoView({ block: 'start' }); }
    else if (/^\d{4}-\d{2}$/.test(hh) && (view !== 'month' || hh !== month)) { view = 'month'; month = hh; calMonth = hh; draw(); }
  });
  // A plan changed in another tab (an activity page, the list): redraw
  window.addEventListener('storage', ev => { if (ev.key === L.KEY && S && gated) draw(); });

  const h = location.hash.slice(1);
  if (/^\d{4}-\d{2}$/.test(h)) { view = 'month'; month = h; calMonth = h; }
  if (/^\d{4}-\d{2}-\d{2}$/.test(h) && P.parse(h)) { calSel = h; calMonth = h.slice(0, 7); month = calMonth; }   // "See it" on an activity: open on its day
  fetch('/planner/activities.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => {
    S = d; d.activities.forEach(a => { byId[a.id] = a; });
    // the engine's training (day 6), only for the events in the reader's saved plans; without it a plan shows when to start
    const evs = [...new Set(L.live(L.load()).filter(it => it.cid && it.plan_made && byId[it.cid] && byId[it.cid].event).map(it => byId[it.cid].event.id))];
    S.training = {};
    return Promise.all(evs.map(e => fetch('/planner/training/' + encodeURIComponent(e) + '.json').then(r => (r.ok ? r.json() : null)).then(x => { if (x) S.training[e] = x; }).catch(() => {})))
      .then(() => {
        gated = true; draw();
        // Build my year for me (§6x rows 4-5): open by itself when nothing is planned yet
        if (window.DDRYearBuild) DDRYearBuild.init(S, byId, { today, draw: () => draw(), country: country(), empty: !all.plans.length });
        // the plans first; the membership answer (it may need the network) only changes the foot
        return (window.DDRPlus ? DDRPlus.access() : Promise.resolve('open')).then(m => { plus = m === 'guest' || m === 'member' ? m : 'open'; savedLine();
          const g = window.DDRPlus && DDRPlus.groups && DDRPlus.groups(), gp = $('[data-my-grp]');   // a way in to the groups, for someone who is in one
          if (gp && g && g.n) { gp.hidden = false; gp.firstChild.textContent = g.fresh ? g.fresh + (g.fresh === 1 ? ' new message' : ' new messages') + ' in your groups' : g.n === 1 ? 'Your group' : 'Your groups'; } });
      });
  }).catch(() => { root.removeAttribute('aria-busy'); $('[data-my-loading]').hidden = true; $('[data-my-fail]').hidden = false; });
})();

/* The long view (RUNBOOK §6x row 24; Robin, 22 Dec 2026): something big worked back into the smaller things before it.
   lay() is PURE and tested (tools/test_paths.js): it gives each step of a path (content/paths.yaml) a month, counted back
   from the month the reader chooses, moved earlier (or, failing that, later) into the step's own season. The page part
   shows those months, and "Add to my year" saves ordinary plans through DDRList.plan(). Nothing leaves the browser. */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else { root.DDRPaths = m; m.start(); }
})(typeof self !== 'undefined' ? self : this, function () {
  const pad = n => String(n).padStart(2, '0');
  const add = (m, n) => { const i = +m.slice(0, 4) * 12 + +m.slice(5, 7) - 1 + n; return Math.floor(i / 12) + '-' + pad(i % 12 + 1); };
  const gap = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + +b.slice(5, 7) - +a.slice(5, 7);   // months from a to b
  const AHEAD = 48;   // how far ahead a month can be chosen
  /* targets(path, now): when the goal can be: [{ month, date, short }]: fixed days, or its months, from next month on.
     `short` = there is less time than the path asks for, so the early steps bunch up. */
  function targets(p, now) {
    if (p.days && p.days.length) return p.days.map(String).filter(d => d.slice(0, 7) > now).map(d => ({ month: d.slice(0, 7), date: d, short: gap(now, d) < p.lead }));
    const out = []; for (let i = 1; i <= AHEAD; i++) { const m = add(now, i); if (!p.months || !p.months.length || p.months.includes(+m.slice(5))) out.push({ month: m, date: '', short: i < p.lead }); }
    return out;
  }
  const first = (p, now) => { const t = targets(p, now); return t.find(x => !x.short) || t[t.length - 1] || null; };
  /* lay(path, target, now, seasons): [{ act, month, why, soon }] earliest first. seasons: { activity: [months] } */
  function lay(p, target, now, seasons) {
    const goal = target.month;
    return p.steps.map(s => {
      const inS = m => { const w = (seasons || {})[s.act]; return !w || !w.length || w.includes(+m.slice(5)); };
      let want = add(goal, -s.before), soon = false;
      if (want < now) { want = now; soon = true; }
      let m = '';
      for (let i = 0; !m && i <= 6; i++) { const e = add(want, -i); if (e < now) break; if (inS(e)) m = e; }   // earlier, in season
      for (let i = 1; !m && add(want, i) < goal; i++) if (inS(add(want, i))) m = add(want, i);                 // else later, before the goal
      return { act: s.act, before: s.before, why: s.why, month: m, soon };
    }).sort((a, b) => ((a.month || '9') < (b.month || '9') ? -1 : (a.month || '9') > (b.month || '9') ? 1 : b.before - a.before));
  }

  function start() {
    const root = typeof document !== 'undefined' && document.querySelector('[data-path]'), L = typeof window !== 'undefined' && window.DDRList;
    if (!root || !L) return;
    const $ = s => root.querySelector(s), p = JSON.parse(root.dataset.path), seasons = JSON.parse(root.dataset.seasons), d0 = new Date();
    const today = d0.getFullYear() + '-' + pad(d0.getMonth() + 1) + '-' + pad(d0.getDate()), now = today.slice(0, 7);
    const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const words = m => MON[+m.slice(5) - 1] + ' ' + m.slice(0, 4), long = d => +d.slice(8) + ' ' + words(d.slice(0, 7));
    const ts = targets(p, now); if (!ts.length) return;
    const sel = $('[data-path-when]');
    ts.forEach((t, i) => { const o = document.createElement('option'); o.value = i; o.textContent = (t.date ? long(t.date) : words(t.month)) + (t.short ? ' (short of time)' : ''); sel.append(o); });
    // a goal already in the reader's year: start from the day they gave it
    const it = L.get(p.goal), mine = it && (it.date || it.month) ? ts.findIndex(t => (it.date && t.date ? t.date === it.date : t.month === (it.date || it.month).slice(0, 7))) : -1;
    const f0 = first(p, now); sel.value = String(mine >= 0 ? mine : ts.findIndex(t => t.month === f0.month));
    const box = $('[data-path-steps]'), rows = {}; [...box.children].forEach(li => { rows[li.dataset.act] = li; });
    const say = t => { const m = $('[data-path-say]'); m.textContent = ''; setTimeout(() => { m.textContent = t; }, 30); };
    const have = id => { const x = L.get(id); return x && (x.status === 'done' ? 'Done' : x.date ? 'In your year: ' + long(x.date) : x.month ? 'In your year: ' + words(x.month) : ''); };
    const title = id => rows[id].querySelector('a').textContent;
    let steps = [];
    const put = s => L.plan(s.act, s.date ? { date: s.date } : { month: s.month }, today);
    function draw() {
      const t = ts[+sel.value];
      steps = lay(p, t, now, seasons).concat([{ act: p.goal, month: t.month, date: t.date, goal: true }]);
      steps.forEach(s => {
        const li = rows[s.act], w = li.querySelector('[data-path-m]'), b = li.querySelector('button'), h = have(s.act);
        w.textContent = s.goal && s.date ? long(s.date) : s.month ? (s.month === now ? 'This month' : words(s.month)) : 'Out of season in the time there is: leave it out, or do it any time';
        b.hidden = !s.month || !!h; b.dataset.i = s.act; li.querySelector('[data-path-in]').textContent = h || ''; box.append(li);
      });
      const left = steps.filter(s => s.month && !have(s.act)).length, all = $('[data-path-all]');
      all.hidden = !left; all.textContent = left === steps.length ? 'Add all of it to my year' : 'Add the other ' + left + ' to my year';
      $('[data-path-done]').hidden = !!left; $('[data-path-short]').hidden = !t.short;
    }
    root.classList.add('is-on'); $('[data-path-form]').hidden = false;
    sel.addEventListener('change', () => { draw(); say('The months below have changed to lead up to ' + sel.selectedOptions[0].textContent + '.'); });
    root.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.matches('[data-path-all]')) { const xs = steps.filter(s => s.month && !have(s.act)); xs.forEach(put); draw(); $('[data-path-done] a').focus(); say(xs.length + ' added to your year.'); return; }
      const s = steps.find(x => x.act === b.dataset.i); if (!s) return;
      put(s); draw(); rows[s.act].querySelector('a').focus(); say(title(s.act) + ' is in your year.');
    });
    window.addEventListener('storage', e => { if (e.key === L.KEY) draw(); });
    draw();
  }
  return { targets, first, lay, start, add, gap };
});

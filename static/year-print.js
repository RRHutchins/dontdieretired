/* Print my year (RUNBOOK §6x row 21, 23 Dec 2026): a clean wall planner of one year (landscape, on A4 or US Letter) from My year, to print or save as
   a PDF from the browser's own print window. Made here from DDRPlan.wall() (the same days and steps My year shows) and
   put on the page only while printing; nothing is sent anywhere. Page one is the twelve months with the day of each
   plan; page two is each plan's first step not ticked off, with a box to tick by hand. Every word is the reader's own
   titles, the activities' own steps (through combine()) or content/planner.yaml → notes.print_*. */
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CELL = 4;   // plans shown in one month's box; the rest are on page two, which lists every plan
  let sheet = null;
  function html(w, o) {
    const N = o.words, f = o.fill, P = window.DDRPlan, MON = P.MONTHS.map(m => m.slice(0, 3)), DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const dd = s => { const d = P.parse(s); return DAYS[d.getUTCDay()] + ' ' + d.getUTCDate(); };
    const dm = s => { const d = P.parse(s); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; };
    const dmy = s => { const d = P.parse(s); return DAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
    const head = '<header class="wp-head"><p class="wp-brand"><img src="/static/logo-mark.svg" alt="" width="28" height="28"> <span>Don\'t Die Retired</span></p>'
      + '<h1 class="wp-h">' + esc(f(N.print_title, { year: w.year })) + '</h1></header>';
    const cells = w.months.map(m => {
      const shown = m.plans.slice(0, CELL);
      const li = shown.map(({ row, from }) => {
        const plan = o.plans[row.id] || {};
        let when;
        if (!from) when = plan.until ? f(N.print_until, { date: dm(plan.until) }) : '';
        else if (plan.date) when = plan.until ? dm(plan.date) + '–' + dm(plan.until) : dd(plan.date);
        else when = N.print_some;
        return '<li' + (row.done ? ' class="is-done"' : '') + '>' + (when ? '<span class="wp-when">' + esc(when) + '</span> ' : '') + esc(row.title) + (row.done ? ' <span class="wp-tick" aria-hidden="true">✓</span>' : '') + '</li>';
      }).join('');
      const more = m.plans.length > CELL ? '<p class="wp-more">' + esc(f(N.print_more, { n: m.plans.length - CELL })) + '</p>' : '';
      const prep = m.prep ? '<p class="wp-prep">' + esc(m.prep === 1 ? N.print_prep_one : f(N.print_prep, { n: m.prep })) + '</p>' : '';
      return '<section class="wp-m' + (m.plans.length ? '' : ' is-empty') + '"><h2>' + esc(P.MONTHS[+m.month.slice(5) - 1]) + '</h2>' + (li ? '<ul>' + li + '</ul>' : '') + more + prep + '<div class="wp-lines" aria-hidden="true"></div></section>';
    }).join('');
    const firsts = w.list.map(r => {
      let what;
      if (r.done) what = N.print_done;
      else if (r.step) what = r.step.text;
      else if (r.ready) what = N.print_ready;
      else if (r.bare) what = N.print_dayonly;
      else what = '';
      const train = r.sessions ? '<span class="wp-train">' + esc(r.sessions === 1 ? f(N.print_train_one, { date: dmy(r.train) }) : f(N.print_train, { n: r.sessions, date: dmy(r.train) })) + '</span>' : '';
      const box = r.step ? '<span class="wp-box" aria-hidden="true"></span>' : '<span class="wp-box is-blank" aria-hidden="true"></span>';
      return '<li class="' + (r.done ? 'is-done' : '') + '">' + box + '<div><p class="wp-step">' + (r.step ? '<span class="wp-when">' + esc(dmy(r.step.date)) + '</span> ' : '') + esc(what) + '</p>'
        + '<p class="wp-for">' + esc(f(N.print_for, { title: r.title, label: r.label })) + '</p>' + train + '</div></li>';
    }).join('');
    const foot = '<p class="wp-foot">' + esc(f(N.print_foot, { date: P.longDate(o.today) })) + '</p>';
    return '<div class="wp-p1">' + head + '<div class="wp-grid">' + cells + '</div>' + foot + '</div>'
      + '<div class="wp-p2"><h2 class="wp-h2">' + esc(N.print_first_head) + ' · ' + esc(f(N.print_title, { year: w.year })) + '</h2><p class="wp-help">' + esc(N.print_first_help) + '</p><ol class="wp-list">' + firsts + '</ol>' + foot + '</div>';
  }
  let page = null;   // landscape pages on the reader's own paper (A4 or US Letter), only while this sheet is printed (other pages print as before)
  function done() { document.documentElement.classList.remove('wp-print'); if (sheet) { sheet.remove(); sheet = null; } if (page) { page.remove(); page = null; } }
  // print(wall, { words, fill, plans: { id: combine()'s plan }, today }): puts the sheet on the page and opens the print window
  function print(w, o) {
    done();
    sheet = document.createElement('div');
    sheet.className = 'wp-sheet'; sheet.setAttribute('aria-hidden', 'true');
    sheet.innerHTML = html(w, o);
    document.body.append(sheet);
    page = document.createElement('style'); page.textContent = '@page{size:landscape;margin:10mm}'; document.head.append(page);
    document.documentElement.classList.add('wp-print');
    window.addEventListener('afterprint', done, { once: true });
    window.print();
  }
  window.DDRYearPrint = { print, html, done };
})();

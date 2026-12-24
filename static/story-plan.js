/* Do what they did (RUNBOOK §6x row 22): on a story page, the activity tied to the story as a plan in one press.
   The day is DDRPlan.storyPlan()'s (static/planner.js, pure and tested in tools/test_planner.js): the same day or month
   the activity's own "Plan this" fills in. A press saves an ordinary plan through DDRList.plan(), so it shows in My year,
   This week and the calendar file like any other, and can be changed there or on the activity's page. A training plan
   (an engine event) is never planned from here: how it starts depends on how active the reader is, which only its own
   page asks. Words: content/planner.yaml → story, in /planner/story.json with the few fields storyPlan() needs.
   Nothing leaves the browser (a signed-in Planner Plus member's list goes to their account as before, by list-store.js). */
(function () {
  const P = window.DDRPlan, L = window.DDRList, root = document.querySelector('[data-dwtd]');
  if (!P || !L || !root || !window.fetch) return;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fill = (t, v) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => (k in v ? esc(v[k]) : m));
  const pad = n => String(n).padStart(2, '0');
  const day = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  let W = null, A = {};
  const before = {};   // the reader's list item as it was before a press here (null: not on the list), so "Take it out again" puts it back

  const sr = t => '<span class="sr-only">: ' + esc(t) + '</span>';
  const page = (a, word) => '<a class="dwtd-link" href="/list/' + encodeURIComponent(a.id) + '/#plan">' + esc(word) + sr(a.title) + '</a>';
  const see = a => '<a class="btn btn-small" href="/my-year/">' + esc(W.see) + sr(a.title) + '</a>';
  const savedLine = () => (L.flag('acct') === '1' && L.flag('plus') === '1' ? W.saved_account : W.saved);

  function draw(li, said) {
    const id = li.dataset.dwtdId, a = A[id], out = li.querySelector('[data-dwtd-out]');
    if (!a || !out) return;
    const r = P.storyPlan(a, L.get(id), { today: day() });
    let h = '';
    if (r.state === 'plan') {
      h = '<p class="dwtd-when"><strong>' + esc(r.label) + '</strong></p><p class="dwtd-why">' + esc(W['why_' + r.why + (r.soon ? '_soon' : '')]) + '</p>'
        + '<p class="dwtd-acts"><button type="button" class="btn" data-dwtd-add>' + esc(W.add) + sr(a.title) + '</button> ' + page(a, W.change) + '</p>';
      if (said === 'undone') h += '<p class="dwtd-said" role="status">' + esc(W.undone) + '</p>';
    } else if (r.state === 'in') {
      h = '<p class="dwtd-when"' + (said === 'added' ? ' role="status"' : '') + '>' + (said === 'added' ? fill(W.added, { when: r.label }) : fill(r.past ? W.in_past : W.in_year, { when: r.label })) + '</p>'
        + (said === 'added' ? '<p class="dwtd-why">' + esc(savedLine()) + '</p>' : '')
        + '<p class="dwtd-acts">' + see(a) + ' ' + (said === 'added' ? '<button type="button" class="btn btn-small btn-ghost" data-dwtd-undo>' + esc(W.undo) + sr(a.title) + '</button> ' : '') + page(a, W.change) + '</p>';
    } else if (r.state === 'done') {
      h = '<p class="dwtd-when">' + esc(W.done) + '</p><p class="dwtd-acts">' + see(a) + '</p>';
    } else if (r.state === 'train') {
      h = '<p class="dwtd-why">' + esc(W.train) + '</p><p class="dwtd-acts"><a class="btn btn-small" href="/list/' + encodeURIComponent(a.id) + '/#plan">' + esc(W.plan_link) + sr(a.title) + '</a></p>';
    }
    out.innerHTML = h;
  }
  const all = () => root.querySelectorAll('[data-dwtd-id]').forEach(li => draw(li));

  root.addEventListener('click', e => {
    const li = e.target.closest('[data-dwtd-id]'); if (!li) return;
    const id = li.dataset.dwtdId, a = A[id]; if (!a) return;
    if (e.target.closest('[data-dwtd-add]')) {
      const r = P.storyPlan(a, L.get(id), { today: day() }); if (!r || r.state !== 'plan') { draw(li); return; }
      const was = L.get(id); before[id] = was ? JSON.parse(JSON.stringify(was)) : null;
      L.plan(id, r.when, day());
      draw(li, 'added');
      const b = li.querySelector('.dwtd-acts .btn'); if (b) b.focus();
    } else if (e.target.closest('[data-dwtd-undo]')) {
      if (!(id in before)) { draw(li); return; }
      if (before[id]) L.reinstate(before[id]); else L.remove(id);
      delete before[id];
      draw(li, 'undone');
      const b = li.querySelector('[data-dwtd-add]'); if (b) b.focus();
    }
  });
  // a plan made, changed or done in another tab (or arriving from the account) shows here too
  window.addEventListener('storage', e => { if (e.key === L.KEY) all(); });

  fetch(root.dataset.src).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => {
    W = d.w; A = d.a || {};
    if (!W) return;
    root.querySelector('[data-dwtd-help]').hidden = false;
    all();
  }).catch(() => {});   // the links to each activity's own "Plan this" stay, so nothing is lost
})();

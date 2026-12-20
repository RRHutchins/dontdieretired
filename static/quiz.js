/* Daily quiz (RUNBOOK §6y): five questions a day from our own stories, from /games/quiz/d/<date>.json, which the
   build writes only for a short window around today. Answers and played days are kept in this browser ("ddr_quiz"). */
(function () {
  const C = window.DDRCards, root = document.querySelector('[data-qz]');
  if (!C || !root) return;
  const $ = s => root.querySelector(s);
  const KEY = C.store('ddr_quiz'), today = C.iso(new Date());
  const shift = (s, n) => { const [y, m, d] = s.split('-').map(Number); return C.iso(new Date(y, m - 1, d + n)); };
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let S = KEY.get(); S.days = S.days || {}; S.streak = S.streak || { cur: 0, best: 0, last: '' };
  let Q = null;

  function streakLine() {
    const k = S.streak, live = k.last === today || k.last === shift(today, -1), cur = live ? k.cur : 0, el = $('[data-qz-streak]');
    if (!cur) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = `<strong>${cur}</strong> ${cur === 1 ? 'day' : 'days in a row'} played${k.last === today ? ', including today' : ''}. Best: ${k.best}.`;
  }
  function render() {
    const mine = S.days[today] || [];
    $('[data-qz-list]').innerHTML = Q.qs.map((q, i) => {
      const a = mine[i], done = a !== undefined && a !== null;
      return `<section class="qz-q" aria-labelledby="qz-h-${i}"><h2 id="qz-h-${i}"><span class="qz-n">Question ${i + 1} of ${Q.qs.length}</span>${esc(q.q)}</h2>
        <div class="qz-opts" role="group" aria-labelledby="qz-h-${i}">${q.o.map((o, j) => `<button type="button" class="qz-opt${done && j === q.k ? ' right' : ''}${done && j === a && a !== q.k ? ' wrong' : ''}" data-q="${i}" data-o="${j}"${done ? ' disabled' : ''}>${esc(o)}</button>`).join('')}</div>
        ${done ? `<div class="qz-why" role="status"><p><strong>${a === q.k ? 'Right.' : 'Not this time: it was ' + esc(q.o[q.k]) + '.'}</strong> ${esc(q.why)}</p><p><a href="${q.url}">Read the story: ${esc(q.title)}</a></p></div>` : ''}</section>`;
    }).join('');
    const answered = mine.filter(x => x !== undefined && x !== null).length, sc = $('[data-qz-score]');
    if (answered === Q.qs.length) {
      const right = mine.filter((x, i) => x === Q.qs[i].k).length;
      sc.hidden = false;
      sc.innerHTML = `<p>You scored <strong>${right} out of ${Q.qs.length}</strong> today. A new quiz arrives at midnight.</p><p><button type="button" class="btn btn-small" data-qz-share>Share your score</button> <a href="/puzzle/">Today's puzzles →</a></p><p class="meta" data-qz-note></p>`;
    } else sc.hidden = true;
    streakLine();
  }
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-o]');
    if (b && !b.disabled) {
      const i = +b.dataset.q, j = +b.dataset.o, mine = S.days[today] = S.days[today] || [];
      if (mine[i] !== undefined && mine[i] !== null) return;
      if (!mine.some(x => x !== undefined && x !== null)) C.track('game_start', { game: 'quiz' });
      mine[i] = j;
      if (mine.filter(x => x !== undefined && x !== null).length === Q.qs.length) {
        const k = S.streak;
        if (k.last !== today) { k.cur = k.last === shift(today, -1) ? k.cur + 1 : 1; k.best = Math.max(k.best || 0, k.cur); k.last = today; }
        C.track('game_done', { game: 'quiz', score: String(mine.filter((x, n) => x === Q.qs[n].k).length) });
      }
      // keep the last 60 days only
      Object.keys(S.days).filter(d => d < shift(today, -60)).forEach(d => delete S.days[d]);
      KEY.set(S); render();
      const box = root.querySelectorAll('.qz-q')[i].querySelector('.qz-why'); if (box) box.setAttribute('tabindex', '-1');
    }
    if (e.target.closest('[data-qz-share]')) {
      const right = (S.days[today] || []).filter((x, i) => x === Q.qs[i].k).length;
      const text = `I scored ${right} out of ${Q.qs.length} in today's Don't Die Retired quiz.`, url = location.origin + '/games/quiz/';
      const note = $('[data-qz-note]');
      if (navigator.share) navigator.share({ text, url }).then(() => C.track('share', { via: 'device', kind: 'quiz' })).catch(() => {});
      else if (navigator.clipboard) navigator.clipboard.writeText(text + ' ' + url).then(() => { note.textContent = 'Copied. Paste it wherever you like.'; }).catch(() => { note.textContent = text + ' ' + url; });
      else note.textContent = text + ' ' + url;
    }
  });
  fetch('/games/quiz/d/' + today + '.json', { cache: 'no-cache' }).then(r => { if (!r.ok) throw 0; return r.json(); })
    .then(d => { Q = d; render(); })
    .catch(() => { $('[data-qz-empty]').hidden = false; streakLine(); });
})();

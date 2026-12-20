/* Solitaire (RUNBOOK §6y): Klondike (turn one or three) and FreeCell, a deal of the day for everyone and new deals
   whenever you like. Tap a card: if it has one place to go it goes there; if it has more, those places light up and
   you tap the one you want. Everything stays in this browser (localStorage "ddr_solitaire"). */
(function () {
  const C = window.DDRCards, root = document.querySelector('[data-sol]');
  if (!C || !root) return;
  const $ = (s, r = root) => r.querySelector(s), $$ = (s, r = root) => [...r.querySelectorAll(s)];
  const board = $('[data-sol-board]'), msg = $('[data-sol-msg]'), info = $('[data-sol-info]');
  const KEY = C.store('ddr_solitaire');
  const NAME = { k: 'Klondike', f: 'FreeCell' };
  let P = KEY.get();                       // {mode, draw, game, hist, wins:{k,f}, daily:{k:date,f:date}}
  P.mode = P.mode || 'k'; P.draw = P.draw || 1; P.wins = P.wins || { k: 0, f: 0 }; P.daily = P.daily || {};
  let S = P.game && P.game.mode === P.mode ? P.game : null, hist = S ? (P.hist || []) : [], sel = null;
  const today = () => C.iso(new Date());
  const say = (t, kind) => { msg.textContent = t || '\u00a0'; msg.dataset.kind = kind || ''; };
  const save = () => { P.game = S; P.hist = hist.slice(-60); KEY.set(P); };

  function deal(mode, daily) {
    const seed = daily ? 'sol-' + mode + '-' + today() : 'sol-' + Math.random();
    const d = C.shuffle(C.deck(), C.rng(seed)).map(c => ({ r: c.r, s: c.s, up: mode === 'f' }));
    const g = { mode, daily: daily ? today() : '', draw: P.draw, stock: [], waste: [], cells: [null, null, null, null], found: [[], [], [], []], tab: [], moves: 0, won: false };
    if (mode === 'k') {
      for (let i = 0; i < 7; i++) { g.tab.push([]); for (let j = 0; j <= i; j++) { const c = d.pop(); c.up = j === i; g.tab[i].push(c); } }
      g.stock = d;
    } else {
      for (let i = 0; i < 8; i++) g.tab.push([]);
      d.forEach((c, i) => g.tab[i % 8].push(c));
    }
    S = g; hist = []; sel = null; save(); draw(); say(daily ? "Today's deal. Everyone gets the same one." : 'A new deal.');
    C.track('game_start', { game: 'solitaire', mode: NAME[mode], deal: daily ? 'daily' : 'new' });
  }

  const fi = c => C.SUITS.indexOf(c.s);
  const top = a => a[a.length - 1];
  const canFound = c => S.found[fi(c)].length === c.r - 1;
  const canStack = (c, onto) => onto ? (onto.up && C.red(c) !== C.red(onto) && c.r === onto.r - 1) : (S.mode === 'f' || c.r === 13);
  const runOK = (col, i) => { for (let k = i; k < col.length; k++) { if (!col[k].up) return false; if (k > i && !(C.red(col[k]) !== C.red(col[k - 1]) && col[k].r === col[k - 1].r - 1)) return false; } return true; };
  const freeMax = destEmpty => { const cells = S.cells.filter(x => !x).length, empty = S.tab.filter(t => !t.length).length - (destEmpty ? 1 : 0); return (cells + 1) * Math.pow(2, Math.max(0, empty)); };

  // Cards that a tap at (pile, index) would pick up, and where they could go.
  function pick(p, i) {
    if (p[0] === 't') { const col = S.tab[+p.slice(1)]; if (!col[i] || !col[i].up || !runOK(col, i)) return null; return col.slice(i); }
    if (p === 'w') return S.waste.length ? [top(S.waste)] : null;
    if (p[0] === 'c') { const c = S.cells[+p.slice(1)]; return c ? [c] : null; }
    if (p[0] === 'f') { const f = S.found[+p.slice(1)]; return f.length ? [top(f)] : null; }
    return null;
  }
  function dests(p, cards) {
    const c = cards[0], out = [];
    if (cards.length === 1 && p[0] !== 'f' && canFound(c)) out.push('f' + fi(c));
    let emptyDone = false;
    S.tab.forEach((col, j) => {
      if (p === 't' + j) return;
      const t = top(col);
      if (!t) { if (emptyDone) return; if (!canStack(c, null)) return; if (S.mode === 'f' && cards.length > freeMax(true)) return; emptyDone = true; out.push('t' + j); return; }
      if (canStack(c, t) && (S.mode !== 'f' || cards.length <= freeMax(false))) out.push('t' + j);
    });
    return out;
  }
  const cellDest = (p, cards) => S.mode === 'f' && cards.length === 1 && p[0] !== 'c' ? S.cells.findIndex(x => !x) : -1;

  function move(p, i, to) {
    hist.push(JSON.stringify(S));
    let cards;
    if (p[0] === 't') cards = S.tab[+p.slice(1)].splice(i);
    else if (p === 'w') cards = [S.waste.pop()];
    else if (p[0] === 'c') { cards = [S.cells[+p.slice(1)]]; S.cells[+p.slice(1)] = null; }
    else cards = [S.found[+p.slice(1)].pop()];
    if (to[0] === 't') S.tab[+to.slice(1)].push(...cards);
    else if (to[0] === 'f') S.found[+to.slice(1)].push(cards[0]);
    else S.cells[+to.slice(1)] = cards[0];
    if (p[0] === 't') { const t = top(S.tab[+p.slice(1)]); if (t) t.up = true; }
    S.moves++; sel = null;
    finishCheck(); save(); draw();
  }
  function finishCheck() {
    if (S.won || S.found.some(f => f.length < 13)) return;
    S.won = true; P.wins[S.mode] = (P.wins[S.mode] || 0) + 1;
    if (S.daily) P.daily[S.mode] = S.daily;
    say(`Solved in ${S.moves} moves.` + (S.daily ? " That was today's deal." : '') + ' Deal again whenever you like.', 'yes');
    C.track('game_done', { game: 'solitaire', mode: NAME[S.mode], deal: S.daily ? 'daily' : 'new' });
  }

  function tap(p, i) {
    if (S.won) return;
    if (p === 'k') {                                   // the stock (Klondike)
      sel = null; hist.push(JSON.stringify(S));
      if (!S.stock.length) { if (!S.waste.length) { hist.pop(); say('No cards left to turn.'); return draw(); } S.stock = S.waste.reverse().map(c => ({ ...c, up: false })); S.waste = []; say('The pile is turned over.'); }
      else { for (let n = 0; n < S.draw && S.stock.length; n++) { const c = S.stock.pop(); c.up = true; S.waste.push(c); } say('\u00a0'); }
      S.moves++; save(); return draw();
    }
    if (sel) {
      if (sel.to.includes(p)) return move(sel.p, sel.i, p);
      if (sel.p === p && sel.i === i) { sel = null; say('\u00a0'); return draw(); }
    }
    const cards = pick(p, i);
    if (!cards) { sel = null; say(p[0] === 't' && S.tab[+p.slice(1)][i] && !S.tab[+p.slice(1)][i].up ? '\u00a0' : 'Nothing to pick up there.'); return draw(); }
    const to = dests(p, cards), cd = cellDest(p, cards);
    if (!to.length) {
      if (cd >= 0) return move(p, i, 'c' + cd);
      sel = null; say((cards.length > 1 ? 'Those cards' : C.label(cards[0])) + " can't go anywhere just now.", 'no'); return draw();
    }
    if (to.length === 1 && cd < 0) return move(p, i, to[0]);
    if (to[0][0] === 'f' && cards[0].r <= 2) return move(p, i, to[0]);
    sel = { p, i, to: cd >= 0 ? to.concat('c' + cd) : to };
    say('Tap where it should go. The places it can go are outlined.', 'hint'); draw();
  }

  function sendHome() {
    if (S.won) return;
    let moved = 0, again = true; hist.push(JSON.stringify(S));
    while (again) {
      again = false;
      const tops = [['w', S.waste.length - 1]].concat(S.tab.map((t, j) => ['t' + j, t.length - 1]), S.cells.map((c, j) => ['c' + j, 0]));
      for (const [p, i] of tops) {
        const cards = i >= 0 ? pick(p, i) : null;
        if (cards && cards.length === 1 && canFound(cards[0])) {
          const c = cards[0];
          if (p === 'w') S.waste.pop(); else if (p[0] === 't') { S.tab[+p.slice(1)].pop(); const t = top(S.tab[+p.slice(1)]); if (t) t.up = true; } else S.cells[+p.slice(1)] = null;
          S.found[fi(c)].push(c); moved++; again = true;
        }
      }
    }
    if (!moved) { hist.pop(); say('No cards can go home just now.'); return; }
    S.moves += moved; sel = null; say(moved === 1 ? 'One card sent home.' : moved + ' cards sent home.', 'yes'); finishCheck(); save(); draw();
  }

  // ---------- drawing
  const cardHTML = (c, p, i, live, extra) => c.up
    ? `<button type="button" class="cd${C.red(c) ? ' red' : ''}${extra || ''}" data-p="${p}" data-i="${i}" aria-label="${C.label(c)}"${live ? '' : ' tabindex="-1"'}>${C.face(c)}</button>`
    : `<button type="button" class="cd back${extra || ''}" data-p="${p}" data-i="${i}" aria-label="Face-down card" tabindex="-1"></button>`;
  const isDest = p => sel && sel.to.includes(p) ? ' dest' : '';
  const isSel = (p, i) => sel && sel.p === p && i >= sel.i ? ' sel' : '';
  function slot(p, label, inner) { return `<div class="sol-slot${isDest(p)}" data-p="${p}" data-i="0">${inner || `<button type="button" class="cd empty" data-p="${p}" data-i="0" aria-label="${label}"><span aria-hidden="true">${label.split(' ')[0] === 'Empty' ? '' : label.slice(0, 1)}</span></button>`}</div>`; }

  function draw() {
    const n = S.mode === 'k' ? 7 : 8, W = board.clientWidth || 340, gap = Math.max(4, Math.round(W * .012));
    const cw = Math.min(100, Math.floor((W - gap * (n - 1)) / n)), ch = Math.round(cw * 1.4);
    board.style.setProperty('--cw', cw + 'px'); board.style.setProperty('--ch', ch + 'px'); board.style.setProperty('--gap', gap + 'px'); board.style.setProperty('--n', n);
    let topRow = '';
    if (S.mode === 'k') {
      topRow += `<div class="sol-slot" data-p="k">${S.stock.length ? `<button type="button" class="cd back stock" data-p="k" data-i="0" aria-label="Turn over ${Math.min(S.draw, S.stock.length)} card${S.draw > 1 ? 's' : ''} (${S.stock.length} left)"><span class="cd-n">${S.stock.length}</span></button>` : `<button type="button" class="cd empty redeal" data-p="k" data-i="0" aria-label="${S.waste.length ? 'Turn the pile over' : 'No cards left'}"><span aria-hidden="true">↻</span></button>`}</div>`;
      const show = S.waste.slice(-(S.draw === 3 ? 3 : 1));
      topRow += `<div class="sol-waste" style="grid-column:span 2">${show.map((c, k) => `<div class="sol-fan" style="left:${k * Math.round(cw * .34)}px">${cardHTML(c, 'w', 0, k === show.length - 1, (k === show.length - 1 ? isSel('w', 0) : ' under'))}</div>`).join('') || '<div class="cd empty ghost" aria-hidden="true"></div>'}</div>`;
    } else {
      S.cells.forEach((c, j) => { topRow += c ? `<div class="sol-slot${isDest('c' + j)}">${cardHTML(c, 'c' + j, 0, true, isSel('c' + j, 0))}</div>` : slot('c' + j, 'Empty free cell'); });
    }
    S.found.forEach((f, j) => {
      const label = 'Home for ' + C.SNAME[C.SUITS[j]];
      topRow += f.length ? `<div class="sol-slot${isDest('f' + j)}">${cardHTML(top(f), 'f' + j, f.length - 1, true, isSel('f' + j, f.length - 1))}</div>`
        : `<div class="sol-slot${isDest('f' + j)}"><button type="button" class="cd empty home${C.red({ s: C.SUITS[j] }) ? ' red' : ''}" data-p="f${j}" data-i="0" aria-label="${label}, empty"><span aria-hidden="true">${C.SYM[C.SUITS[j]]}</span></button></div>`;
    });
    let cols = '';
    S.tab.forEach((col, j) => {
      let y = 0, html = '';
      const dn = Math.round(ch * .14), upo = Math.round(ch * (col.length > 14 ? .22 : .28));
      col.forEach((c, i) => { html += `<div class="sol-at" style="top:${y}px">${cardHTML(c, 't' + j, i, true, isSel('t' + j, i))}</div>`; y += c.up ? upo : dn; });
      const h = col.length ? y - (top(col).up ? upo : dn) + ch : ch;
      cols += `<div class="sol-col${isDest('t' + j)}" style="height:${h}px" role="group" aria-label="Column ${j + 1}">${col.length ? html : `<button type="button" class="cd empty" data-p="t${j}" data-i="0" aria-label="Empty column ${j + 1}"></button>`}</div>`;
    });
    board.innerHTML = `<div class="sol-top">${topRow}</div><div class="sol-tab">${cols}</div>`;
    $$('[data-sol-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.solMode === S.mode));
    $$('[data-sol-draw]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.solDraw === P.draw));
    $('[data-sol-drawbox]').hidden = S.mode !== 'k';
    const fin = S.found.reduce((a, f) => a + f.length, 0);
    info.textContent = `${NAME[S.mode]}${S.mode === 'k' ? ', turn ' + (S.draw === 3 ? 'three' : 'one') : ''} · ${S.daily === today() ? "today's deal" : S.daily ? 'deal of ' + S.daily : 'a new deal'} · ${S.moves} moves · ${fin} of 52 home · games won here: ${P.wins[S.mode] || 0}`;
    $('[data-sol-act="undo"]').disabled = !hist.length;
  }

  board.addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (b && board.contains(b)) tap(b.dataset.p, +b.dataset.i); });
  root.addEventListener('click', e => {
    const m = e.target.closest('[data-sol-mode]'), d = e.target.closest('[data-sol-draw]'), a = e.target.closest('[data-sol-act]');
    if (m) { P.mode = m.dataset.solMode; const g = P['g_' + P.mode]; if (S) P['g_' + S.mode] = S; S = g && !g.won ? g : null; hist = []; if (!S) deal(P.mode, true); else { save(); draw(); say('\u00a0'); } }
    if (d) { P.draw = +d.dataset.solDraw; if (S.mode === 'k') { S.draw = P.draw; save(); draw(); say(P.draw === 3 ? 'Turning three cards at a time.' : 'Turning one card at a time.'); } }
    if (a) {
      const act = a.dataset.solAct;
      if (act === 'undo' && hist.length) { S = JSON.parse(hist.pop()); sel = null; save(); draw(); say('Move undone.'); }
      if (act === 'home') sendHome();
      if (act === 'new') deal(S.mode, false);
      if (act === 'daily') deal(S.mode, true);
    }
  });
  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(draw, 120); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && sel) { sel = null; say('\u00a0'); draw(); } });
  if (!S) deal(P.mode, true); else { draw(); say(S.won ? 'This one is solved. Deal again whenever you like.' : 'Carrying on where you left off.'); }
})();

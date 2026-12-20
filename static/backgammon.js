/* Backgammon against the computer (RUNBOOK §6y). You play the light checkers, moving from point 24 down to point 1
   and bearing off from your home board (points 1 to 6). No doubling cube. The computer is a fair, friendly opponent,
   not an expert. Saved in this browser ("ddr_backgammon"). */
(function () {
  const KEYNAME = 'ddr_backgammon';
  // ---------- rules (shared with the build's self-test). Board: pts[1..24], + for you, − for the computer.
  const copy = b => ({ pts: b.pts.slice(), bar: { ...b.bar }, off: { ...b.off } });
  const start = () => { const pts = Array(26).fill(0); pts[24] = 2; pts[13] = 5; pts[8] = 3; pts[6] = 5; pts[1] = -2; pts[12] = -5; pts[17] = -3; pts[19] = -5; return { pts, bar: { p: 0, c: 0 }, off: { p: 0, c: 0 } }; };
  const flip = b => { const pts = Array(26).fill(0); for (let i = 1; i <= 24; i++) pts[i] = -b.pts[25 - i]; return { pts, bar: { p: b.bar.c, c: b.bar.p }, off: { p: b.off.c, c: b.off.p } }; };
  function singles(b, d) {
    const out = [];
    if (b.bar.p > 0) { const t = 25 - d; if (b.pts[t] >= -1) out.push([25, t, d]); return out; }
    let allHome = true; for (let i = 7; i <= 24; i++) if (b.pts[i] > 0) { allHome = false; break; }
    for (let f = 24; f >= 1; f--) {
      if (b.pts[f] <= 0) continue;
      const t = f - d;
      if (t >= 1) { if (b.pts[t] >= -1) out.push([f, t, d]); }
      else if (allHome) {
        if (t === 0) out.push([f, 0, d]);
        else { let higher = false; for (let i = f + 1; i <= 6; i++) if (b.pts[i] > 0) { higher = true; break; } if (!higher) out.push([f, 0, d]); }
      }
    }
    return out;
  }
  function apply(b, m) {
    const n = copy(b), [f, t] = m;
    if (f === 25) n.bar.p--; else n.pts[f]--;
    if (t === 0) n.off.p++;
    else { if (n.pts[t] === -1) { n.pts[t] = 0; n.bar.c++; } n.pts[t]++; }
    return n;
  }
  // Every legal way to play a roll: as many dice as possible; if only one die can be played, the larger one when either could.
  function plays(b, d1, d2) {
    const dice = d1 === d2 ? [d1, d1, d1, d1] : [d1, d2], out = [];
    (function gen(bd, rest, seq) {
      let moved = false;
      const tried = new Set();
      rest.forEach((d, i) => {
        if (tried.has(d)) return; tried.add(d);
        for (const m of singles(bd, d)) { moved = true; gen(apply(bd, m), rest.filter((_, k) => k !== i), seq.concat([m])); }
      });
      if (!moved) out.push({ seq, b: bd });
    })(b, dice, []);
    const max = Math.max(...out.map(o => o.seq.length));
    let res = out.filter(o => o.seq.length === max);
    if (max === 1 && d1 !== d2) { const big = Math.max(d1, d2); if (res.some(o => o.seq[0][2] === big)) res = res.filter(o => o.seq[0][2] === big); }
    return max === 0 ? [{ seq: [], b }] : res;
  }
  const pips = b => { let me = b.bar.p * 25, op = b.bar.c * 25; for (let i = 1; i <= 24; i++) { if (b.pts[i] > 0) me += b.pts[i] * i; if (b.pts[i] < 0) op += -b.pts[i] * (25 - i); } return { me, op }; };
  // How good a position is for the side moving down the board ("p").
  function evaluate(b) {
    const { me, op } = pips(b);
    let myBack = 0, opBack = 25;
    for (let i = 1; i <= 24; i++) { if (b.pts[i] > 0) myBack = Math.max(myBack, i); if (b.pts[i] < 0) opBack = Math.min(opBack, i); }
    if (b.bar.p) myBack = 25; if (b.bar.c) opBack = 0;
    if (myBack < opBack) return (op - me) * 2 + b.off.p * 3;          // no contact left: a pure race
    let s = (op - me) + b.bar.c * 6 + b.off.p * 2, run = 0, best = 0;
    for (let i = 1; i <= 24; i++) {
      const n = b.pts[i];
      if (n >= 2) { s += i <= 6 ? 3 : i === 7 ? 3 : i >= 19 ? 1.5 : 1.5; run++; best = Math.max(best, run); } else run = 0;
      if (n === 1) {
        let shot = 0;
        for (let j = 0; j < i; j++) { const k = j === 0 ? b.bar.c : (b.pts[j] < 0 ? -b.pts[j] : 0); if (!k) continue; const d = i - j; shot += d <= 6 ? .33 : d <= 12 ? .08 : 0; }
        s -= Math.min(1, shot) * (25 - i) * .9 + .5;
      }
    }
    if (best >= 3) s += best * 2;
    return s;
  }
  function cpuChoice(b, d1, d2) {
    const f = flip(b); let best = null, bv = -1e9;
    const seen = new Set();
    for (const o of plays(f, d1, d2)) {
      const k = o.b.pts.join(',') + o.b.bar.c + o.b.off.p; if (seen.has(k)) continue; seen.add(k);
      const v = evaluate(o.b); if (v > bv) { bv = v; best = o; }
    }
    return { board: flip(best.b), seq: best.seq.map(([fr, to, d]) => [fr === 25 ? 'bar' : 25 - fr, to === 0 ? 'off' : 25 - to, d]) };
  }
  window.DDRBackgammon = { start, singles, apply, plays, flip, evaluate, cpuChoice, pips };

  const root = document.querySelector('[data-bg]');
  if (!root || !window.DDRCards) return;
  const C = window.DDRCards, $ = s => root.querySelector(s), svg = $('[data-bg-board]');
  const KEY = C.store(KEYNAME);
  let P = KEY.get(); P.won = P.won || { p: 0, c: 0 };
  let G = P.game || null, selFrom = null, busy = false;
  const save = () => { P.game = G; KEY.set(P); };
  const say = (t, kind) => { const m = $('[data-bg-msg]'); m.textContent = t || '\u00a0'; m.dataset.kind = kind || ''; };
  const roll = () => 1 + Math.floor(Math.random() * 6);
  const ptName = p => p === 25 ? 'the bar' : p === 0 ? 'off' : 'point ' + p;

  function newGame() {
    let a, b; do { a = roll(); b = roll(); } while (a === b);
    G = { b: start(), turn: a > b ? 'p' : 'c', dice: [a, b], used: [], last: [], over: null, legal: null, done: [] };
    C.track('game_start', { game: 'backgammon' });
    if (G.turn === 'p') { say(`Opening roll: you threw ${a}, the computer threw ${b}. You go first, playing ${a} and ${b}.`, 'hint'); beginHuman(); }
    else { say(`Opening roll: you threw ${a}, the computer threw ${b}. The computer goes first.`); save(); draw(); setTimeout(() => cpuTurn(true), 900); }
  }
  function beginHuman() {
    G.turn = 'p'; G.start = copy(G.b); G.done = []; selFrom = null;
    G.legal = plays(G.b, G.dice[0], G.dice[1]).map(o => o.seq);
    if (!G.legal[0].length) say(`You rolled ${G.dice[0]} and ${G.dice[1]}, but no move is possible. Tap Pass.`, 'no');
    save(); draw();
  }
  const nextMoves = () => {
    const n = G.done.length, out = [];
    for (const s of G.legal) if (s.length > n && G.done.every((m, k) => m[0] === s[k][0] && m[1] === s[k][1] && m[2] === s[k][2])) { const m = s[n]; if (!out.some(o => o[0] === m[0] && o[1] === m[1] && o[2] === m[2])) out.push(m); }
    return out;
  };
  const maxLen = () => G.legal[0].length;
  function humanMove(m) {
    G.b = apply(G.b, m); G.done.push(m); selFrom = null;
    if (G.b.off.p === 15) return win('p');
    const left = maxLen() - G.done.length;
    say(left ? `Moved from ${ptName(m[0])} to ${ptName(m[1])}. ${left} more to play.` : 'All played. Tap Done to finish your turn, or Undo to change it.', left ? '' : 'hint');
    save(); draw();
  }
  function endHuman() { G.turn = 'c'; G.legal = null; save(); draw(); setTimeout(() => cpuTurn(false), 700); }
  function cpuTurn(opening) {
    busy = true;
    if (!opening) G.dice = [roll(), roll()];
    const d = G.dice, ch = cpuChoice(G.b, d[0], d[1]);
    G.b = ch.board; G.last = ch.seq.map(m => m[1]).filter(x => x !== 'off');
    busy = false;
    if (G.b.off.c === 15) return win('c');
    say(`The computer rolled ${d[0]} and ${d[1]}` + (ch.seq.length ? ' and moved ' + ch.seq.map(m => `${m[0] === 'bar' ? 'from the bar' : m[0]} to ${m[1] === 'off' ? 'off' : m[1]}`).join(', ') + '.' : ' and could not move.') + ' Your turn: tap Roll.');
    G.turn = 'p'; G.dice = null; save(); draw();
  }
  function win(w) {
    const loser = w === 'p' ? 'c' : 'p';
    const lostOff = G.b.off[loser];
    let kind = 'a single game';
    if (!lostOff) {
      const b = w === 'p' ? G.b : flip(G.b); let back = b.bar.c > 0; for (let i = 1; i <= 6; i++) if (b.pts[i] < 0) back = true;
      kind = back ? 'a backgammon (three games\' worth)' : 'a gammon (two games\' worth)';
    }
    G.over = w; P.won[w]++; save(); draw();
    say(w === 'p' ? `You won ${kind}. Well played.` : `The computer won ${kind}. Another game?`, w === 'p' ? 'yes' : 'no');
    C.track('game_done', { game: 'backgammon', result: w === 'p' ? 'won' : 'lost' });
  }

  // ---------- drawing
  const W = 330, H = 300, M = 6, BAR = 22, TRAY = 28, LAB = 13, PW = (W - 2 * M - BAR - TRAY) / 12;
  const colX = c => M + c * PW + (c >= 6 ? BAR : 0);
  const pointCol = p => p <= 12 ? 12 - p : p - 13;
  function draw() {
    const b = G.b, nm = G.turn === 'p' && G.legal && !G.over ? nextMoves() : [];
    const sources = new Set(nm.map(m => m[0])), dests = new Set(nm.filter(m => m[0] === selFrom).map(m => m[1]));
    const r = PW * .46, top = LAB + M, bot = H - LAB - M, half = (bot - top) / 2, triH = half - 12;
    let s = `<rect x="0" y="0" width="${W}" height="${H}" rx="10" class="bg-frame"/><rect x="${M}" y="${top}" width="${W - 2 * M - TRAY}" height="${bot - top}" class="bg-felt"/>`;
    s += `<rect x="${colX(6) - BAR}" y="${top}" width="${BAR}" height="${bot - top}" class="bg-bar"/><rect x="${W - M - TRAY + 4}" y="${top}" width="${TRAY - 4}" height="${bot - top}" class="bg-tray"/>`;
    for (let p = 1; p <= 24; p++) {
      const c = pointCol(p), x = colX(c), up = p <= 12, y0 = up ? bot : top, tip = up ? bot - triH : top + triH;
      const cls = ['bg-pt', (p % 2 ? 'odd' : 'even')]; if (dests.has(p)) cls.push('dest'); if (selFrom === p) cls.push('sel'); if (sources.has(p)) cls.push('can'); if ((G.last || []).includes(p) && G.turn === 'p') cls.push('last');
      s += `<g class="${cls.join(' ')}" data-pt="${p}" role="button" tabindex="${sources.has(p) || dests.has(p) ? 0 : -1}" aria-label="Point ${p}: ${b.pts[p] > 0 ? b.pts[p] + ' of yours' : b.pts[p] < 0 ? -b.pts[p] + ' of the computer\'s' : 'empty'}${dests.has(p) ? ', you can move here' : sources.has(p) ? ', you can move from here' : ''}">`;
      s += `<rect x="${x}" y="${up ? bot - half : top}" width="${PW}" height="${half}" class="hit"/><polygon points="${x + 1},${y0} ${x + PW - 1},${y0} ${x + PW / 2},${tip}"/>`;
      const n = Math.abs(b.pts[p]), who = b.pts[p] > 0 ? 'p' : 'c';
      for (let k = 0; k < Math.min(n, 5); k++) { const cy = up ? bot - r - k * r * 2 : top + r + k * r * 2; s += `<circle cx="${x + PW / 2}" cy="${cy}" r="${r - .6}" class="ck ck-${who}"/>`; }
      if (n > 5) { const cy = up ? bot - r - 4 * r * 2 : top + r + 4 * r * 2; s += `<text x="${x + PW / 2}" y="${cy + 3.5}" class="ck-n ck-n-${who}">${n}</text>`; }
      s += `<text x="${x + PW / 2}" y="${up ? H - 5 : 11}" class="bg-lab">${p}</text></g>`;
    }
    const bx = colX(6) - BAR / 2;
    s += `<g class="bg-pt barg${sources.has(25) ? ' can' : ''}${selFrom === 25 ? ' sel' : ''}" data-pt="25" role="button" tabindex="${sources.has(25) ? 0 : -1}" aria-label="The bar: ${b.bar.p} of yours, ${b.bar.c} of the computer's"><rect x="${bx - BAR / 2}" y="${top}" width="${BAR}" height="${bot - top}" class="hit"/>`;
    for (let k = 0; k < Math.min(b.bar.p, 4); k++) s += `<circle cx="${bx}" cy="${top + half - r - 4 - k * r * 2}" r="${r - .6}" class="ck ck-p"/>`;
    for (let k = 0; k < Math.min(b.bar.c, 4); k++) s += `<circle cx="${bx}" cy="${top + half + r + 4 + k * r * 2}" r="${r - .6}" class="ck ck-c"/>`;
    if (b.bar.p > 4) s += `<text x="${bx}" y="${top + half - r}" class="ck-n ck-n-p">${b.bar.p}</text>`;
    if (b.bar.c > 4) s += `<text x="${bx}" y="${top + half + r + 8}" class="ck-n ck-n-c">${b.bar.c}</text>`;
    s += '</g>';
    const tx = W - M - TRAY + 4, tw = TRAY - 4;
    s += `<g class="bg-pt offg${dests.has(0) ? ' dest' : ''}" data-pt="0" role="button" tabindex="${dests.has(0) ? 0 : -1}" aria-label="Bear off: ${b.off.p} of yours off${dests.has(0) ? ', you can bear off here' : ''}"><rect x="${tx}" y="${top + half}" width="${tw}" height="${half}" class="hit"/>`;
    for (let k = 0; k < b.off.p; k++) s += `<rect x="${tx + 3}" y="${bot - 4 - k * 7}" width="${tw - 6}" height="5" rx="1.5" class="ck ck-p"/>`;
    s += '</g>';
    for (let k = 0; k < b.off.c; k++) s += `<rect x="${tx + 3}" y="${top + 1 + k * 7}" width="${tw - 6}" height="5" rx="1.5" class="ck ck-c"/>`;
    svg.innerHTML = s;
    // dice, buttons, choices
    const used = G.done ? G.done.map(m => m[2]) : [];
    const dice = G.dice ? (G.dice[0] === G.dice[1] ? [G.dice[0], G.dice[0], G.dice[0], G.dice[0]] : G.dice) : [];
    const u = used.slice();
    $('[data-bg-dice]').innerHTML = dice.map(d => { const k = u.indexOf(d); const gone = G.turn === 'p' && k >= 0; if (gone) u.splice(k, 1); return `<span class="die${gone ? ' used' : ''}${G.turn === 'c' ? ' cpu' : ''}" role="img" aria-label="${d}${gone ? ', used' : ''}">${pipsSVG(d)}</span>`; }).join('');
    let acts = '';
    if (G.over) acts = '<button type="button" class="btn" data-bg-act="new">New game</button>';
    else if (G.turn === 'p' && !G.dice) acts = '<button type="button" class="btn" data-bg-act="roll">Roll</button>';
    else if (G.turn === 'p' && G.legal) {
      if (!maxLen()) acts = '<button type="button" class="btn" data-bg-act="done">Pass</button>';
      else { acts = `<button type="button" class="chip" data-bg-act="undo"${G.done.length ? '' : ' disabled'}>Undo</button>`; if (G.done.length === maxLen()) acts += '<button type="button" class="btn" data-bg-act="done">Done</button>'; }
    }
    $('[data-bg-acts]').innerHTML = acts;
    const choose = selFrom !== null ? nm.filter(m => m[0] === selFrom) : [];
    $('[data-bg-choices]').innerHTML = choose.length > 1 ? `<p class="meta">Move from ${ptName(selFrom)} to:</p>` + choose.map(m => `<button type="button" class="chip" data-bg-to="${m[1]}" data-bg-die="${m[2]}">${m[1] === 0 ? 'Bear off' : 'Point ' + m[1]} <span class="meta">(using the ${m[2]})</span></button>`).join('') : '';
    const pp = pips(b);
    $('[data-bg-info]').textContent = `Pip count: you ${pp.me}, the computer ${pp.op} · games won here: you ${P.won.p}, the computer ${P.won.c}`;
  }
  function pipsSVG(n) {
    const P5 = { 1: [[2, 2]], 2: [[1, 1], [3, 3]], 3: [[1, 1], [2, 2], [3, 3]], 4: [[1, 1], [3, 1], [1, 3], [3, 3]], 5: [[1, 1], [3, 1], [2, 2], [1, 3], [3, 3]], 6: [[1, 1], [3, 1], [1, 2], [3, 2], [1, 3], [3, 3]] }[n];
    return `<svg viewBox="0 0 4 4" aria-hidden="true">${P5.map(([x, y]) => `<circle cx="${x}" cy="${y}" r=".38"/>`).join('')}</svg>`;
  }

  function tapPoint(p) {
    if (G.over || G.turn !== 'p' || !G.legal || busy) return;
    const nm = nextMoves();
    if (selFrom !== null) {
      const opts = nm.filter(m => m[0] === selFrom && m[1] === p).sort((a, b) => a[2] - b[2]);
      if (opts.length) return humanMove(opts[0]);
    }
    const from = nm.filter(m => m[0] === p);
    if (!from.length) { selFrom = null; draw(); if (G.b.bar.p && p !== 25) say('You have a checker on the bar: it has to come back in first.', 'no'); else if (nm.length) say(p === 0 ? 'Pick a checker first, then tap here to bear it off.' : 'No move from there with these dice. Points you can move from are outlined.', 'no'); return; }
    const targets = [...new Set(from.map(m => m[1]))];
    if (targets.length === 1) return humanMove(from.sort((a, b) => a[2] - b[2])[0]);
    selFrom = p; say(`Choose where to move from ${ptName(p)}: the places you can go are lit up.`, 'hint'); draw();
  }
  svg.addEventListener('click', e => { const g = e.target.closest('[data-pt]'); if (g) tapPoint(+g.dataset.pt); });
  svg.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { const g = e.target.closest('[data-pt]'); if (g) { e.preventDefault(); tapPoint(+g.dataset.pt); } } });
  root.addEventListener('click', e => {
    const a = e.target.closest('[data-bg-act]'), to = e.target.closest('[data-bg-to]');
    if (to) { const m = nextMoves().find(m => m[0] === selFrom && m[1] === +to.dataset.bgTo && m[2] === +to.dataset.bgDie); if (m) humanMove(m); }
    if (!a) return;
    const act = a.dataset.bgAct;
    if (act === 'roll') { G.dice = [roll(), roll()]; G.last = []; say(`You rolled ${G.dice[0]} and ${G.dice[1]}${G.dice[0] === G.dice[1] ? ': a double, so you play it four times' : ''}. Tap a checker to move it.`, 'hint'); beginHuman(); if (!maxLen()) say(`You rolled ${G.dice[0]} and ${G.dice[1]}, but no move is possible. Tap Pass.`, 'no'); }
    if (act === 'undo') { G.b = copy(G.start); G.done = []; selFrom = null; save(); draw(); say('Turn undone. Play it again.'); }
    if (act === 'done') endHuman();
    if (act === 'new') newGame();
  });
  root.querySelector('[data-bg-restart]').addEventListener('click', () => { if (G.over || window.confirm('Start a new game? This one will be lost.')) newGame(); });
  if (!G) newGame();
  else { draw(); if (G.turn === 'c' && !G.over) setTimeout(() => cpuTurn(false), 600); else if (!G.over) say(G.dice ? 'Carrying on where you left off.' : 'Your turn: tap Roll.'); }
})();

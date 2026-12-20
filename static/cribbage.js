/* Cribbage against the computer (RUNBOOK §6y): two players, six cards each, first to 121.
   The computer counts every hand and shows its working, so the game also teaches the counting.
   Saved in this browser ("ddr_cribbage"). */
(function () {
  const C = window.DDRCards, root = document.querySelector('[data-crib]');
  const $ = (s, r = root) => r && r.querySelector(s);
  const val = c => Math.min(c.r, 10);
  const RW = { 1: 'aces', 2: 'twos', 3: 'threes', 4: 'fours', 5: 'fives', 6: 'sixes', 7: 'sevens', 8: 'eights', 9: 'nines', 10: 'tens', 11: 'jacks', 12: 'queens', 13: 'kings' };
  const T = c => C.RTXT[c.r] + C.SYM[c.s];

  // ---------- counting (shared by the page and the build's self-test)
  function subsets(a) { const out = []; for (let m = 1; m < 1 << a.length; m++) out.push(a.filter((_, i) => m & (1 << i))); return out; }
  function handScore(hand, starter, crib) {
    const all = hand.concat(starter ? [starter] : []), parts = [];
    for (const s of subsets(all)) if (s.reduce((t, c) => t + val(c), 0) === 15) parts.push(['Fifteen: ' + s.map(T).join(' + '), 2]);
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (all[i].r === all[j].r) parts.push(['Pair of ' + RW[all[i].r] + ': ' + T(all[i]) + ' ' + T(all[j]), 2]);
    for (let len = all.length; len >= 3; len--) {
      const runs = subsets(all).filter(s => s.length === len).filter(s => { const r = s.map(c => c.r).sort((a, b) => a - b); return r.every((x, k) => k === 0 || x === r[k - 1] + 1); });
      if (runs.length) { runs.forEach(s => parts.push(['Run of ' + len + ': ' + s.slice().sort((a, b) => a.r - b.r).map(T).join(' '), len])); break; }
    }
    if (hand.length === 4 && hand.every(c => c.s === hand[0].s)) {
      if (starter && starter.s === hand[0].s) parts.push(['Flush of five ' + C.SNAME[hand[0].s], 5]);
      else if (!crib) parts.push(['Flush of four ' + C.SNAME[hand[0].s], 4]);
    }
    if (starter) for (const c of hand) if (c.r === 11 && c.s === starter.s) parts.push(['One for his nob: the jack of ' + C.SNAME[c.s] + ', the starter\'s suit', 1]);
    return { total: parts.reduce((t, p) => t + p[1], 0), parts };
  }
  function pegScore(seq, count) {
    const parts = [];
    if (count === 15) parts.push(['Fifteen', 2]);
    if (count === 31) parts.push(['Thirty-one', 2]);
    let n = 1; while (n < seq.length && seq[seq.length - 1 - n].r === seq[seq.length - 1].r) n++;
    if (n >= 2) parts.push([n === 2 ? 'A pair' : n === 3 ? 'Three of a kind (pair royal)' : 'Four of a kind (double pair royal)', [0, 0, 2, 6, 12][n]]);
    for (let len = seq.length; len >= 3; len--) {
      const r = seq.slice(-len).map(c => c.r).sort((a, b) => a - b);
      if (r.every((x, k) => k === 0 || x === r[k - 1] + 1)) { parts.push(['A run of ' + len, len]); break; }
    }
    return parts;
  }
  window.DDRCrib = { handScore, pegScore };
  if (!C || !root) return;

  const KEY = C.store('ddr_cribbage');
  let P = KEY.get(); P.won = P.won || { p: 0, c: 0 };
  let G = P.game || null, picked = new Set(), busy = false;
  const save = () => { P.game = G; KEY.set(P); };
  const other = w => w === 'p' ? 'c' : 'p';
  const WHO = { p: 'You', c: 'The computer' }, whose = w => w === 'p' ? 'your' : "the computer's";
  const say = (t, kind) => { const m = $('[data-crib-msg]'); m.textContent = t || '\u00a0'; m.dataset.kind = kind || ''; };
  const log = t => { G.log.unshift(t); G.log = G.log.slice(0, 8); };

  function add(who, pts, why) {
    if (!pts || G.phase === 'over') return false;
    G.score[who] = Math.min(121, G.score[who] + pts);
    log(`${WHO[who]}: ${why} (${pts}) → ${G.score[who]}`);
    if (G.score[who] >= 121) {
      G.phase = 'over'; G.winner = who; P.won[who]++;
      C.track('game_done', { game: 'cribbage', result: who === 'p' ? 'won' : 'lost' });
      return true;
    }
    return false;
  }

  function newGame() {
    const d = C.shuffle(C.deck()), a = d[0], b = d.find(c => c.r !== a.r);
    G = { score: { p: 0, c: 0 }, dealer: a.r < b.r ? 'p' : 'c', log: [], phase: 'discard' };
    log(`Cut for deal: you ${T(a)}, the computer ${T(b)}. Lower card deals: ${a.r < b.r ? 'you deal' : 'the computer deals'}.`);
    C.track('game_start', { game: 'cribbage' });
    newHand(true);
  }
  function newHand(first) {
    if (!first) G.dealer = other(G.dealer);
    const d = C.shuffle(C.deck());
    G.deck = d.slice(12); G.hand = { p: d.slice(0, 6).sort(byRank), c: d.slice(6, 12) };
    G.crib = []; G.starter = null; G.phase = 'discard'; G.show = null;
    const cd = cpuDiscard(G.hand.c, G.dealer === 'c');
    G.hand.c = G.hand.c.filter(c => !cd.includes(c)); G.crib.push(...cd);
    picked.clear(); save(); draw();
    say(`Choose two cards for ${whose(G.dealer)} crib.`);
  }
  const byRank = (a, b) => a.r - b.r || C.SUITS.indexOf(a.s) - C.SUITS.indexOf(b.s);
  const same = (a, b) => a.r === b.r && a.s === b.s;

  function cpuDiscard(six, mine) {
    const seen = six, unknown = C.deck().filter(c => !seen.some(s => same(s, c)));
    let best = null, bestV = -1e9;
    for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) {
      const keep = six.filter((_, k) => k !== i && k !== j), out = [six[i], six[j]];
      let ev = 0; for (const s of unknown) ev += handScore(keep, s, false).total; ev /= unknown.length;
      let cr = handScore(out, null, true).total + (out.some(c => c.r === 5) ? 1 : 0) + (Math.abs(out[0].r - out[1].r) === 1 ? .5 : 0);
      ev += mine ? cr : -cr;
      if (ev > bestV) { bestV = ev; best = out; }
    }
    return best;
  }

  function discard() {
    if (picked.size !== 2) return;
    const out = [...picked].map(i => G.hand.p[i]);
    G.hand.p = G.hand.p.filter((_, i) => !picked.has(i)); G.crib.push(...out); picked.clear();
    G.keep = { p: G.hand.p.slice(), c: G.hand.c.slice() };
    G.starter = G.deck[0];
    log(`The starter is ${T(G.starter)}.`);
    G.phase = 'peg'; G.peg = { count: 0, seq: [], round: [], turn: other(G.dealer), last: null, said: {} };
    if (G.starter.r === 11 && add(G.dealer, 2, 'two for his heels (the starter is a jack)')) return finish();
    save(); draw(); step();
  }
  const canPlay = w => G.hand[w].some(c => G.peg.count + val(c) <= 31);

  function play(w, i) {
    const c = G.hand[w].splice(i, 1)[0], pg = G.peg;
    pg.count += val(c); pg.seq.push(c); pg.round.push({ c, w }); pg.last = w;
    const parts = pegScore(pg.seq, pg.count);
    say(`${WHO[w]} played ${C.label(c)}. Count ${pg.count}.` + (parts.length ? ' ' + parts.map(p => p[0] + ' for ' + p[1]).join(', ') + '.' : ''), parts.length ? (w === 'p' ? 'yes' : 'no') : '');
    for (const [why, pts] of parts) if (add(w, pts, why + ' in play')) return finish();
    if (pg.count === 31) { reset(); pg.turn = other(w); }
    else pg.turn = other(w);
    save(); draw(); step();
  }
  function reset() { const pg = G.peg; pg.count = 0; pg.seq = []; pg.said = {}; }
  // Work out whose turn it is, handle "go" and the last card, and let the computer play.
  function step() {
    if (G.phase !== 'peg') return;
    const pg = G.peg;
    if (!G.hand.p.length && !G.hand.c.length) {
      if (pg.count > 0 && pg.count < 31 && add(pg.last, 1, 'one for the last card')) return finish();
      return startShow();
    }
    const t = pg.turn;
    if (canPlay(t)) {
      if (t === 'c') { busy = true; draw(); setTimeout(() => { busy = false; play('c', cpuPick()); }, 750); }
      else { draw(); }
      return;
    }
    if (canPlay(other(t))) {
      if (G.hand[t].length && !pg.said[t]) { pg.said[t] = 1; log(`${WHO[t]}: go.`); if (t === 'c') say('The computer says go. Carry on if you can.'); }
      pg.turn = other(t); return step();
    }
    // neither can play: one for the go, and the count starts again
    if (pg.count > 0 && pg.count < 31 && add(pg.last, 1, 'one for the go')) return finish();
    const nxt = other(pg.last); reset(); pg.turn = nxt; save();
    return step();
  }
  function cpuPick() {
    const pg = G.peg, opts = G.hand.c.map((c, i) => [c, i]).filter(([c]) => pg.count + val(c) <= 31);
    let best = opts[0][1], bv = -1e9;
    for (const [c, i] of opts) {
      const n = pg.count + val(c), pts = pegScore(pg.seq.concat([c]), n).reduce((t, p) => t + p[1], 0);
      let v = pts * 10 + val(c) * .1;
      if (n === 5 || n === 21) v -= 4;
      if (pg.count === 0 && c.r === 5) v -= 3;
      if (n < 31 && n > 20 && G.hand.c.length > 1) v += .5;
      if (v > bv) { bv = v; best = i; }
    }
    return best;
  }

  function startShow() {
    const nd = other(G.dealer);
    G.phase = 'show';
    G.show = { i: 0, list: [
      { who: nd, title: (nd === 'p' ? 'Your hand' : "The computer's hand"), cards: G.keep[nd], crib: false },
      { who: G.dealer, title: (G.dealer === 'p' ? 'Your hand' : "The computer's hand"), cards: G.keep[G.dealer], crib: false },
      { who: G.dealer, title: (G.dealer === 'p' ? 'Your crib' : "The computer's crib"), cards: G.crib, crib: true }] };
    scoreShow();
  }
  function scoreShow() {
    const s = G.show.list[G.show.i], r = handScore(s.cards, G.starter, s.crib);
    s.res = r;
    say(`${s.title}: ${r.total} point${r.total === 1 ? '' : 's'}.`, s.who === 'p' ? 'yes' : '');
    if (add(s.who, r.total, s.crib ? 'the crib' : 'the hand')) return finish();
    save(); draw();
  }
  function nextShow() {
    if (G.show.i < 2) { G.show.i++; scoreShow(); }
    else newHand(false);
  }
  function finish() {
    save(); draw();
    say(G.winner === 'p' ? `You won, ${G.score.p} to ${G.score.c}.` + (G.score.c < 91 ? ' The computer did not reach 91, which is a skunk.' : '') : `The computer won, ${G.score.c} to ${G.score.p}. Another game?`, G.winner === 'p' ? 'yes' : 'no');
  }

  // ---------- drawing
  const cardBtn = (c, attrs, cls) => `<button type="button" class="cd${C.red(c) ? ' red' : ''}${cls || ''}" aria-label="${C.label(c)}" ${attrs || ''}>${C.face(c)}</button>`;
  const cardDiv = (c, cls) => `<div class="cd${C.red(c) ? ' red' : ''}${cls || ''}" role="img" aria-label="${C.label(c)}">${C.face(c)}</div>`;
  function track(who) {
    const s = G.score[who];
    return `<div class="cr-track"><span class="cr-who">${who === 'p' ? 'You' : 'Computer'}</span><div class="cr-bar" role="meter" aria-valuemin="0" aria-valuemax="121" aria-valuenow="${s}" aria-label="${who === 'p' ? 'Your' : "The computer's"} score"><i class="cr-${who}" style="width:${s / 121 * 100}%"></i>${[30, 60, 90].map(m => `<b style="left:${m / 121 * 100}%"></b>`).join('')}</div><strong>${s}</strong></div>`;
  }
  function draw() {
    const W = $('[data-crib-table]').clientWidth || 340, cw = Math.max(50, Math.min(84, Math.floor((W - 40) / 6)));
    root.style.setProperty('--cw', cw + 'px'); root.style.setProperty('--ch', Math.round(cw * 1.4) + 'px');
    $('[data-crib-score]').innerHTML = track('p') + track('c') + `<p class="meta">Dealer: ${G.dealer === 'p' ? 'you' : 'the computer'} · games won here: you ${P.won.p}, the computer ${P.won.c}</p>`;
    let mid = '';
    if (G.phase === 'peg' || (G.phase === 'over' && G.peg && !G.show)) {
      const pg = G.peg;
      mid = `<div class="cr-peg"><p class="cr-count">Count <strong>${pg.count}</strong></p><div class="cr-row">${pg.seq.map(c => cardDiv(c, ' small')).join('') || '<p class="meta">No cards in this count yet.</p>'}</div></div>`;
    }
    if (G.show) {
      const s = G.show.list[G.show.i];
      mid = `<div class="cr-show"><h3>${s.title}</h3><div class="cr-row">${s.cards.map(c => cardDiv(c, ' small')).join('')}<span class="cr-plus">+</span>${cardDiv(G.starter, ' small starter')}</div>
        <ul class="cr-parts">${s.res.parts.map(p => `<li><span>${p[0]}</span><strong>${p[1]}</strong></li>`).join('') || '<li><span>Nothing scores. In cribbage a hand of nothing is called nineteen, because nineteen is the one score a hand cannot make.</span><strong>0</strong></li>'}<li class="cr-tot"><span>Total</span><strong>${s.res.total}</strong></li></ul></div>`;
    }
    const cpuN = G.hand.c.length;
    $('[data-crib-cpu]').innerHTML = `<p class="meta">The computer's hand</p><div class="cr-row">${Array.from({ length: cpuN }, () => '<div class="cd back small" aria-hidden="true"></div>').join('')}${cpuN ? '' : '<p class="meta">All played.</p>'}<span class="sr-only">${cpuN} cards</span></div>`;
    $('[data-crib-starter]').innerHTML = G.starter ? `<p class="meta">Starter</p>${cardDiv(G.starter, ' small')}` : `<p class="meta">Starter</p><div class="cd back small" aria-hidden="true"></div>`;
    $('[data-crib-mid]').innerHTML = mid || `<p class="meta">Crib: ${G.dealer === 'p' ? 'yours' : "the computer's"}. ${G.crib.length} cards in it so far.</p>`;
    const yourTurn = G.phase === 'peg' && G.peg.turn === 'p' && !busy;
    $('[data-crib-hand]').innerHTML = G.hand.p.map((c, i) => {
      if (G.phase === 'discard') return cardBtn(c, `data-ci="${i}" aria-pressed="${picked.has(i)}"`, picked.has(i) ? ' sel' : '');
      const ok = yourTurn && G.peg.count + val(c) <= 31;
      return cardBtn(c, `data-ci="${i}"${ok ? '' : ' disabled'}`, ok ? ' dest' : '');
    }).join('') || '<p class="meta">Your cards are all played.</p>';
    let acts = '';
    if (G.phase === 'discard') acts = `<button type="button" class="btn" data-crib-act="crib"${picked.size === 2 ? '' : ' disabled'}>Put these two in ${whose(G.dealer)} crib</button>`;
    if (G.phase === 'peg' && G.peg.turn === 'p' && !busy && !canPlay('p')) acts = `<button type="button" class="btn" data-crib-act="go">Say go</button>`;
    if (G.phase === 'show') acts = `<button type="button" class="btn" data-crib-act="next">${G.show.i < 2 ? 'Next count' : 'Deal the next hand'}</button>`;
    if (G.phase === 'over') acts = `<button type="button" class="btn" data-crib-act="newgame">New game</button>`;
    $('[data-crib-acts]').innerHTML = acts;
    $('[data-crib-log]').innerHTML = G.log.map(l => `<li>${l}</li>`).join('');
    $('[data-crib-turn]').textContent = G.phase !== 'peg' ? '' : busy ? 'The computer is choosing a card…' : G.peg.turn === 'p' ? (canPlay('p') ? 'Your turn: play a card. The cards you can play are outlined.' : "You can't play without going over 31.") : '';
  }

  root.addEventListener('click', e => {
    const b = e.target.closest('[data-ci]'), a = e.target.closest('[data-crib-act]');
    if (b && !b.disabled) {
      const i = +b.dataset.ci;
      if (G.phase === 'discard') { if (picked.has(i)) picked.delete(i); else if (picked.size < 2) picked.add(i); else say('Two cards are chosen. Tap one again to put it back.'); draw(); if (picked.size === 2) say(`Ready: tap "Put these two in ${whose(G.dealer)} crib".`, 'hint'); }
      else if (G.phase === 'peg' && G.peg.turn === 'p' && !busy) play('p', i);
    }
    if (a) {
      const act = a.dataset.cribAct;
      if (act === 'crib') discard();
      if (act === 'go') { log('You: go.'); G.peg.said.p = 1; G.peg.turn = 'c'; say('You say go.'); step(); }
      if (act === 'next') nextShow();
      if (act === 'newgame') newGame();
    }
    if (e.target.closest('[data-crib-restart]') && confirmRestart()) newGame();
  });
  function confirmRestart() { return G.phase === 'over' || window.confirm('Start a new game? This one will be lost.'); }
  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(draw, 120); });
  if (!G) newGame();
  else { if (G.phase === 'peg' && G.peg.turn === 'c') { draw(); step(); } else draw(); if (G.phase === 'over') finish(); else if (G.phase === 'show') say('Carrying on where you left off.'); }
})();

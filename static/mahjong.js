/* Mahjong tiles (RUNBOOK §6y): match pairs of free tiles until the table is clear. Three layouts. Every deal is built
   backwards from an empty table, so it can always be finished; a shuffle part-way through is rebuilt the same way.
   A tile is free when nothing sits on it and its left or right side is open. Saved in this browser ("ddr_mahjong"). */
(function () {
  const C = window.DDRCards, root = document.querySelector('[data-mj]');

  // Positions are in half-tile units: a tile covers x..x+2, y..y+2 on its layer z.
  function grid(x0, y0, w, h, z, out) { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.push([(x0 + x) * 2, (y0 + y) * 2, z]); return out; }
  const LAYOUTS = {
    small: { name: 'Small', note: '36 tiles: good on a phone', pos: (() => { const o = []; grid(0, 0, 6, 4, 0, o); grid(1, 1, 4, 2, 1, o); o.push([4, 2, 2], [6, 2, 2], [4, 4, 2], [6, 4, 2]); return o; })() },
    medium: { name: 'Medium', note: '72 tiles', pos: (() => { const o = []; grid(0, 0, 8, 5, 0, o); grid(1, 1, 6, 3, 1, o); grid(2, 1, 4, 3, 2, o); o.push([6, 4, 3], [8, 4, 3]); return o; })() },
    turtle: { name: 'Turtle', note: '144 tiles: best on a bigger screen', pos: (() => {
      const o = [], rows = [[1, 12], [3, 8], [2, 10], [1, 12], [1, 12], [2, 10], [3, 8], [1, 12]];
      rows.forEach(([x0, w], y) => grid(x0, y, w, 1, 0, o));
      o.push([0, 7, 0], [26, 7, 0], [28, 7, 0]);
      grid(4, 1, 6, 6, 1, o); grid(5, 2, 4, 4, 2, o); grid(6, 3, 2, 2, 3, o); o.push([13, 7, 4]);
      return o; })() },
  };
  // Small 24 + 8 + 4 = 36; Medium 40 + 18 + 12 + 2 = 72; Turtle 87 + 36 + 16 + 4 + 1 = 144.

  // The 144 tiles: three suits of 1-9, four winds, three dragons (four of each), and four flowers and four seasons,
  // where any flower matches any flower and any season matches any season.
  const KINDS = [];
  for (const s of ['dot', 'bam', 'chr']) for (let n = 1; n <= 9; n++) KINDS.push({ k: s + n, s, n });
  ['E', 'S', 'W', 'N'].forEach(w => KINDS.push({ k: 'w' + w, s: 'wind', n: w }));
  ['R', 'G', 'B'].forEach(d => KINDS.push({ k: 'd' + d, s: 'dragon', n: d }));
  const PAIRS = [];                                    // 72 matching pairs of tile faces
  KINDS.forEach(t => { PAIRS.push([t.k, t.k], [t.k, t.k]); });
  PAIRS.push(['f1', 'f2'], ['f3', 'f4'], ['s1', 's2'], ['s3', 's4']);
  const group = k => k[0] === 'f' && k.length === 2 && /\d/.test(k[1]) ? 'flower' : k[0] === 's' && /^s\d$/.test(k) ? 'season' : k;
  const matches = (a, b) => group(a) === group(b);

  const SUITNAME = { dot: 'circles', bam: 'bamboo', chr: 'characters' };
  const WIND = { E: 'East', S: 'South', W: 'West', N: 'North' }, DRAGON = { R: 'Red dragon', G: 'Green dragon', B: 'White dragon' };
  const FLOWER = ['Plum', 'Orchid', 'Chrysanthemum', 'Bamboo flower'], SEASON = ['Spring', 'Summer', 'Autumn', 'Winter'];
  function tileName(k) {
    if (/^f\d$/.test(k)) return FLOWER[+k[1] - 1] + ' (flower: matches any flower)';
    if (/^s\d$/.test(k)) return SEASON[+k[1] - 1] + ' (season: matches any season)';
    if (/^w[ESWN]$/.test(k)) return WIND[k[1]] + ' wind';
    if (/^d[RGB]$/.test(k)) return DRAGON[k[1]];
    return k.slice(3) + ' of ' + SUITNAME[k.slice(0, 3)];
  }
  const CJK = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  function faceHTML(k) {
    if (/^f\d$/.test(k)) return `<b class="mj-fl">✿</b><small>Flower</small>`;
    if (/^s\d$/.test(k)) return `<b class="mj-se">${['❀', '☀', '❦', '❄'][+k[1] - 1]}</b><small>Season</small>`;
    if (/^w[ESWN]$/.test(k)) return `<b class="mj-wi">${k[1]}</b><small>${WIND[k[1]]}</small>`;
    if (/^d[RGB]$/.test(k)) return k[1] === 'B' ? '<b class="mj-dw"><i></i></b><small>White</small>' : `<b class="mj-d${k[1]}">${k[1] === 'R' ? '中' : '發'}</b><small>${k[1] === 'R' ? 'Red' : 'Green'}</small>`;
    const s = k.slice(0, 3), n = k.slice(3);
    return `<b class="mj-${s}">${n}</b><small class="mj-${s}">${s === 'dot' ? '●' : s === 'bam' ? '┃┃' : '萬 ' + CJK[n]}</small>`;
  }

  // ---------- rules
  const covers = (a, b) => Math.abs(a[0] - b[0]) < 2 && Math.abs(a[1] - b[1]) < 2;   // footprints overlap
  function isFree(t, tiles) {
    let left = false, right = false;
    for (const o of tiles) {
      if (o === t || o.gone) continue;
      if (o.z === t.z + 1 && covers([o.x, o.y], [t.x, t.y])) return false;
      if (o.z === t.z && Math.abs(o.y - t.y) < 2) { if (o.x === t.x - 2) left = true; if (o.x === t.x + 2) right = true; }
    }
    return !(left && right);
  }
  const live = tiles => tiles.filter(t => !t.gone);
  // Build a removal order for these positions, then put faces on it in pairs: that order always finishes.
  function solvableFaces(tiles, faces, rnd) {
    for (let attempt = 0; attempt < 400; attempt++) {
      const rest = tiles.map(t => ({ ...t, gone: false })), order = [];
      let ok = true;
      while (rest.some(t => !t.gone)) {
        const free = rest.filter(t => !t.gone && isFree(t, rest));
        if (free.length < 2) { ok = false; break; }
        // Prefer high, central tiles a little, so the table empties from the top down the way people play it.
        free.sort((a, b) => (b.z - a.z) + (rnd() - .5) * 3);
        const a = free[Math.floor(rnd() * Math.min(free.length, 4))];
        const others = free.filter(t => t !== a);
        const b = others[Math.floor(rnd() * others.length)];
        a.gone = b.gone = true; order.push([a.id, b.id]);
      }
      if (!ok) continue;
      const pairs = C.shuffle(faces.slice(), rnd), byId = {};
      order.forEach(([a, b], i) => { const [fa, fb] = rnd() < .5 ? pairs[i] : [pairs[i][1], pairs[i][0]]; byId[a] = fa; byId[b] = fb; });
      return byId;
    }
    return null;
  }

  window.DDRMahjong = { LAYOUTS, isFree, solvableFaces, PAIRS, matches };   // for the self-test
  if (!C || !root) return;
  const $ = (s, r = root) => r.querySelector(s), $$ = (s, r = root) => [...r.querySelectorAll(s)];
  const table = $('[data-mj-table]'), msg = $('[data-mj-msg]'), info = $('[data-mj-info]');
  const KEY = C.store('ddr_mahjong');
  const say = (t, kind) => { msg.textContent = t || '\u00a0'; msg.dataset.kind = kind || ''; };
  const today = () => C.iso(new Date());

  // ---------- state
  let P = KEY.get(); P.layout = P.layout || (window.innerWidth < 700 ? 'small' : 'medium'); P.wins = P.wins || {};
  let G = P.game && P.game.layout === P.layout ? P.game : null, hist = G ? (P.hist || []) : [], selId = null, hint = null;
  const save = () => { P.game = G; P.hist = hist.slice(-80); KEY.set(P); };

  function deal(layout, daily) {
    const L = LAYOUTS[layout], rnd = C.rng(daily ? 'mj-' + layout + '-' + today() : 'mj-' + Math.random());
    const tiles = L.pos.map((p, i) => ({ id: i, x: p[0], y: p[1], z: p[2], k: '', gone: false }));
    const faces = C.shuffle(PAIRS.slice(), rnd).slice(0, tiles.length / 2);
    const byId = solvableFaces(tiles, faces, rnd);
    tiles.forEach(t => { t.k = byId[t.id]; });
    G = { layout, daily: daily ? today() : '', tiles, moves: 0, shuffles: 0, won: false };
    hist = []; selId = null; hint = null; save(); draw();
    say(daily ? "Today's table. Everyone gets the same one." : 'A new table.');
    C.track('game_start', { game: 'mahjong', layout: L.name, deal: daily ? 'daily' : 'new' });
  }
  function openPairs() {
    const free = live(G.tiles).filter(t => isFree(t, G.tiles)), out = [];
    for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) if (matches(free[i].k, free[j].k)) out.push([free[i], free[j]]);
    return out;
  }
  function afterMove() {
    const left = live(G.tiles).length;
    if (!left) {
      G.won = true; P.wins[G.layout] = (P.wins[G.layout] || 0) + 1;
      say(`Table cleared in ${G.moves} pairs${G.shuffles ? ' and ' + G.shuffles + (G.shuffles > 1 ? ' shuffles' : ' shuffle') : ''}.`, 'yes');
      C.track('game_done', { game: 'mahjong', layout: LAYOUTS[G.layout].name });
    } else if (!openPairs().length) say('No pairs are open. Undo a move, or shuffle the tiles that are left.', 'no');
  }
  function tap(id) {
    if (G.won) return;
    const t = G.tiles[id];
    if (t.gone) return;
    hint = null;
    if (!isFree(t, G.tiles)) { say('That tile is held in. A tile is free when nothing is on top and its left or right side is open.', 'no'); selId = null; return draw(); }
    if (selId === null || selId === id) { selId = selId === id ? null : id; say(selId === null ? '\u00a0' : tileName(t.k) + '. Now tap its match.'); return draw(); }
    const a = G.tiles[selId];
    if (!matches(a.k, t.k)) { selId = id; say(tileName(t.k) + '. Now tap its match.'); return draw(); }
    hist.push(JSON.stringify(G)); a.gone = t.gone = true; G.moves++; selId = null;
    say('\u00a0'); afterMove(); save(); draw();
  }
  function shuffleLeft() {
    if (G.won) return;
    const rest = live(G.tiles), faces = [];
    const pool = rest.map(t => t.k).sort();
    // pair up what is left by group (flowers with flowers, seasons with seasons)
    const byG = {}; pool.forEach(k => (byG[group(k)] = byG[group(k)] || []).push(k));
    Object.values(byG).forEach(a => { for (let i = 0; i < a.length; i += 2) faces.push([a[i], a[i + 1]]); });
    const byId = solvableFaces(rest, faces, Math.random);
    if (!byId) { say('These tiles are stacked so that no shuffle can clear them. Undo a few moves or start a new table.', 'no'); return; }
    hist.push(JSON.stringify(G)); rest.forEach(t => { t.k = byId[t.id]; }); G.shuffles++; selId = null; hint = null;
    say('Shuffled. The tiles left can all be cleared from here.', 'hint'); save(); draw();
  }

  function draw() {
    const L = LAYOUTS[G.layout];
    const maxX = Math.max(...L.pos.map(p => p[0])) + 2, maxY = Math.max(...L.pos.map(p => p[1])) + 2;
    const W = table.parentElement.clientWidth || 340, lift = 4;
    let tw = Math.floor((W - 16) / (maxX / 2)); tw = Math.max(34, Math.min(70, tw));
    const th = Math.round(tw * 1.3), unitX = tw / 2, unitY = th / 2;
    table.style.width = Math.ceil(maxX * unitX + 16) + 'px'; table.style.height = Math.ceil(maxY * unitY + 16) + 'px';
    table.style.setProperty('--tw', tw + 'px'); table.style.setProperty('--th', th + 'px');
    const showFree = P.showFree !== false;
    const order = live(G.tiles).sort((a, b) => a.z - b.z || a.y - b.y || b.x - a.x);
    table.innerHTML = order.map(t => {
      const free = isFree(t, G.tiles), cls = ['mj-t'];
      if (showFree && !free) cls.push('held');
      if (t.id === selId) cls.push('sel');
      if (hint && hint.includes(t.id)) cls.push('hint');
      return `<button type="button" class="${cls.join(' ')}" data-id="${t.id}" title="${tileName(t.k).split(" (")[0]}" style="left:${8 + t.x * unitX - t.z * lift}px;top:${8 + t.y * unitY - t.z * lift}px;z-index:${t.z * 100 + t.y + 1}" aria-label="${tileName(t.k)}${free ? '' : ', held in'}${t.id === selId ? ', chosen' : ''}"${free ? '' : ' tabindex="-1"'}>${faceHTML(t.k)}</button>`;
    }).join('');
    $$('[data-mj-layout]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mjLayout === G.layout));
    $('[data-mj-free]').setAttribute('aria-pressed', showFree);
    const left = live(G.tiles).length;
    info.textContent = `${L.name} · ${G.daily === today() ? "today's table" : G.daily ? 'table of ' + G.daily : 'a new table'} · ${left} tiles left · ${openPairs().length} open pairs · tables cleared here: ${P.wins[G.layout] || 0}`;
    $('[data-mj-act="undo"]').disabled = !hist.length;
  }

  table.addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) tap(+b.dataset.id); });
  root.addEventListener('click', e => {
    const l = e.target.closest('[data-mj-layout]'), a = e.target.closest('[data-mj-act]'), f = e.target.closest('[data-mj-free]');
    if (l) { P.layout = l.dataset.mjLayout; deal(P.layout, true); }
    if (f) { P.showFree = !(P.showFree !== false); save(); draw(); }
    if (!a) return;
    const act = a.dataset.mjAct;
    if (G.won && ['hint', 'shuffle', 'undo'].includes(act)) { say('This table is cleared. Tap New table or Today\'s table to play again.', 'yes'); return; }
    if (act === 'undo' && hist.length) { G = JSON.parse(hist.pop()); selId = null; hint = null; save(); draw(); say('Move undone.'); }
    if (act === 'hint') { const p = openPairs(); if (!p.length) say('No pairs are open. Try Shuffle.', 'no'); else { const q = p[Math.floor(Math.random() * p.length)]; hint = [q[0].id, q[1].id]; selId = null; say('These two match: ' + tileName(q[0].k).split(' (')[0] + ' and ' + tileName(q[1].k).split(' (')[0] + '.', 'hint'); draw(); } }
    if (act === 'shuffle') shuffleLeft();
    if (act === 'new') deal(G.layout, false);
    if (act === 'daily') deal(G.layout, true);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && selId !== null) { selId = null; say('\u00a0'); draw(); } });
  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(draw, 120); });
  Object.entries(LAYOUTS).forEach(([k, L]) => { if (L.pos.length % 2) console.error('mahjong layout ' + k + ' is odd'); });
  if (!G) deal(P.layout, true); else { draw(); say(G.won ? 'This table is cleared. Deal again whenever you like.' : 'Carrying on where you left off.'); }
})();

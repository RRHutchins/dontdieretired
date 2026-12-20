/* Shared helpers for the card games (Solitaire, Cribbage): RUNBOOK §6y.
   A card is {r: 1..13, s: 's'|'h'|'d'|'c'}. Everything runs in the browser. */
(function () {
  const SUITS = ['s', 'h', 'd', 'c'];
  const SYM = { s: '♠', h: '♥', d: '♦', c: '♣' };
  const SNAME = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' };
  const RTXT = [, 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const RNAME = [, 'Ace', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King'];
  const red = c => c.s === 'h' || c.s === 'd';
  // Small seeded random number generator (mulberry32), so a "deal of the day" is the same for everyone.
  function rng(seed) {
    let a = 0;
    for (const ch of String(seed)) a = (Math.imul(a ^ ch.charCodeAt(0), 2654435761) + 0x9e3779b9) | 0;
    return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function shuffle(a, rnd) { rnd = rnd || Math.random; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function deck() { const d = []; for (const s of SUITS) for (let r = 1; r <= 13; r++) d.push({ r, s }); return d; }
  const label = c => RNAME[c.r] + ' of ' + SNAME[c.s];
  const short = c => RTXT[c.r] + SYM[c.s];
  // The face of a card as HTML (the caller wraps it in a button or a div).
  const face = c => `<span class="cd-i" aria-hidden="true"><b>${RTXT[c.r]}</b><i>${SYM[c.s]}</i></span><span class="cd-m" aria-hidden="true">${c.r > 10 ? RTXT[c.r] : SYM[c.s]}</span>`;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const store = (key) => ({
    get() { try { return JSON.parse(localStorage.getItem(key) || '{}'); } catch (e) { return {}; } },
    set(v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} },
  });
  const track = (n, p) => { if (window.plausible) window.plausible(n, { props: p || {} }); };
  window.DDRCards = { SUITS, SYM, SNAME, RTXT, RNAME, red, rng, shuffle, deck, label, short, face, iso, store, track };
})();

/* Your year on one page (RUNBOOK §6x row 15, 21 Dec 2026): a picture of "Done this year" on My year, to keep, print or
   send. Drawn here in the browser on a canvas from DDRPlan.review() (only what the reader marked done), with the site's
   own fonts and sunrise mark; nothing is sent anywhere. "Save the picture" downloads it; "Send it" uses the device's own
   share sheet where it can share files. Every word is the reader's own titles or content/planner.yaml → notes.review_*.
   No age, no comparison with anyone, no count we did not see in their list. */
(function () {
  const W = 1080, PAD = 84;
  const C = { bg: '#fbf7f0', ink: '#1b1b1f', brand: '#b23a48', gold: '#9a6414', soft: '#5b5f66', line: '#e6e1d8' };
  let url = '';
  const img = src => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
  // cut a line to fit, with an ellipsis (titles are the activities' own; nothing is reworded)
  function fit(ctx, t, max) {
    if (ctx.measureText(t).width <= max) return t;
    let s = t; while (s.length > 1 && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
    return s.replace(/\s+$/, '') + '…';
  }
  async function draw(r, o) {
    const N = o.words, f = o.fill;
    try { await Promise.all(['700 80px Fraunces', '600 40px "Source Sans 3"', '400 40px "Source Sans 3"'].map(x => document.fonts.load(x))); } catch (e) { /* the browser's own fonts */ }
    const H = r.list.length <= 5 ? 1080 : 1350;   // square when there is little to list, so the picture is not mostly empty
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = C.brand; ctx.fillRect(0, 0, W, 16);
    const mark = await img('/static/logo-mark.svg');
    let y = 96;
    if (mark) ctx.drawImage(mark, PAD, y - 6, 72, 72);
    ctx.fillStyle = C.ink; ctx.font = '700 40px Fraunces, Georgia, serif'; ctx.textBaseline = 'middle';
    ctx.fillText("Don't Die Retired", PAD + (mark ? 92 : 0), y + 30);
    ctx.textBaseline = 'alphabetic';
    y = 300;
    ctx.font = '700 120px Fraunces, Georgia, serif'; ctx.fillText(f(N.review_title, { year: r.year }), PAD, y);
    y += 86;
    ctx.fillStyle = C.brand; ctx.font = '600 60px "Source Sans 3", Arial, sans-serif';
    const count = r.n === 1 ? N.review_one : f(N.review_many, { n: r.n });
    const when = r.months > 1 ? f(N.review_months, { n: r.months }) : N.review_month;
    ctx.fillText(count + ' ' + when, PAD, y);
    y += 70;
    const cats = r.cats.filter(c => o.labels[c.id]).map(c => o.labels[c.id] + ' ' + c.n).join('  ·  ');
    if (cats) { ctx.fillStyle = C.soft; ctx.font = '400 40px "Source Sans 3", Arial, sans-serif'; ctx.fillText(fit(ctx, cats, W - 2 * PAD), PAD, y); y += 40; }
    y += 30; ctx.fillStyle = C.line; ctx.fillRect(PAD, y, W - 2 * PAD, 3); y += 74;
    const ROWS = 10, list = r.list.slice(0, r.list.length > ROWS ? ROWS - 1 : ROWS);
    list.forEach(x => {
      ctx.fillStyle = C.gold; ctx.font = '600 38px "Source Sans 3", Arial, sans-serif'; ctx.fillText(o.month(x.on), PAD, y);
      ctx.fillStyle = C.ink; ctx.font = '400 40px "Source Sans 3", Arial, sans-serif'; ctx.fillText(fit(ctx, x.title, W - 2 * PAD - 110), PAD + 110, y);
      y += 66;
    });
    if (r.list.length > list.length) { ctx.fillStyle = C.soft; ctx.font = '400 38px "Source Sans 3", Arial, sans-serif'; ctx.fillText(f(N.review_more, { n: r.list.length - list.length }), PAD + 110, y); }
    ctx.fillStyle = C.soft; ctx.font = '400 32px "Source Sans 3", Arial, sans-serif'; ctx.fillText(N.review_foot, PAD, H - 70);
    return cv;
  }
  let busy = false;
  function close(box) { box.hidden = true; box.textContent = ''; if (url) { URL.revokeObjectURL(url); url = ''; } }
  // review: one picture at a time; a press while one is being drawn is ignored; if the browser cannot draw it, say so
  async function open(r, o) {
    if (busy) return; busy = true;
    try { await make(r, o); }
    catch (e) { if (o.box) { o.box.hidden = false; const p = document.createElement('p'); p.className = 'pl-err'; p.textContent = 'This browser could not make the picture.'; o.box.append(p); } }
    finally { busy = false; }
  }
  async function make(r, o) {
    const box = o.box; if (!box || !r.n) return;
    const N = o.words, f = o.fill;
    box.hidden = false; box.textContent = '';
    const p = document.createElement('p'); p.className = 'meta'; p.textContent = f(N.review_help, { year: r.year }); box.append(p);
    const cv = await draw(r, o);
    const blob = await new Promise(ok => cv.toBlob(ok, 'image/png'));
    if (!blob) throw new Error('no picture');
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    const name = 'My ' + r.year + '.png';
    const im = document.createElement('img'); im.src = url; im.width = 540; im.height = cv.height / 2; im.className = 'my-rev-img';
    im.alt = f(N.review_alt, { year: r.year, count: r.n === 1 ? N.review_one : f(N.review_many, { n: r.n }), titles: r.list.map(x => x.title).join(', ') });
    box.append(im);
    const acts = document.createElement('p'); acts.className = 'pl-acts';
    const a = document.createElement('a'); a.className = 'btn btn-small'; a.href = url; a.download = name; a.textContent = N.review_save; acts.append(a);
    const file = typeof File === 'function' ? new File([blob], name, { type: 'image/png' }) : null;
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-small btn-ghost'; b.textContent = N.review_share;
      b.addEventListener('click', () => { navigator.share({ files: [file], title: f(N.review_title, { year: r.year }) }).catch(() => {}); });
      acts.append(' ', b);
    }
    box.append(acts);
    a.focus();
  }
  window.DDRYearReview = { open, close, draw };
})();

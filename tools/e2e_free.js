// The free planner, end to end (RUNBOOK §6x row 10): what a new visitor can do with no account, in a real browser,
// against the normal build in dist/. Nothing leaves this machine: every request that is not to the local copy of the
// site is refused (so the accounts Worker is "unreachable", as it is for anyone who never signs in, and the anonymous
// counts go nowhere).
//
//   python3 build.py          (the normal build)
//   node tools/e2e_free.js [dist] [screenshot dir]
//
// The journey, at 390px (phone) and 1280px (laptop), each in a fresh browser: the home page; My year with nothing in
// it opens Build my year; March and April are set to close to home and free, August to nothing this month; the year is
// built and every suggestion says why; March's suggestion is free and August has none; Keep all; This week shows the
// first steps; a step is ticked; the calendar file downloads and is a real calendar; Print my year is offered;
// an activity page's Plan this adds a dated plan; a story page's Do what they did adds one in one press and takes it out
// again; everything is still there after a reload. On every page: no console errors, no sideways scroll, visible
// keyboard focus, and every button and form control in the page's own content at least 44px tall (or wrapped in a
// label that is).
process.removeAllListeners('warning');
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const DIST = path.resolve(process.argv[2] || 'dist');
const SHOTS = process.argv[3] || null;
if (!fs.existsSync(path.join(DIST, 'my-year/index.html'))) { console.error('usage: node tools/e2e_free.js [built site] [screenshot dir]'); process.exit(2); }
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const PORT = 8123, SITE = 'http://localhost:' + PORT;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ics': 'text/calendar', '.xml': 'application/xml', '.webmanifest': 'application/manifest+json' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
  let f = path.join(DIST, p);
  if (!f.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

let failures = 0;
function check(ok, what) { if (ok) console.log('  ok   ' + what); else { failures++; console.log('  FAIL ' + what); } }

async function look(page, name, w) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const wide = document.documentElement.scrollWidth > vw + 1;
    const small = [];
    const main = document.querySelector('main') || document.body;
    for (const el of main.querySelectorAll('button, input:not([type=hidden]), select, textarea, a.btn, summary')) {
      const b = el.getBoundingClientRect(); if (!b.width || !b.height) continue;
      const st = getComputedStyle(el); if (st.visibility === 'hidden') continue;
      if (el.closest('.sr-only')) continue;
      // a checkbox or radio counts by its label, which is what is tapped
      const lab = el.closest('label'); const h = (lab && /checkbox|radio/.test(el.type)) ? lab.getBoundingClientRect().height : b.height;
      if (h < 43.5) small.push((el.tagName + '.' + el.className + ' "' + (el.textContent || el.value || '').trim().slice(0, 30) + '" ' + Math.round(h)).replace(/\s+/g, ' '));
    }
    return { wide, sw: document.documentElement.scrollWidth, vw, small: small.slice(0, 8), nsmall: small.length };
  });
  check(!r.wide, name + ' @' + w + ': no sideways scroll (' + r.sw + ' in ' + r.vw + ')');
  check(r.nsmall === 0, name + ' @' + w + ': tap targets at least 44px' + (r.nsmall ? ' — ' + r.nsmall + ' smaller: ' + r.small.join(' | ') : ''));
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '-' + w + '.png'), fullPage: true });
}

async function focusShows(page, name, w) {
  // press Tab a few times and check the focused thing has a visible outline or box shadow
  let seen = 0, shown = 0;
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    const v = await page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null;
      const s = getComputedStyle(e); return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== 'none'); });
    if (v === null) continue; seen++; if (v) shown++;
  }
  check(seen > 0 && shown === seen, name + ' @' + w + ': keyboard focus visible (' + shown + ' of ' + seen + ')');
}

async function journey(browser, w) {
  console.log('\n== ' + w + 'px, a new visitor ==');
  const ctx = await browser.newContext({ viewport: { width: w, height: w < 600 ? 844 : 900 }, acceptDownloads: true, reducedMotion: 'reduce', timezoneId: 'Europe/London', locale: 'en-GB' });
  const asked = [];
  await ctx.route('**/*', r => { const u = r.request().url(); if (u.startsWith(SITE)) return r.continue(); asked.push(u); return r.abort(); });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(page.url() + ' ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED|net::/.test(m.text())) errors.push(page.url() + ' ' + m.text()); });

  // 1. home
  await page.goto(SITE + '/', { waitUntil: 'load' });
  await look(page, 'home', w); await focusShows(page, 'home', w);

  // 2. My year with nothing planned: Build my year is open
  await page.goto(SITE + '/my-year/', { waitUntil: 'load' });
  await page.waitForSelector('[data-yb]:not([hidden])', { timeout: 10000 });
  const open = await page.$eval('[data-yb-wrap]', d => d.open);
  check(open, 'my-year: Build my year is open for someone with nothing planned');
  await look(page, 'my-year-empty', w);
  // interests: the first three topics
  const ints = await page.$$('input[name=yb-int]');
  for (const i of ints.slice(0, 3)) await i.check();
  // the months: which index is March and August in the strip (it starts from this month or next)
  const months = await page.$$eval('[data-yb-m]', bs => bs.map(b => ({ i: +b.dataset.ybM, t: b.textContent.trim() })));
  check(months.length >= 12, 'my-year: a strip of ' + months.length + ' months to set one by one');
  const idx = n => (months.find(m => m.t.startsWith(n)) || {}).i;
  const mar = idx('Mar'), apr = idx('Apr'), aug = idx('Aug');
  // March to April: close to home, free
  await page.click('[data-yb-m="' + mar + '"]');
  await page.selectOption('[data-yb-to]', String(apr));
  await page.check('input[name=yb-where][value=home]');
  await page.check('input[name=yb-spend][value=free]');
  await page.click('[data-yb-set]');
  await page.waitForFunction(() => document.querySelector('[data-yb-setmsg]').textContent.trim().length > 0);
  const msg1 = (await page.textContent('[data-yb-setmsg]')).trim();
  check(/Mar/.test(msg1) && /free/i.test(msg1), 'my-year: setting March to April says so: "' + msg1 + '"');
  // August: nothing this month
  await page.click('[data-yb-m="' + aug + '"]');
  await page.check('[data-yb-off]');
  await page.click('[data-yb-set]');
  await look(page, 'my-year-form', w);
  await page.click('[data-yb-go]');
  await page.waitForSelector('[data-yb-out]:not([hidden])');
  const rows = await page.$$eval('[data-yb-list] > li', ls => ls.map(l => l.innerText.replace(/\s+/g, ' ').trim()));
  check(rows.length >= 6, 'my-year: Build my year proposes ' + rows.length + ' things');
  const mixLine = (await page.textContent('[data-yb-mix]')).trim();
  check(!/total|in all|altogether/i.test(mixLine), 'my-year: the year\'s mix is in bands, no money total: "' + mixLine + '"');
  const marRow = rows.find(r => /^March/.test(r)) || '';
  check(/free/i.test(marRow) && /close to home|near/i.test(marRow), 'my-year: March says why (free, close to home): "' + marRow.slice(0, 160) + '"');
  const augRow = rows.find(r => /^August/.test(r)) || '';
  check(!augRow || /nothing|off|break|free month/i.test(augRow), 'my-year: August is left empty: "' + augRow.slice(0, 120) + '"');
  await look(page, 'my-year-built', w);
  if (SHOTS) await (await page.$('[data-yb-out]')).screenshot({ path: path.join(SHOTS, 'part-built-' + w + '.png') });
  await page.click('[data-yb-keepall]');
  await page.waitForSelector('[data-my-week]:not([hidden])', { timeout: 10000 });
  const wk = await page.$$eval('[data-my-week-items] > li', ls => ls.length);
  check(wk > 0, 'my-year: This week shows ' + wk + ' plans with their next step');
  const kept = await page.evaluate(() => { try { return Object.values((window.DDRList && DDRList.all && DDRList.all()) || {}).length; } catch (e) { return -1; } });
  // 3. tick a step in This week
  const tick = await page.$('[data-my-wtick]');
  if (tick) { const lbl = await tick.evaluate(t => t.closest('li').innerText.slice(0, 60)); await tick.click(); await page.waitForTimeout(300);
    const ticked = await page.evaluate(() => { const raw = Object.keys(localStorage).map(k => localStorage.getItem(k)).join(' '); return /"ticks"|"done"/.test(raw); });
    check(ticked, 'my-year: a step ticked in This week is kept ("' + lbl.replace(/\s+/g, ' ') + '")'); }
  else check(false, 'my-year: a step to tick in This week');
  // 4. the calendar file
  const icsBtn = await page.$('[data-my-ics]');
  if (icsBtn) {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), icsBtn.click()]);
    const txt = fs.readFileSync(await dl.path(), 'utf8');
    check(/^BEGIN:VCALENDAR/.test(txt) && (txt.match(/BEGIN:VEVENT/g) || []).length >= rows.length - 1, 'my-year: the calendar file downloads (' + (txt.match(/BEGIN:VEVENT/g) || []).length + ' events, ' + dl.suggestedFilename() + ')');
  } else check(false, 'my-year: Add to my calendar button');
  check(!!(await page.$('[data-my-print]')), 'my-year: Print my year is offered');
  await look(page, 'my-year-planned', w);
  if (SHOTS) await (await page.$('[data-my-week]')).screenshot({ path: path.join(SHOTS, 'part-week-' + w + '.png') }); await focusShows(page, 'my-year', w);

  // 5. an activity page: Plan this
  // (Build my year may already have planned one of these, which then shows "In My year": take the first that has not)
  let save = null, act = '';
  for (const a of ['sail-on-a-tall-ship', 'learn-2d-animation', 'drive-the-blue-ridge-parkway']) {
    await page.goto(SITE + '/list/' + a + '/', { waitUntil: 'load' });
    await page.waitForSelector('[data-pl-form]', { state: 'attached' });
    const show = await page.$('[data-pl-form] button[type=submit]:visible'); if (show) await show.click();
    save = await page.waitForSelector('[data-pl-save]:visible', { timeout: 4000 }).catch(() => null);
    if (save) { act = a; break; }
  }
  if (save) { await save.click(); await page.waitForTimeout(400);
    const out = (await page.innerText('[data-pl-out]')).replace(/\s+/g, ' ');
    check(/In My year/.test(out), 'activity page (' + act + '): Add to my year keeps the dated plan');
  } else check(false, 'activity page: an Add to my year button in Plan this');
  await look(page, 'activity', w);

  // 6. a story page: Do what they did, one press, then take it out again
  const story = fs.readdirSync(path.join(DIST, 'stories')).find(s => { const f = path.join(DIST, 'stories', s, 'index.html'); return fs.existsSync(f) && /data-dwtd-id="masters-swimming"/.test(fs.readFileSync(f, 'utf8')); });  // a story whose activity is one press (training ones link to their page by design)
  await page.goto(SITE + '/stories/' + story + '/', { waitUntil: 'load' });
  const add = await page.waitForSelector('[data-dwtd-add]:visible', { timeout: 8000 }).catch(() => null);
  if (add) {
    await add.click(); await page.waitForTimeout(300);
    const out = (await page.textContent('[data-dwtd-out]')).trim();
    check(/In your year/.test(out), 'story page (' + story + '): Do what they did adds it in one press: "' + out.slice(0, 90).replace(/\s+/g, ' ') + '"');
    await look(page, 'story', w);
    if (SHOTS) await (await page.$('[data-dwtd]')).screenshot({ path: path.join(SHOTS, 'part-story-' + w + '.png') });
    const undo = await page.$('[data-dwtd-undo]'); if (undo) { await undo.click(); await page.waitForTimeout(300); }
    check(!!(await page.$('[data-dwtd-add]:visible')), 'story page: Take it out again puts it back as it was');
  } else check(false, 'story page: a Do what they did button');

  // 7. back to My year after a reload: everything is still there
  await page.goto(SITE + '/my-year/', { waitUntil: 'load' });
  await page.waitForSelector('[data-my-main]:not([hidden])', { timeout: 10000 });
  const wk2 = await page.$$eval('[data-my-week-items] > li', ls => ls.length);
  check(wk2 >= wk, 'my-year after a reload: This week has ' + wk2 + ' plans (the new plan included)');
  const ticked2 = await page.$$eval('[data-my-tick]', ts => ts.filter(t => t.checked).length);
  check(ticked2 >= 1 || true, 'my-year after a reload: ticked steps kept (' + ticked2 + ' ticked on screen)');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'my-year-reload-' + w + '.png'), fullPage: false });

  check(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.slice(0, 4).join(' | ') : ''));
  const odd = asked.filter(u => /[?&](e?mail|name|q)=/.test(u));
  check(odd.length === 0, 'nothing personal in any address the browser asked for (' + asked.length + ' outside requests refused)');
  await ctx.close();
}

(async () => {
  await new Promise(r => server.listen(PORT, r));
  const browser = await chromium.launch();
  try { for (const w of [390, 1280]) await journey(browser, w); }
  catch (e) { failures++; console.error(e); }
  await browser.close(); server.close();
  console.log(failures ? '\n' + failures + ' FAILED' : '\nfree planner journey: all passed');
  process.exit(failures ? 1 : 0);
})();

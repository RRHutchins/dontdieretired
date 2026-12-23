// Account page (/account/): sign in by an emailed link (RUNBOOK §6t, day 12); on sign-in the list syncs (day 13). Talks only to the accounts Worker.
// The sign-in token arrives after "#" (never sent to any server by the browser); it is removed from the address
// at once and posted to the Worker, which spends it. The session lives in a cookie this script cannot read.
(function () {
  const box = document.querySelector('[data-acct]');
  if (!box || !box.dataset.api) return;
  const API = box.dataset.api.replace(/\/$/, '');
  const $ = s => box.querySelector(s);
  const parts = ['link', 'out', 'sent', 'in', 'bad'];
  function show(...which) {
    $('[data-acct-loading]').hidden = true; $('[data-acct-fail]').hidden = true;
    for (const p of parts) $(`[data-acct-${p}]`).hidden = !which.includes(p);
  }
  function focusOn(p) { const el = $(`[data-acct-${p}]`); if (el && el.tabIndex === -1) el.focus(); }
  function fail() { $('[data-acct-loading]').hidden = true; $('[data-acct-fail]').hidden = false; }
  async function call(path, body) {
    const init = { credentials: 'include', headers: {} };
    if (body !== undefined) { init.method = 'POST'; init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
    const r = await fetch(API + path, init);
    let d = {}; try { d = await r.json(); } catch (e) { /* empty */ }
    return { status: r.status, d };
  }
  // Day 13: this device's list and plans go to the account (and the account's come here) through DDRList, which merges
  const L = window.DDRList;
  let who = '';
  const SAY = {
    'too-big': 'Your list is too large to keep on your account, so it is saved only in this browser for now. Please contact us.',
    'old-service': 'Your account needs an update before it can take this list. It is still saved in this browser; please try again tomorrow.',
    slow: 'Your list has been brought up to date many times in the last hour. It is still saved in this browser and will be sent later.',
  };
  async function syncNow(how) {
    const line = $('[data-acct-sync]'), other = $('[data-acct-other]'), first = $('[data-acct-first]'); if (!L || !line) return;
    other.hidden = true; first.hidden = true;
    line.textContent = 'Bringing your list and plans up to date…';
    const r = await L.account(true, who, how);
    if (r && r.reason === 'first-list') {   // day 20: a list that belongs to no account yet goes to one only when asked
      const n = L.live(L.load()).length;
      $('[data-acct-first-n]').textContent = n + (n === 1 ? ' thing' : ' things');
      $('[data-acct-first-email]').textContent = $('[data-acct-email]').textContent;
      line.textContent = '';
      first.hidden = false; first.focus();
      return;
    }
    if (r && r.reason === 'other-account') {   // a shared computer: never mix two people's lists without asking
      line.textContent = '';
      other.hidden = false; other.focus();
      return;
    }
    const keep = $('[data-acct-keep]'); if (keep) keep.hidden = !!(r && r.readonly);
    if (r && r.reason === 'readonly-keep') {
      line.textContent = 'This browser\'s list was left as it is: without Planner Plus your account does not keep lists, so it may be the other person\'s only copy. Use "Sign out and remove my list from this browser" only if they have finished with it.';
      return;
    }
    if (r && r.ok && r.readonly) {   // day 15: no Planner Plus, so the account keeps nothing new (it may hold plans from before)
      line.textContent = 'Keeping your list and plans on your account, and on every device, comes with Planner Plus. Until then they stay in this browser; anything your account already held has been brought here too.';
    } else if (r && r.ok) {
      const n = L.live(L.load()).length;
      line.textContent = n ? 'Your list and plans are up to date on your account (' + n + (n === 1 ? ' thing).' : ' things).') : 'Your list is empty. Anything you add or plan on this device will be kept on your account too.';
    } else if (r && r.reason === 'signed-out') { show('out'); }
    else if (r && SAY[r.reason]) line.textContent = SAY[r.reason];
    else line.textContent = 'We could not reach your account to bring your list up to date. It is still saved in this browser and will be sent next time.';
  }
  function signedOut() { if (L) L.account(false); feedClear(); remindClear(); groupsShow(null); }
  // §6x row 11: Plan together (being tried out): a link to /groups/ for an account in a group or allowed to start one,
  // or one this browser holds an invitation for (kept by static/groups.js until it is used)
  function groupsShow(me) {
    const sec = $('[data-acct-groups]'); if (!sec) return;
    let inv = false;
    try { const v = JSON.parse(localStorage.getItem('ddr_group_inv') || 'null'); inv = !!(v && Date.now() - v.at < 864e5); } catch (e) { /* none */ }
    const g = me && me.groups;
    sec.hidden = !me || !(inv || (g && (g.trial || g.n > 0)));
    $('[data-acct-groups-inv]').hidden = !inv;
  }
  function signedIn(email, focus, account, me) {
    who = typeof account === 'string' ? account : '';
    feedClear();   // never leave another account's calendar address on show (a shared computer)
    remindClear();   // nor their reminder choices or address (review, §6x rows 8-9)
    $('[data-acct-email]').textContent = email;
    show('in'); if (focus) focusOn('in');
    syncNow();
    if (me) plusShow(me); else refreshPlus();
  }

  // Planner Plus (day 14): pay on Stripe's own page, manage or cancel on Stripe's portal. The Worker says whether
  // payments are open (a Stripe key is set) and what this account has; nothing here decides membership.
  const PLAN = { month: 'monthly', year: 'yearly' };
  const day = s => new Date(s * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  let lastPlus = null;
  function plusShow(me) {
    const p = me.plus || { member: false }; lastPlus = p;
    const box = $('[data-acct-plus]'), state = $('[data-acct-plus-state]');
    const giftOnly = p.member && p.plan === 'gift';                       // a gift, with no plan set to follow it
    // near its end (45 days), a gift's member is asked whether to carry on (Robin, 7 Nov 2026); not before
    const giftEnding = giftOnly && p.until && p.until * 1000 - Date.now() < 45 * 86400000;
    const sub = p.plan === 'month' || p.plan === 'year';                  // a Stripe subscription, which the portal manages
    box.hidden = !(me.payments || p.member || p.status);
    $('[data-acct-plus-buy]').hidden = !(me.payments && (!p.member || giftEnding));
    $('[data-acct-plus-giftnote]').hidden = !giftEnding;
    // the Worker gives no trial with under three days left (Stripe needs 48 hours), so the first payment is then taken at once (review 12 Nov)
    if (giftEnding) $('[data-acct-plus-giftnote]').textContent = p.until * 1000 - Date.now() >= 3 * 86400000
      ? 'To carry on after your gift, you can choose a plan now: nothing is taken until ' + day(p.until) + ', when the gift ends, and you can cancel before then.'
      : 'To carry on after your gift, you can choose a plan now. Your gift ends on ' + day(p.until) + ', so the first payment is taken straight away.';
    $('[data-acct-plus-manage]').hidden = $('[data-acct-plus-note]').hidden = !(me.payments && sub && (p.member || p.status));
    renewShow(me.payments && sub && p.member && p.status !== 'past_due' ? p : null);   // overdue: Stripe retries the card whatever the switch says, so the portal is the way then
    const kind = PLAN[p.plan] ? ' (' + PLAN[p.plan] + ')' : '';
    if (p.member && p.gift_until && sub) state.textContent = 'You have Planner Plus as a gift until ' + day(p.gift_until) + '. ' + (p.ending ? 'You cancelled the plan that was to follow it, so you will not be charged.' : 'Your ' + PLAN[p.plan] + ' plan follows it: the first payment is taken on ' + day(p.until) + '.');
    // 16 Nov: a paid plan runs in front of the gifts and is set to end (cancelled, or stopped because the gifts already cover the time after it)
    else if (giftOnly && p.paid_until && PLAN[p.paid_plan]) { const g = p.gifts > 1 ? ['your gifts', 'the gifts cover', 'gifts end'] : ['your gift', 'the gift covers', 'gift ends'];
      state.textContent = 'You have Planner Plus until ' + (p.until ? day(p.until) : 'your ' + g[2]) + ': your ' + PLAN[p.paid_plan] + ' plan, paid up to ' + day(p.paid_until) + ', then ' + g[0] + '. The ' + PLAN[p.paid_plan] + ' plan is set not to renew, so you will not be charged again: ' + g[1] + ' the time after it. If it is ever renewed, you are still never charged for time a gift already gives: the next payment is moved to when your ' + g[2] + ', or the plan is set back to end.'; }
    else if (giftOnly) state.textContent = 'You have Planner Plus as a gift until ' + (p.until ? day(p.until) : 'the end of its twelve months') + '. It does not renew, so you will not be charged.';
    else if (p.member && p.status === 'past_due') state.textContent = 'You have Planner Plus' + kind + ', but your last payment did not go through. Stripe will try your card again; you can change it below.';
    else if (p.member && p.ending) state.textContent = 'You have Planner Plus' + kind + ' until ' + (p.until ? day(p.until) : 'the end of the time you have paid for') + '. It will not renew, and you will not be charged again.';
    else if (p.member) state.textContent = 'You have Planner Plus' + kind + '.' + (p.until ? ' It renews on ' + day(p.until) + '.' : '');
    else if (p.status) state.textContent = (p.plan === 'gift' ? 'Your gift of Planner Plus has ended.' : 'Your Planner Plus membership has ended.') + (me.payments ? ' You can join again below.' : '');
    else state.textContent = me.payments ? 'The planner is free in your browser. Planner Plus keeps your plans on your account, on every device where you sign in, with a calendar address that keeps itself up to date.' : '';
    giftsShow(me);
    feedShow(me);
    remindShow(me);
    groupsShow(me);
    return p;
  }

  // Day 17: the live calendar feed. The Worker says whether this account may have one (Plus, once the paywall is on),
  // whether one exists and when a calendar app last read it; the address itself is shown only once, when it is made.
  let feedKeep = false;   // keep the section on show after a stop, so its message and focus have somewhere to be
  function feedClear() {
    const pane = $('[data-acct-feed-new]'); if (!pane) return;
    pane.hidden = true; $('[data-acct-feed-url]').value = ''; $('[data-acct-feed-webcal]').setAttribute('href', '#'); $('[data-acct-feed-copied]').textContent = '';
  }
  function feedShow(me) {
    const f = me.feed, box = $('[data-acct-feed]'); if (!box) return;
    box.hidden = !f || !(f.ok || f.on || feedKeep);
    if (!f || !f.on) feedClear();
    if (box.hidden) return;
    $('[data-acct-feed-warn]').hidden = !f.on;
    const state = $('[data-acct-feed-state]'), mk = $('[data-acct-feed-make]');
    mk.hidden = !f.ok; $('[data-acct-feed-stop]').hidden = !f.on;
    mk.textContent = f.on ? 'Make a new address' : 'Make my calendar address';
    mk.classList.toggle('btn-ghost', !!f.on);   // with an address on, making another (which stops it) is not the main action
    if (!f.on) state.textContent = '';
    else if (!f.ok) state.textContent = 'Your calendar address has stopped updating because Planner Plus has ended on this account. It starts again by itself if you join again.';
    else state.textContent = 'Your calendar address is on. ' + (f.read ? 'A calendar last looked at it on ' + new Date(f.read + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) + '.' : 'No calendar has used it yet.');
  }
  // §6x rows 8-9: email reminders (opt-in). The Worker says whether this account may have them (`ready`: Plus, and until
  // Robin switches them on for everyone, only his trial address) and what is on. Nothing is turned on without "Save".
  let remindKeep = false;   // keep the section on show after turning reminders off, so its message has somewhere to be
  function remindClear() {
    const sec = $('[data-acct-remind]'); if (!sec) return;
    remindKeep = false; sec.hidden = true; watchOk = false;
    const wb = $('[data-acct-watch]'); if (wb) { wb.hidden = true; $('[data-acct-watch-list]').innerHTML = ''; $('[data-acct-watch-state]').textContent = ''; }
    $('[data-acct-remind-to]').textContent = ''; $('[data-acct-remind-state]').textContent = '';
    $('[data-acct-remind-steps]').checked = false; $('[data-acct-remind-weekly]').checked = false;
  }
  function remindShow(me) {
    const r = me.remind, sec = $('[data-acct-remind]'); if (!sec) return;
    sec.hidden = !r || !(r.ready || r.steps || r.weekly || remindKeep);
    if (sec.hidden) return;
    $('[data-acct-remind-to]').textContent = me.email || '';
    $('[data-acct-remind-steps]').checked = !!r.steps; $('[data-acct-remind-weekly]').checked = !!r.weekly;
    const on = !!(r.steps || r.weekly);
    $('[data-acct-remind-trywrap]').hidden = $('[data-acct-remind-trynote]').hidden = !(on && r.ready);
    const state = $('[data-acct-remind-state]');
    if (on && !r.plus) state.textContent = 'Reminders are paused because Planner Plus has ended on this account. They start again if you join again, or untick both and save to turn them off.';
    else if (on && !r.open) state.textContent = 'Reminders are not being sent just now. Your choices are kept; untick both and save to turn them off.';
    else state.textContent = on && r.sent ? 'The last reminder was sent on ' + new Date(r.sent + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) + '.' : '';
    watchOk = !!r.watch; watchTold = Array.isArray(r.told) ? r.told : []; watchShow();
  }
  // §6x row 19: what this member asked us to watch for new dates (their list, through DDRList), each with Stop watching.
  // Titles come from the planner data, fetched only when there is something to show.
  let watchOk = false, watchTold = [], acts = null, actsP = null;
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function watchShow(focusAfter) {
    const box2 = $('[data-acct-watch]'); if (!box2 || !L) return;
    const sec = $('[data-acct-remind]'), ws = L.live(L.load()).filter(it => it.watch && it.cid);
    box2.hidden = !sec || sec.hidden || !ws.length;
    if (box2.hidden) return;
    $('[data-acct-watch-needs]').hidden = watchOk;
    if (!acts && !actsP) actsP = fetch('/planner/activities.json').then(r => (r.ok ? r.json() : null)).then(d => { acts = {}; ((d && d.activities) || []).forEach(a => { acts[a.id] = a; }); watchShow(); }).catch(() => { acts = {}; watchShow(); });
    const told = it => { const k = it.cid + '|' + (it.watch.race || '') + '|' + it.watch.on, t = watchTold.find(x => x.k === k); return t ? t.day : ''; };
    const day = s => new Date(s + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    $('[data-acct-watch-list]').innerHTML = ws.map(it => {
      const a = acts && acts[it.cid], r = a && it.watch.race ? (a.races || []).find(x => x.id === it.watch.race) : null;
      const name = r ? r.name : a ? a.title : it.cid.replace(/-/g, ' ');
      return '<li><a href="/list/' + encodeURIComponent(it.cid) + '/' + (r ? '?race=' + encodeURIComponent(r.id) : '') + '#plan">' + esc(name) + '</a>' + (r && a ? ' <span class="meta">(' + esc(a.title) + ')</span>' : '')
        + ' <span class="meta">' + (told(it) ? 'we emailed you on ' + esc(day(told(it))) : 'since ' + esc(day(it.watch.on))) + '</span> <button type="button" class="btn btn-small btn-ghost" data-acct-watch-stop="' + esc(it.cid) + '">Stop watching<span class="sr-only">: ' + esc(name) + '</span></button></li>';
    }).join('');
    if (focusAfter) { const b = $('[data-acct-watch-stop]'); if (b) b.focus(); }
  }
  const watchList = $('[data-acct-watch-list]');
  if (watchList) watchList.addEventListener('click', e => {
    const b = e.target.closest('[data-acct-watch-stop]'); if (!b) return;
    L.watch(b.dataset.acctWatchStop, null);
    const left = L.live(L.load()).some(it => it.watch);
    watchShow(true);
    const st = $('[data-acct-watch-state]'); if (st) st.textContent = 'Stopped. We will not email you about new dates for that.';
    if (!left) { const sec = $('[data-acct-remind-h]'); if (sec) { sec.tabIndex = -1; sec.focus(); } }
  });
  window.addEventListener('storage', ev => { if (L && ev.key === L.KEY) watchShow(); });
  const remindForm = $('[data-acct-remind-form]');
  if (remindForm) {
    remindForm.addEventListener('submit', async ev => {
      ev.preventDefault();
      const btn = remindForm.querySelector('button[type=submit]'), state = $('[data-acct-remind-state]');
      const want = { steps: $('[data-acct-remind-steps]').checked, weekly: $('[data-acct-remind-weekly]').checked };
      btn.disabled = true; state.textContent = 'Saving…';
      try {
        const r = await call('/remind/set', want);
        if (r.status === 200) {
          remindKeep = true;
          state.textContent = r.d.steps || r.d.weekly ? 'Saved: ' + [r.d.steps ? 'dates and first steps' : '', r.d.weekly ? 'your week ahead on Mondays' : ''].filter(Boolean).join(', and ') + '. The first email comes on a morning when something is due.' : 'Saved: no reminders. We will not email you about your plans.';
          const on = !!(r.d.steps || r.d.weekly);
          $('[data-acct-remind-trywrap]').hidden = $('[data-acct-remind-trynote]').hidden = !on;
          watchOk = !!r.d.steps; watchShow();   // saved now with today's wording, so watches are emailed while dates are on
        } else if (r.status === 401) { state.textContent = 'You have been signed out. Sign in again to change your reminders.'; }
        else if (r.status === 403 && r.d.error === 'plus') state.textContent = 'Reminders need Planner Plus on this account, so nothing has changed.';
        else if (r.status === 403) state.textContent = 'Reminders are not open on this account yet, so nothing has changed.';
        else if (r.status === 429) state.textContent = 'Too many changes in the last hour. Please try again later; nothing has changed.';
        else state.textContent = 'Something went wrong, so nothing has changed. Please try again.';
      } catch (e) { state.textContent = 'We could not reach your account just now, so nothing has changed. Please try again.'; }
      btn.disabled = false;
    });
    $('[data-acct-remind-try]').addEventListener('click', async ev => {
      const btn = ev.currentTarget, state = $('[data-acct-remind-state]');
      btn.disabled = true; state.textContent = 'Sending…';
      try {
        const r = await call('/remind/try', {});
        if (r.status === 200 && r.d.empty) state.textContent = 'Nothing in your plans is due today, so no email was sent. Add a plan whose first step is today, or one with an entry date coming up, to see one.';
        else if (r.status === 200 && r.d.dev_mail) state.textContent = 'Local test: the email was not sent. Subject: ' + r.d.dev_mail.subject;
        else if (r.status === 200) state.textContent = 'Sent to ' + $('[data-acct-remind-to]').textContent + '. If it does not arrive in a few minutes, look in your junk or spam folder.';
        else if (r.status === 409) state.textContent = 'Save some reminders first, then try again.';
        else if (r.status === 403) state.textContent = 'Reminders are not being sent to this account just now.';
        else if (r.status === 429) state.textContent = 'You can send yourself three of these an hour. Please try again later.';
        else state.textContent = 'The email could not be sent just now. Please try again later.';
      } catch (e) { state.textContent = 'We could not reach your account just now. Please try again.'; }
      btn.disabled = false; btn.focus();
    });
  }
  const feedMk = $('[data-acct-feed-make]');
  if (feedMk) {
    feedMk.addEventListener('click', async () => {
      const state = $('[data-acct-feed-state]'); feedMk.disabled = true;
      try {
        const r = await call('/feed/make', {});
        if (r.status === 200 && r.d.ok && /^https:\/\/[^/]+\/feed\/[A-Za-z0-9_-]{43}\.ics$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/feed\/[A-Za-z0-9_-]{43}\.ics$/.test(r.d.url)) {
          const pane = $('[data-acct-feed-new]');
          $('[data-acct-feed-url]').value = r.d.url;
          $('[data-acct-feed-webcal]').href = r.d.url.replace(/^https?:/, 'webcal:');
          $('[data-acct-feed-copied]').textContent = '';
          pane.hidden = false;
          await refreshPlus();
          // whatever the refresh said, an address now exists
          pane.hidden = false; feedMk.textContent = 'Make a new address'; feedMk.classList.add('btn-ghost');
          $('[data-acct-feed-stop]').hidden = false; $('[data-acct-feed-warn]').hidden = false;
          state.textContent = 'Here is your new calendar address. Add it to your calendar now: it is shown only this once.';
          pane.focus();
        } else if (r.status === 401) show('out');
        else if (r.status === 403) state.textContent = 'A calendar that keeps itself up to date comes with Planner Plus.';
        else if (r.status === 429) state.textContent = 'You have made several addresses in the last hour. Please wait a while and try again.';
        else state.textContent = 'We could not make the address just now. Please try again in a few minutes.';
      } catch (e) { state.textContent = 'We could not reach your account. Check your connection and try again.'; }
      feedMk.disabled = false;
    });
    $('[data-acct-feed-copy]').addEventListener('click', async () => {
      const inp = $('[data-acct-feed-url]'), msg = $('[data-acct-feed-copied]');
      try { await navigator.clipboard.writeText(inp.value); msg.textContent = 'Copied. Paste it into your calendar app.'; }
      catch (e) { inp.focus(); inp.select(); msg.textContent = 'Selected: copy it with your device\'s Copy command.'; }
    });
    $('[data-acct-feed-stop]').addEventListener('click', async ev => {
      const btn = ev.currentTarget, state = $('[data-acct-feed-state]'); btn.disabled = true;
      try {
        const r = await call('/feed/stop', {});
        if (r.status === 200) {
          feedClear(); feedKeep = true;
          await refreshPlus();
          state.textContent = 'Your calendar address has stopped working. You can remove the calendar from your calendar app; nothing more will be added to it.';
          (feedMk.hidden ? $('#acct-feed-h') : feedMk).focus();
        } else if (r.status === 401) show('out');
        else state.textContent = 'We could not stop it just now. Please try again in a few minutes.';
      } catch (e) { state.textContent = 'We could not reach your account. Check your connection and try again.'; }
      btn.disabled = false;
    });
  }
  async function refreshPlus() {
    try { const r = await call('/auth/me'); if (r.status === 200 && r.d.signed_in) return plusShow(r.d); } catch (e) { /* keep what is shown */ }
    return lastPlus;
  }
  // Back from Stripe: ?plus=welcome, ?plus=cancelled or ?plus=stopped (nothing else is ever in the address)
  const q = new URLSearchParams(location.search), back = q.get('plus'), giftBack = q.get('gift');
  if (back || giftBack) history.replaceState(null, '', location.pathname + location.hash);
  async function welcome() {
    const state = $('[data-acct-plus-state]');
    $('[data-acct-plus]').hidden = false;
    state.textContent = 'Thank you. Your payment went through; switching Planner Plus on…';
    for (let i = 0; i < 10; i++) {   // the webhook usually lands within seconds
      const p = await refreshPlus();
      if (p && p.member) { syncNow(); state.textContent = 'Thank you. Planner Plus is on.' + (PLAN[p.plan] ? ' You are on the ' + PLAN[p.plan] + ' plan' + (p.until ? ', renewing on ' + day(p.until) : '') + '.' : ''); return; }
      await new Promise(r => setTimeout(r, 2000));
    }
    state.textContent = 'Thank you. Stripe has your payment, but your membership has not reached your account yet. Refresh this page in a minute or two.';
  }
  async function toStripe(path, body, btn, where) {
    const state = $(where || '[data-acct-plus-state]'); btn.disabled = true;
    try {
      const r = await call(path, body);
      if (r.status === 200 && r.d.url) { location.assign(r.d.url); return; }
      if (r.status === 409) { await refreshPlus(); state.textContent = 'You already have Planner Plus.'; }
      else if (r.status === 401) { show('out'); return; }
      else if (r.status === 429) state.textContent = 'Too many tries in the last hour. Please wait a little and try again.';
      else state.textContent = 'We could not open the payment page just now. Nothing has been charged. Please try again in a few minutes.';
    } catch (e) { state.textContent = 'We could not reach the payment service. Check your connection and try again. Nothing has been charged.'; }
    btn.disabled = false;
  }
  box.querySelectorAll('[data-acct-buy]').forEach(b => b.addEventListener('click', () => toStripe('/plus/checkout', { plan: b.dataset.acctBuy }, b)));
  $('[data-acct-portal]').addEventListener('click', ev => toStripe('/plus/portal', {}, ev.currentTarget));

  // §6x row 7b (Robin, 17 Dec 2026): the "Renew automatically" switch. Off: the member's own plan is set to end at the
  // end of the time paid for (Plus carries on until then, nothing more is charged); on: it renews again. The Worker asks
  // Stripe and answers with what Stripe now says, which is what this shows.
  const renewBtn = $('[data-acct-renew-btn]');
  function renewHelp(p) {
    const len = p.plan === 'month' ? 'month' : 'year', on = !p.ending, d = p.until ? day(p.until) : '';
    if (p.gift_until && p.status === 'trialing') return on
      ? 'On: your ' + PLAN[p.plan] + ' plan starts when your gift ends' + (d ? ', on ' + d + ', and the first payment is taken then' : '') + '. Turn it off and nothing is charged: Planner Plus ends with the gift.'
      : 'Off: nothing will be charged, and Planner Plus ends with your gift' + (d ? ' on ' + d : '') + '. Turn it on to carry on after the gift.';
    return on
      ? 'On: it renews' + (d ? ' on ' + d : '') + ' and the next payment is taken then. Turn it off at any time: Planner Plus carries on to the end of the ' + len + ' you have paid for, then stops, and you are not charged again.'
      : 'Off: Planner Plus carries on until ' + (d || 'the end of the time you have paid for') + ', then stops, and you are not charged again. You can turn renewing back on until then.';
  }
  function renewShow(p) {
    const box = $('[data-acct-renew]');
    box.hidden = !p; if (!p) return;
    renewBtn.setAttribute('aria-checked', p.ending ? 'false' : 'true');
    $('[data-acct-renew-word]').textContent = p.ending ? 'Off' : 'On';
    $('[data-acct-renew-help]').textContent = renewHelp(p);
  }
  renewBtn.addEventListener('click', async () => {
    const want = renewBtn.getAttribute('aria-checked') !== 'true', state = $('[data-acct-renew-state]');
    renewBtn.disabled = true; state.textContent = want ? 'Turning renewing on…' : 'Turning renewing off…';
    try {
      const r = await call('/plus/renew', { on: want });
      if (r.status === 401) { show('out'); return; }
      const p = await refreshPlus();   // redraws the switch and the words above from what Stripe now says
      if (r.status === 200) state.textContent = r.d.renew ? 'Done: renewing is on.' : 'Done: renewing is off. Nothing more will be charged.';
      else if (r.status === 409 && r.d.error === 'gift') state.textContent = 'Your gifts already cover more than two years ahead, so the plan cannot renew yet: you would be paying for time a gift already gives. Nothing has changed.';
      else if (r.status === 409 && r.d.error === 'past_due') state.textContent = 'Your last payment did not go through, so renewing cannot be changed here until it does. Use the button below to change your card or cancel. Nothing has changed.';
      else if (r.status === 502 && r.d.changed) state.textContent = 'Stripe has the change, but we could not read it back just now. Refresh this page in a minute to see where it stands.';
      else if (r.status === 409 && r.d.error === 'fixed') state.textContent = 'Your membership has a set end date, so it cannot be switched here. Please contact us and we will sort it out. Nothing has changed.';
      else if (r.status === 409) state.textContent = 'Your membership has already ended, so there is nothing to renew. You can join again above.';
      else if (r.status === 429) state.textContent = 'Too many tries in the last hour. Please wait a little and try again. Nothing has changed.';
      else state.textContent = 'We could not reach the payment service just now, so nothing has changed. Please try again in a few minutes.';
    } catch (e) { state.textContent = 'We could not reach your account. Check your connection and try again. Nothing has changed.'; }
    renewBtn.disabled = false;
    if (!$('[data-acct-renew]').hidden) renewBtn.focus();
  });

  // Gifts (day 16): buy on Stripe's page; the code then shows here with a card to print. Use a code: twelve months of Plus.
  let giftsOpen = false, giftsLoaded = false, gyAsked = false;
  function giftsShow(me) {
    $('[data-acct-redeem]').hidden = !me.payments;
    giftsOpen = !!me.gifts; $('[data-acct-gifts]').hidden = !giftsOpen;
    if (giftsOpen && !giftsLoaded) { giftsLoaded = true; loadGifts(); }
    if (me.payments && !gyAsked) { gyAsked = true; gyReceived(); }
    if ('redeemFirst' in box.dataset && me.payments && !redeemMoved) {   // /redeem/: the code box comes first
      redeemMoved = true;
      const r = $('[data-acct-redeem]'), first = $('[data-acct-keep]'); first.parentNode.insertBefore(r, first);
      if (!lastPlus || !lastPlus.member) $('#acct-code').focus();
    }
  }
  let redeemMoved = false;

  /* ---------- Give a plan (RUNBOOK §6x row 20, 23 Dec 2026) ----------
     The buyer of an unused gift can add a ready-made year: their choices for Build my year (topics, what each month
     should be like, how busy, one big goal), kept with the gift by the Worker (/gift/plan) and printed on the card.
     Whoever uses the code is offered it here (from /gift/redeem, and from /gift/received on any device): opening it saves
     the choices as their Build my year answers through DDRList.year() (DDRPlan.giftYear makes the months their own,
     from today) and opens My year at #gift, where Build my year suggests the year. Nothing else is sent or kept. */
  const GY = (() => { try { return JSON.parse(document.querySelector('[data-gy-words]').textContent); } catch (e) { return null; } })();
  const lowc = t => t.charAt(0).toLowerCase() + t.slice(1);
  const andW = xs => (xs.length < 3 ? xs.join(' and ') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
  function gySummary(plan) {
    const p = [], tops = (plan.interests || []).map(k => GY.topics[k]).filter(Boolean);
    if (tops.length) p.push(andW(tops));
    if (plan.each && plan.each !== 'any' && GY.each[plan.each]) p.push(GY.w.sum_each.replace('{each}', lowc(GY.each[plan.each].split(':')[0])));
    if (GY.pace[plan.pace]) p.push(lowc(GY.pace[plan.pace].split(':')[0]));
    if (plan.goal && GY.goal[plan.goal]) p.push('one big goal: ' + lowc(GY.goal[plan.goal]));
    return p.join('; ');
  }
  function gyRead(el, n) {
    const r = k => { const x = el.querySelector('input[name="gy-' + k + '-' + n + '"]:checked'); return x ? x.value : ''; };
    return { interests: [...el.querySelectorAll('input[name="gy-int-' + n + '"]:checked')].map(x => x.value), each: r('each') || 'any', pace: r('pace') || 'most', goal: r('goal') };
  }
  function gyForm(g, n) {
    const tpl = document.querySelector('[data-gy-tpl]'); if (!GY || !tpl || !g.ref) return null;
    const el = tpl.content.firstElementChild.cloneNode(true);
    el.querySelectorAll('input').forEach(x => { x.name = x.name.replace(/-N$/, '-' + n); });
    const help = el.querySelector('#gy-help-N'); help.id = 'gy-help-' + n; el.querySelector('summary').setAttribute('aria-describedby', help.id);
    const state = el.querySelector('[data-gy-state]'), off = el.querySelector('[data-gy-off]'), save = el.querySelector('[data-gy-save]');
    const line = document.createElement('p'); line.className = 'meta acct-gy-sum';
    const paint = () => { line.textContent = g.plan ? GY.w.came_with + ' ' + gySummary(g.plan) + '.' : ''; line.hidden = !g.plan; off.hidden = !g.plan; };
    if (g.plan) {
      el.querySelectorAll('input[name="gy-int-' + n + '"]').forEach(x => { x.checked = g.plan.interests.includes(x.value); });
      ['each', 'pace', 'goal'].forEach(k => { const x = el.querySelector('input[name="gy-' + k + '-' + n + '"][value="' + (g.plan[k] || '') + '"]'); if (x) x.checked = true; });
    }
    const send = async (plan, btn) => {
      btn.disabled = true; state.textContent = '';
      try {
        const r = await call('/gift/plan', { ref: g.ref, plan });
        if (r.status === 200 && r.d.ok) { g.plan = r.d.plan || null; paint(); state.textContent = g.plan ? GY.w.saved : GY.w.taken_off; btn.disabled = false; return true; }
        else if (r.status === 401) { show('out'); return false; }
        else if (r.status === 409) { state.textContent = GY.w.used_cannot; save.disabled = true; off.disabled = true; return false; }
        else state.textContent = r.status === 429 ? 'Too many changes in the last hour. Please wait a little and try again.' : 'We could not save that just now. Please try again in a few minutes.';
      } catch (e) { state.textContent = 'We could not reach your account. Check your connection and try again.'; }
      btn.disabled = false; return false;
    };
    save.addEventListener('click', () => send(gyRead(el, n), save));
    off.addEventListener('click', () => send(null, off).then(ok => { if (!ok) return; el.querySelectorAll('input[type=checkbox]').forEach(x => { x.checked = false; }); ['each', 'pace', 'goal'].forEach(k => { const x = el.querySelector('input[name="gy-' + k + '-' + n + '"]' + (k === 'goal' ? '[value=""]' : k === 'pace' ? '[value="most"]' : '[value="any"]')); if (x) x.checked = true; }); save.focus(); }));
    paint();
    const wrap = document.createElement('div'); wrap.append(line, el); return wrap;
  }
  // whoever used a code: the ready-made year it came with, offered on this page for 60 days after the code was used (the
  // Worker keeps it that long, Gifts.PLAN_DAYS). Once opened in this browser it is not offered here again (a light
  // convenience: GY_SEEN in localStorage, the day it was used), so a second press cannot overwrite answers changed since.
  const GY_SEEN = 'ddr-gift-year-opened';
  const gySeen = used => { try { return !!used && localStorage.getItem(GY_SEEN) === String(used); } catch (e) { return false; } };
  function gyGot(plan, used) {
    const b = $('[data-acct-gy-got]'); if (!b || !GY || !plan || !window.DDRPlan || !L) return;
    $('[data-acct-gy-got-sum]').textContent = gySummary(plan) + '.';
    $('[data-acct-gy-got-replace]').hidden = !(L.load().year);
    b.dataset.plan = JSON.stringify(plan); b.dataset.used = used ? String(used) : ''; b.hidden = false;
  }
  async function gyReceived() {
    try {
      const r = await call('/gift/received', {});
      const p = r.status === 200 && Array.isArray(r.d.plans) ? r.d.plans.find(x => x.plan && x.used) : null;
      if (p && !gySeen(p.used)) gyGot(p.plan, p.used);
    } catch (e) { /* offered again next time */ }
  }
  { const ob = $('[data-acct-gy-open]'); if (ob) ob.addEventListener('click', () => {
    let plan = null; try { plan = JSON.parse($('[data-acct-gy-got]').dataset.plan || 'null'); } catch (e) { /* none */ }
    if (!plan) return;
    const d = new Date(), today = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    let tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* none */ }
    const country = tz === 'Europe/London' ? 'GB' : /^America\/(New_York|Chicago|Denver|Phoenix|Los_Angeles|Anchorage|Detroit|Boise|Indiana|Kentucky|North_Dakota)|^Pacific\/Honolulu/.test(tz) ? 'US' : '';
    const mine = L.load().year || {};
    L.year(window.DDRPlan.giftYear(plan, { today, country, keep: { country: mine.country, area: mine.area } }));
    try { localStorage.setItem(GY_SEEN, $('[data-acct-gy-got]').dataset.used || String(Math.floor(Date.now() / 1000))); } catch (e) { /* offered again next time */ }
    location.assign('/my-year/#gift');
  }); }

  function giftLine(g) {
    const li = document.createElement('li');
    const head = document.createElement('p'); head.className = 'meta';
    const st = g.status === 'paid' ? 'not used yet' : g.status === 'redeemed' ? 'used' + (g.used ? ' on ' + day(g.used) : '') : g.status === 'disputed' ? 'cancelled: the payment was disputed' : 'refunded';
    head.textContent = 'Bought ' + day(g.bought) + ' · ' + st;
    li.appendChild(head);
    if (g.status === 'paid' && g.code) {
      // 21 Nov 2026 (Robin): the names sit beside the code they go on, not in a separate box above the list
      giftLine.n = (giftLine.n || 0) + 1; const n = giftLine.n;
      const row = document.createElement('div'); row.className = 'acct-gift-row';
      const left = document.createElement('div'); left.className = 'acct-gift-code';
      const code = document.createElement('p'); code.className = 'acct-giftcode'; code.textContent = g.code; left.appendChild(code);
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-small'; b.textContent = 'Print the card';
      const names = document.createElement('div'); names.className = 'acct-gift-names';
      const help = document.createElement('p'); help.className = 'meta'; help.id = 'gift-names-help-' + n;
      help.textContent = 'Fill these in before you print, and they appear on the card. Both are optional. They stay in this browser and are never sent to us.';
      const field = (key, label) => {
        const l = document.createElement('label'); l.htmlFor = 'gift-' + key + '-' + n; l.textContent = label;
        const i = document.createElement('input'); i.id = l.htmlFor; i.maxLength = 60; i.autocomplete = 'off'; i.className = 'acct-plain';
        i.setAttribute('aria-describedby', help.id); i.dataset['gift' + key[0].toUpperCase() + key.slice(1)] = '';
        names.append(l, i); return i;
      };
      names.appendChild(help);
      const to = field('to', 'To (who it is for)'), from = field('from', 'From');
      b.addEventListener('click', () => printCard(g.code, to.value, from.value, g.plan));
      const go = document.createElement('p'); go.className = 'acct-gift-print'; go.appendChild(b);
      row.append(left, names); li.append(row, go);   // code, then names (beside it on a wider screen), then print
      const gy = gyForm(g, n); if (gy) li.appendChild(gy);   // §6x row 20: a ready-made year with the gift
    } else if (g.status === 'paid') {
      const x = document.createElement('p'); x.textContent = 'The code cannot be shown just now. Please contact us and we will help.'; li.appendChild(x);
    }
    if (g.plan && GY && !(g.status === 'paid' && g.code)) { const x = document.createElement('p'); x.className = 'meta'; x.textContent = GY.w.came_with + ' ' + gySummary(g.plan) + '.'; li.insertBefore(x, head.nextSibling); }
    return li;
  }
  async function loadGifts(waitFor) {   // waitFor: keep asking until there is a gift bought since then
    const list = $('[data-acct-gift-list]'), wrap = $('[data-acct-gift-mine]');
    for (let i = 0; i < (waitFor ? 10 : 1); i++) {
      try {
        const r = await call('/gift/mine', {});
        if (r.status === 200 && Array.isArray(r.d.gifts)) {
          if (waitFor && !r.d.gifts.some(g => g.bought >= waitFor)) { await new Promise(res => setTimeout(res, 2000)); continue; }
          list.textContent = ''; r.d.gifts.forEach(g => list.appendChild(giftLine(g)));
          wrap.hidden = !r.d.gifts.length;
          return r.d.gifts;
        }
      } catch (e) { /* try again below */ }
      if (waitFor) await new Promise(res => setTimeout(res, 2000));
    }
    return null;
  }
  function printCard(code, toName, fromName, plan) {
    const card = $('[data-gift-card]');
    card.querySelector('[data-gc-code]').textContent = code;
    const pl = card.querySelector('[data-gc-plan]'), sum = plan && GY ? gySummary(plan) : '';
    pl.textContent = sum ? GY.w.card.replace('{summary}', sum) : ''; pl.hidden = !sum;
    const to = (toName || '').trim(), from = (fromName || '').trim();
    const t = card.querySelector('[data-gc-to]'), f = card.querySelector('[data-gc-from]');
    t.textContent = to ? 'For ' + to : ''; t.hidden = !to;
    f.textContent = from ? 'With love from ' + from : ''; f.hidden = !from;
    // printed on its own: a copy sits directly in <body> while the page prints, and goes afterwards
    document.querySelectorAll('.gift-card-print').forEach(x => x.remove());
    const copy = card.cloneNode(true); copy.classList.add('gift-card-print'); document.body.appendChild(copy);
    document.documentElement.classList.add('gc-print');
    // no page margin while the card prints, so browsers leave off their date, title and address lines (20 Nov 2026, Robin)
    const pg = document.createElement('style'); pg.textContent = '@page{margin:0}'; document.head.appendChild(pg);
    const done = () => { document.documentElement.classList.remove('gc-print'); copy.remove(); pg.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  }
  $('[data-acct-gift-buy]').addEventListener('click', ev => toStripe('/gift/checkout', {}, ev.currentTarget, '[data-acct-gift-state]'));
  async function giftThanks() {
    const state = $('[data-acct-gift-state]');
    state.textContent = 'Thank you. Your payment went through; your gift code is on its way here…';
    const gifts = await loadGifts(Math.floor(Date.now() / 1000) - 1800);   // one bought in the last half hour
    if (gifts) { state.textContent = 'Thank you. Your gift is ready below: print the card, or copy the code to send.'; const c = $('.acct-giftcode'); if (c) c.scrollIntoView({ block: 'center' }); }
    else state.textContent = 'Thank you. Stripe has your payment, but the gift code has not reached your account yet. Refresh this page in a minute or two.';
  }
  const REDEEM_SAY = {
    400: 'That does not look like a gift code. It has 16 letters and numbers, like ABCD-EFGH-JKMN-PQRS.',
    404: 'We could not find that code. Check each character: codes never use 0, O, 1, I or L.',
    410: 'This code is no longer valid. Please ask the person who gave it to you.',
    429: 'Too many tries in the last hour. Please wait a little and try again.',
    503: 'Gift codes cannot be used just now. Please try again later. Your code has not been used.',
  };
  const codeIn = $('#acct-code'), codeErr = $('[data-acct-code-err]'), codeOk = $('[data-acct-code-ok]');
  // 20 Nov 2026 (Robin's try-out): a member who pays and renews is walked through stopping the renewal on Stripe's page,
  // which opens straight on "cancel" (at the end of the paid time, never at once), and comes back with the code filled in.
  // The code waits in this tab's sessionStorage only while Stripe's page is open, and goes once it is back in the box.
  const STOP_KEY = 'ddr-gift-code-waiting', stopBox = $('[data-acct-stop]');
  function stopAsk(code, until) {
    codeSay('');
    if (until) $('[data-acct-stop-until]').textContent = day(until);
    stopBox.dataset.code = code; stopBox.hidden = false;
    $('[data-acct-stop-go]').focus(); stopBox.scrollIntoView({ block: 'nearest' });
  }
  $('[data-acct-stop-go]').addEventListener('click', async ev => {
    const btn = ev.currentTarget, state = $('[data-acct-stop-state]'); btn.disabled = true; state.textContent = '';
    try { sessionStorage.setItem(STOP_KEY, codeIn.value.trim() || stopBox.dataset.code || ''); } catch (e) { /* it is typed again by hand */ }
    try {
      const r = await call('/plus/portal', { flow: 'stop' });
      if (r.status === 200 && r.d.url) { location.assign(r.d.url); return; }
      if (r.status === 409) { stopBox.hidden = true; await refreshPlus(); codeSay('Your renewal is already stopped. Press Use my code again.'); }
      else if (r.status === 401) { show('out'); return; }
      else state.textContent = r.status === 429 ? 'Too many tries in the last hour. Please wait a little and try again.' : 'We could not open Stripe\'s page just now. Nothing has changed: you still have Planner Plus. Please try again in a few minutes.';
    } catch (e) { state.textContent = 'We could not reach your account. Check your connection and try again.'; }
    try { sessionStorage.removeItem(STOP_KEY); } catch (e) { /* nothing kept */ }
    btn.disabled = false;
  });
  async function stoppedBack() {   // back from Stripe after stopping the renewal
    let code = ''; try { code = sessionStorage.getItem(STOP_KEY) || ''; sessionStorage.removeItem(STOP_KEY); } catch (e) { /* none kept */ }
    if (code) codeIn.value = code;
    let p = null;
    for (let i = 0; i < 8; i++) { p = await refreshPlus(); if (p && p.ending) break; await new Promise(r => setTimeout(r, 2000)); }
    codeOk.textContent = (p && p.ending ? 'Your renewal is stopped. Planner Plus carries on until ' + (p.until ? day(p.until) : 'the end of the time you have paid for') + '. '
      : 'Stripe has your change; it can take a minute to reach your account. ') + (code ? 'Your code is filled in: press Use my code.' : 'Now type the code from the card and press Use my code.');
    codeOk.hidden = false; codeIn.focus(); codeIn.scrollIntoView({ block: 'center' });
  }
  function codeSay(msg) { codeErr.textContent = msg; codeErr.hidden = !msg; codeIn.setAttribute('aria-invalid', msg ? 'true' : 'false'); if (msg) codeIn.focus(); }
  $('[data-acct-redeem-form]').addEventListener('submit', async ev => {
    ev.preventDefault();
    const code = codeIn.value.trim();
    if (!code) return codeSay('Type the code from the card.');
    codeSay(''); codeOk.hidden = true;
    const btn = ev.currentTarget.querySelector('button'); btn.disabled = true;
    try {
      const r = await call('/gift/redeem', { code });
      if (r.status === 200 && r.d.ok) {
        codeIn.value = '';
        const later = r.d.from && r.d.from * 1000 > Date.now() + 60000;
        codeOk.textContent = later ? 'Done. Your gift starts on ' + day(r.d.from) + ', when the Planner Plus you already have ends, and runs until ' + day(r.d.until) + '.'
          : 'Done. You have Planner Plus until ' + day(r.d.until) + '. It does not renew, so you will not be charged.';
        codeOk.hidden = false; codeOk.scrollIntoView({ block: 'nearest' });   // day 20: it could land below the fold on a phone
        if (r.d.plan) gyGot(r.d.plan, null);   // §6x row 20: it came with a ready-made year
        await refreshPlus(); syncNow();
      } else if (r.status === 401) show('out');
      else if (r.status === 409 && r.d.error === 'renewing') stopAsk(code, r.d.until);
      else if (r.status === 409) codeSay('This code has already been used.');
      else codeSay(REDEEM_SAY[r.status] || 'We could not check the code just now. Please try again in a few minutes. It has not been used.');
    } catch (e) { codeSay('We could not reach your account. Check your connection and try again. Your code has not been used.'); }
    btn.disabled = false;
  });

  // The token is spent only when the member presses the button, so email security scanners that open
  // links in a hidden browser cannot use it up first.
  let token = window.__ddrSignIn || '';
  try { delete window.__ddrSignIn; } catch (e) { window.__ddrSignIn = undefined; }
  async function finish() {
    const tok = token; token = '';
    const btn = $('[data-acct-finish]'); btn.disabled = true;
    try {
      const r = await call('/auth/verify', { token: tok });
      if (r.status === 200 && r.d.ok) return signedIn(r.d.email, true, r.d.account);
      if (r.status === 400) { show('bad', 'out'); return focusOn('bad'); }
    } catch (e) { /* fall through */ }
    btn.disabled = false; token = tok; fail();
  }
  async function begin() {
    const m = /^#t=([A-Za-z0-9_-]{43})$/.exec(location.hash);
    if (m) { token = m[1]; history.replaceState(null, '', location.pathname + location.search); }
    if (token) { $('[data-acct-finish]').disabled = false; show('link'); return focusOn('link'); }   // a second link opened in this tab
    try {
      const r = await call('/auth/me');
      if (r.status !== 200) return fail();
      if (r.d.signed_in) {
        signedIn(r.d.email, false, r.d.account, r.d);
        if (back === 'welcome') welcome();
        if (back === 'stopped') stoppedBack();
        else {   // came back some other way (Stripe's back link): put the code back in the box and keep nothing in the tab
          let code = ''; try { code = sessionStorage.getItem(STOP_KEY) || ''; sessionStorage.removeItem(STOP_KEY); } catch (e) { /* none */ }
          if (code && !codeIn.value) codeIn.value = code;
        }
        if (giftBack === 'thanks') giftThanks();
        else if (giftBack === 'cancelled') $('[data-acct-gift-state]').textContent = 'You left the payment page. Nothing has been charged.';
        else if (back === 'cancelled') { $('[data-acct-plus]').hidden = false; $('[data-acct-plus-state]').textContent = 'You left the payment page. Nothing has been charged.'; }
      } else { signedOut(); show('out'); }
    } catch (e) { fail(); }
  }

  const form = $('[data-acct-form]'), err = $('[data-acct-err]'), input = $('#acct-email');
  function say(msg) { err.textContent = msg; err.hidden = !msg; input.setAttribute('aria-invalid', msg ? 'true' : 'false'); if (msg) input.focus(); }
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const email = input.value.trim();
    if (!email || !input.checkValidity() || !/@.+\./.test(email)) return say('Type your full email address, for example name@example.com.');
    say('');
    const btn = form.querySelector('button'); btn.disabled = true;
    try {
      const r = await call('/auth/start', { email });
      if (r.status === 200 && r.d.ok) {
        $('[data-acct-to]').textContent = email;
        const dev = $('[data-acct-dev]');
        dev.hidden = !r.d.dev_link;
        if (r.d.dev_link) $('[data-acct-devlink]').href = r.d.dev_link;
        show('sent'); focusOn('sent');
      } else if (r.status === 400) say('That does not look like an email address. Check it and try again.');
      else if (r.status === 429) say('Too many tries from this connection. Wait an hour and try again.');
      else say('We could not send the email just now. Please try again in a few minutes.');
    } catch (e) { say('We could not reach the sign-in service. Check your connection and try again.'); }
    btn.disabled = false;
  });
  $('[data-acct-finish]').addEventListener('click', finish);
  $('[data-acct-again]').addEventListener('click', () => { show('out'); input.focus(); });
  async function signOut(clear) {
    try { localStorage.removeItem('ddr_group_inv'); } catch (e) { /* nothing kept */ }   // §6x row 11 review: never leave an invitation for the next person
    try { await call('/auth/signout', {}); signedOut(); if (clear && L) L.forget(); show('out'); input.focus(); } catch (e) { fail(); }
  }
  $('[data-acct-signout]').addEventListener('click', () => signOut(false));
  $('[data-acct-signout-clear]').addEventListener('click', () => signOut(true));
  $('[data-acct-replace]').addEventListener('click', () => syncNow('replace'));
  $('[data-acct-merge]').addEventListener('click', () => syncNow('merge'));
  $('[data-acct-first-add]').addEventListener('click', () => syncNow('merge'));
  $('[data-acct-first-no]').addEventListener('click', () => signOut(false));
  $('[data-acct-delete]').addEventListener('click', async () => {
    try {
      const r = await call('/auth/delete', { confirm: true });
      if (r.status === 200 || r.status === 401) { signedOut(); show('out'); input.focus(); }
      else if (r.status === 502) { $('[data-acct-plus-state]').textContent = 'We could not reach Stripe to end your Planner Plus, so nothing has been deleted yet. Please try again in a few minutes.'; $('[data-acct-plus]').hidden = false; }
      else fail();
    } catch (e) { fail(); }
  });
  window.addEventListener('hashchange', begin);
  begin();
})();

// Plan together (/groups/, RUNBOOK §6x row 11): the groups an account is in, starting one, invitation links, joining,
// leaving, removing, renaming, deleting. Talks only to the accounts Worker (worker/src/groups.js), which decides
// everything; this page only shows its answers. Every name a person typed is shown with textContent, never as HTML.
// An invitation link's token arrives after "#" (the head script takes it out of the address at once). It is kept in
// this browser (localStorage) only until it is used or turned down, so it survives the trip to sign in.
// Row 12 (21 Dec 2026): shared plans. A member shares one of their own saved plans (read ONLY through DDRList; what is
// sent is DDRList.sharedPlan(item): the activity and its day, never notes, place or their own ticks); everyone sees its
// steps, rebuilt by DDRPlan.shared() from /planner/activities.json exactly as the sharer sees them, says "I'm in", and
// ticks steps for the group. "Add to my year too" makes an ordinary plan of one's own through DDRList.plan(). The page
// asks the Worker again when it comes back into view or on "Check for changes" (no polling while someone is reading).
(function () {
  const box = document.querySelector('[data-grp]');
  if (!box || !box.dataset.api) return;
  const API = box.dataset.api.replace(/\/$/, '');
  const $ = s => box.querySelector(s);
  const KEY = 'ddr_group_inv', KEEP_MS = 864e5;   // review: a day is enough to sign in and come back; never longer on a shared computer
  const say = t => { $('[data-grp-say]').textContent = t || ''; };
  let invite = window.__ddrInvite || null;
  try {
    if (invite) localStorage.setItem(KEY, JSON.stringify({ t: invite, at: Date.now() }));
    else {
      const s = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (s && typeof s.t === 'string' && /^[A-Za-z0-9_-]{43}$/.test(s.t) && Date.now() - s.at < KEEP_MS) invite = s.t;
      else localStorage.removeItem(KEY);
    }
  } catch (e) { /* private browsing: the invitation works in this visit only */ }
  const dropInvite = () => { invite = null; try { localStorage.removeItem(KEY); } catch (e) { /* nothing kept */ } };

  async function call(path, body) {
    const init = { credentials: 'include', headers: {} };
    if (body !== undefined) { init.method = 'POST'; init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
    const r = await fetch(API + path, init);
    let d = {}; try { d = await r.json(); } catch (e) { /* empty */ }
    return { status: r.status, d };
  }
  const parts = ['out', 'bad', 'join', 'in'];
  function show(...which) {
    $('[data-grp-loading]').hidden = true; $('[data-grp-fail]').hidden = true;
    for (const p of parts) $(`[data-grp-${p}]`).hidden = !which.includes(p);
  }
  function fail() { $('[data-grp-loading]').hidden = true; $('[data-grp-fail]').hidden = false; }
  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const k in attrs || {}) { if (k === 'text') e.textContent = attrs[k]; else if (k === 'class') e.className = attrs[k]; else e.setAttribute(k, attrs[k]); }
    kids.forEach(c => c && e.append(c));
    return e;
  };
  const day = s => new Date(s * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const ERR = {
    name: 'Give the group a name (up to 60 characters).', display: 'Give the name you go by in the group (up to 40 characters).',
    'too many': 'You are in as many groups as an account can be (or have started five). Leave or delete one first.',
    full: 'The group is full: 12 people, counting invitation links not used yet. Cancel unused links to make room.',
    'slow down': 'That is a lot of changes in an hour. Please try again later.', plus: 'Starting groups and inviting people come with Planner Plus.',
    'not open': 'Starting groups is being tried out and is not open yet.', owner: 'Only the person who started the group can do that.',
    link: 'That invitation has been used already, been cancelled, or run out.', 'signed out': 'You have been signed out. Sign in again.',
  };
  Object.assign(ERR, {
    plan: 'That plan cannot be shared (it needs a day or month, made in My year).', shared: 'Someone in the group has shared that activity already: say you are in on theirs.',
    gone: 'That plan is no longer shared. The list has been brought up to date.',
    text: 'Write something first (up to 800 characters).', message: 'That message is no longer there.',
    'full plans': 'The group has as many shared plans as it can hold (30). Stop sharing one first.', 'full ticks': 'That plan cannot take any more ticks.',
  });
  const errText = r => ERR[r.d && r.d.error] || (r.status === 404 ? 'That group is no longer there.' : 'Something went wrong. Please try again.');

  let state = null;   // the last /group/mine answer
  async function load(focusId) {
    let r;
    try { r = await call('/group/mine', {}); } catch (e) { fail(); return; }
    if (r.status === 401) { show('out'); $('[data-grp-out-plain]').hidden = false; return; }
    if (r.status !== 200) { fail(); return; }
    state = r.d; draw(focusId);
  }

  function draw(focusId) {
    show('in');
    const list = $('[data-grp-list]'); list.textContent = '';
    $('[data-grp-none]').hidden = state.groups.length > 0;
    $('[data-grp-make]').hidden = !state.open;
    $('[data-grp-closed]').hidden = !!state.open;
    state.groups.forEach(g => list.append(groupBox(g)));
    if (focusId) { const h = list.querySelector(`[data-gid="${focusId}"] h3`); if (h) h.focus(); }
  }

  function groupBox(g) {
    const hid = 'grp-h-' + g.id;
    const sec = el('section', { class: 'acct-plus grp', 'data-gid': g.id, 'aria-labelledby': hid });
    sec.append(el('h3', { class: 'h4', id: hid, tabindex: '-1', text: g.name }));
    sec.append(el('p', { class: 'meta', text: (g.owner ? 'You started this group. ' : '') + g.members.length + (g.members.length === 1 ? ' person' : ' people') + ' in it.' }));
    const ul = el('ul', { class: 'grp-people' });
    g.members.forEach(m => {
      const li = el('li', {}, el('span', { class: 'grp-who', text: m.name }));
      const tags = [m.owner ? 'started the group' : '', m.you ? 'you' : ''].filter(Boolean);
      if (tags.length) li.append(el('span', { class: 'meta', text: ' (' + tags.join(', ') + ')' }));
      if (g.owner && !m.owner) {
        const b = el('button', { type: 'button', class: 'btn btn-ghost btn-small', text: 'Remove' });
        b.setAttribute('aria-label', 'Remove ' + m.name + ' from ' + g.name);
        b.addEventListener('click', () => act(g, '/group/remove', { member: m.mid }, 'Remove ' + m.name + ' from the group? They will no longer see it.', m.name + ' is no longer in the group.'));
        li.append(' ', b);
      }
      ul.append(li);
    });
    sec.append(ul);
    sec.append(plansBox(g));
    sec.append(talkBox(g));
    if (g.owner) sec.append(inviteBox(g));
    sec.append(changeBox(g));
    return sec;
  }

  function inviteBox(g) {
    const wrap = el('div', { class: 'grp-inv' });
    wrap.append(el('h4', { class: 'h5', text: 'Invite someone' }));
    wrap.append(el('p', { text: 'Make a link and send it yourself, by email or message, to one person. It works once, for 14 days. They need only a free account to join. We never email anyone for you.' }));
    const out = el('div', { class: 'grp-link', hidden: '' });
    const lid = 'grp-l-' + g.id;
    const input = el('input', { id: lid, readonly: '', class: 'grp-in', spellcheck: 'false' });
    const copy = el('button', { type: 'button', class: 'btn btn-small', text: 'Copy the link' });
    const copied = el('p', { class: 'meta', role: 'status' });
    out.append(el('label', { for: lid, text: 'Invitation link (shown only now)' }), el('div', { class: 'acct-row' }, input, copy), copied);
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(input.value); copied.textContent = 'Copied. Paste it into an email or message to the person you are inviting.'; }
      catch (e) { input.select(); copied.textContent = 'Select the link and copy it.'; }
    });
    const make = el('button', { type: 'button', class: 'btn', text: 'Make an invitation link' });
    const room = el('p', { class: 'meta' });
    room.textContent = g.room ? g.room + (g.room === 1 ? ' more person' : ' more people') + ' can be invited.' : 'The group is full (12 people, counting links not used yet).';
    make.disabled = !g.room || !state.open;
    if (!state.open) room.textContent += ' Making new links comes with Planner Plus.';
    make.addEventListener('click', async () => {
      make.disabled = true;
      let r; try { r = await call('/group/invite', { group: g.id }); } catch (e) { r = { status: 0, d: {} }; }
      if (r.status === 200) {
        // the list is redrawn first, then this group's new link is shown in it (the link is never stored by the page)
        await load();
        const box2 = $(`[data-gid="${g.id}"]`); if (!box2) return;
        const o = box2.querySelector('.grp-link'), i = o.querySelector('input');
        i.value = r.d.link; o.hidden = false;
        o.querySelector('.meta').textContent = 'This link works once, until ' + day(r.d.expires) + '.';
        i.focus(); i.select();
      } else { say(errText(r)); make.disabled = false; }
    });
    wrap.append(el('p', {}, make), room, out);
    if (g.invites) {
      const p = el('p', { class: 'meta', text: g.invites + (g.invites === 1 ? ' link has' : ' links have') + ' not been used yet' + (g.invites_until ? ' (the first runs out on ' + day(g.invites_until) + ').' : '.') + ' ' });
      const b = el('button', { type: 'button', class: 'btn btn-ghost btn-small', text: 'Cancel unused links' });
      b.addEventListener('click', () => act(g, '/group/uninvite', {}, 'Stop every link for this group that has not been used yet?', 'Unused links for ' + g.name + ' no longer work.'));
      p.append(b); wrap.append(p);
    }
    return wrap;
  }

  function changeBox(g) {
    const d = el('details', { class: 'grp-change' });
    d.append(el('summary', { text: g.owner ? 'Change or delete the group' : 'Change your name or leave' }));
    const field = (label, value, max, route, key, done) => {
      const id = 'grp-' + key + '-' + g.id;
      const f = el('form', { class: 'grp-form', novalidate: '' });
      const i = el('input', { id, class: 'grp-in', maxlength: String(max), required: '' }); i.value = value;
      f.append(el('label', { for: id, text: label }), el('div', { class: 'acct-row' }, i, el('button', { type: 'submit', class: 'btn btn-small', text: 'Save' })));
      f.addEventListener('submit', ev => { ev.preventDefault(); act(g, route, { [key]: i.value }, null, done); });
      return f;
    };
    const mine = g.members.find(m => m.you);
    d.append(field('Your name in this group', mine ? mine.name : '', 40, '/group/display', 'display', 'Your name in the group is saved.'));
    if (g.owner) {
      d.append(field('Name of the group', g.name, 60, '/group/rename', 'name', 'The group\'s name is saved.'));
      const b = el('button', { type: 'button', class: 'btn btn-ghost btn-small', text: 'Delete the group' });
      b.addEventListener('click', () => act(g, '/group/delete', { confirm: true }, 'Delete ' + g.name + '? Everyone in it loses it, and unused links stop working. This cannot be undone.', g.name + ' has been deleted.'));
      d.append(el('p', { class: 'meta', text: 'Deleting the group removes it for everyone in it. (To leave a group you started, delete it.) ' }), el('p', {}, b));
    } else {
      const b = el('button', { type: 'button', class: 'btn btn-ghost btn-small', text: 'Leave the group' });
      b.addEventListener('click', () => act(g, '/group/leave', {}, 'Leave ' + g.name + '? You would need a new invitation to come back.', 'You have left ' + g.name + '.'));
      d.append(el('p', {}, b));
    }
    return d;
  }


  /* ---------- row 12: shared plans ---------- */
  const L = window.DDRList, P = window.DDRPlan;
  const pad = n => String(n).padStart(2, '0'), d0 = new Date(), today = d0.getFullYear() + '-' + pad(d0.getMonth() + 1) + '-' + pad(d0.getDate());
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const stepDay = s => { const d = P.parse(s); return d ? DAYS[d.getUTCDay()] + ' ' + P.longDate(s) : s; };
  let S = null, byId = {}, dataP = null;
  const plansBy = {};   // group id → the last /group/plans answer
  function data() {
    if (!dataP) dataP = fetch('/planner/activities.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(d => { S = d; S.training = {}; d.activities.forEach(a => { byId[a.id] = a; }); return S; });
    return dataP;
  }
  const whenText = p => (p.date ? (p.until ? P.longDate(p.date) + ' to ' + P.longDate(p.until) : stepDay(p.date)) : 'Some time in ' + P.monthYear(p.month));
  // my own plans that can be shared: a catalogue activity with a saved plan whose day (or month) has not gone
  function mine() {
    if (!L) return [];
    return L.live(L.load()).map(it => ({ it, sp: L.sharedPlan(it) })).filter(x => x.sp && byId[x.sp.cid] && x.it.status !== 'done'
      && (x.sp.date ? (x.sp.until || x.sp.date) >= today : x.sp.month >= today.slice(0, 7)));
  }

  function plansBox(g) {
    const wrap = el('div', { class: 'grp-plans', 'data-gp': g.id });
    const hid = 'grp-p-' + g.id;
    wrap.append(el('h4', { class: 'h5', id: hid, tabindex: '-1', text: 'Plans in this group' }));
    if (!L || !P) { wrap.append(el('p', { class: 'meta', text: 'Shared plans could not load on this page.' })); return wrap; }
    wrap.append(el('p', { class: 'meta', 'data-gp-body': '', text: 'Loading the plans…' }));
    loadPlans(g);
    return wrap;
  }
  async function loadPlans(g, focus) {
    let r;
    try { [r] = await Promise.all([call('/group/plans', { group: g.id }), data()]); } catch (e) { r = null; }
    const wrap = $(`[data-gp="${g.id}"]`); if (!wrap) return;
    if (!r || r.status !== 200 || !S) { const b = wrap.querySelector('[data-gp-body]'); if (b) b.textContent = 'The shared plans could not load just now. Check your connection and try again.'; return; }
    plansBy[g.id] = r.d;
    drawPlans(g, wrap, focus);
    if (talks[g.id]) drawTalk(g);   // names of the plans messages are about
  }

  function drawPlans(g, wrap, focus) {
    const d = plansBy[g.id], open = !!d.open;
    // steps lists that are open stay open when the plans are drawn again (review)
    const opened = new Set([...wrap.querySelectorAll('[data-pid] details[open]')].map(x => x.closest('[data-pid]').dataset.pid));
    if (focus && focus.what === 'step') opened.add(focus.pid);
    [...wrap.children].slice(1).forEach(c => c.remove());
    wrap.append(el('p', { text: 'Share a plan from your year: everyone in the group sees its steps, can say they are in, and can tick steps off for the group. What is shared is the activity, its day or month and how the plan was set up (the day you made it, and a training level or race if it has one), never your notes, the place you typed or your own ticks.' }));
    if (!open) wrap.append(el('p', { class: 'meta', text: 'This group cannot be changed just now (Plan together is being tried out), so the plans are shown as they are.' }));
    const shared = d.plans;
    if (!shared.length) wrap.append(el('p', { class: 'meta', text: 'No plans shared yet.' }));
    const ul = el('ul', { class: 'grp-plan-list' });
    shared.forEach(p => ul.append(byId[p.plan.cid] ? planItem(g, p, open, opened.has(p.pid)) : goneItem(g, p)));
    if (shared.length) wrap.append(ul);
    // share one of mine
    const taken = new Set(d.plans.map(p => p.plan.cid)), mineNow = mine().filter(x => !taken.has(x.sp.cid));
    if (open) {
      if (mineNow.length && d.plans.length < d.max) {
        const id = 'grp-share-' + g.id;
        const sel = el('select', { id, class: 'grp-in' });
        mineNow.forEach(x => sel.append(el('option', { value: x.sp.cid, text: byId[x.sp.cid].title + ' (' + whenText(x.sp) + ')' })));
        const f = el('form', { class: 'grp-form', novalidate: '' });
        f.append(el('label', { for: id, text: 'Share one of your plans' }), el('div', { class: 'acct-row' }, sel, el('button', { type: 'submit', class: 'btn btn-small', text: 'Share it' })));
        f.addEventListener('submit', async ev => {
          ev.preventDefault();
          const x = mineNow.find(y => y.sp.cid === sel.value); if (!x) return;
          const r = await safe('/group/share', { group: g.id, plan: x.sp });
          if (r.status === 200) { say(byId[x.sp.cid].title + ' is shared with ' + g.name + '.'); await loadPlans(g, { pid: r.d.pid, what: 'title' }); }
          else planFail(g, r);
        });
        wrap.append(f);
      } else if (!mineNow.length) {
        const p = el('p', { class: 'meta' }); p.append('To share a plan, give an activity a day or month first: ');
        p.append(el('a', { href: '/my-year/', text: 'My year' }), '.'); wrap.append(p);
      }
    }
    const again = el('button', { type: 'button', class: 'btn btn-ghost btn-small', 'data-gp-again': '', text: 'Check for changes' });
    again.addEventListener('click', async () => { await loadPlans(g, { what: 'again' }); say('Up to date.'); });
    wrap.append(el('p', {}, again));
    if (focus) {
      const t = focus.what === 'again' ? wrap.querySelector('[data-gp-again]') : focus.pid ? wrap.querySelector(`[data-pid="${focus.pid}"] ${focus.what === 'in' ? '[data-gp-in]' : focus.what === 'step' ? `[data-step="${focus.step}"]` : 'h5'}`) : wrap.querySelector('h4');
      if (t) t.focus();
    }
  }

  // a shared plan for an activity we no longer list (or an id we do not know): it can still be stopped (review)
  function goneItem(g, p) {
    const li = el('li', { class: 'grp-plan', 'data-pid': p.pid });
    li.append(el('h5', { class: 'h5', tabindex: '-1', text: 'An activity we no longer list' }));
    li.append(el('p', { class: 'meta', text: (p.mine ? 'You shared this' : 'Shared by ' + (p.by || 'someone in the group')) + '. Its steps cannot be shown.' }));
    if (p.can_stop) li.append(el('p', { class: 'grp-plan-acts' }, stopBtn(g, p, 'this plan')));
    return li;
  }
  function stopBtn(g, p, title) {
    const b = el('button', { type: 'button', class: 'btn btn-ghost btn-small', text: 'Stop sharing' });
    b.setAttribute('aria-label', 'Stop sharing ' + title);
    b.addEventListener('click', async () => {
      if (!window.confirm('Stop sharing ' + title + ' with the group? Its ticks and who is in go too. ' + (p.mine ? 'Your own plan stays in your year.' : 'The person who shared it keeps their own plan.'))) return;
      const r = await safe('/group/unshare', { group: g.id, plan: p.pid });
      if (r.status === 200) { say(title.charAt(0).toUpperCase() + title.slice(1) + ' is no longer shared.'); await loadPlans(g, { what: 'list' }); } else planFail(g, r);
    });
    return b;
  }
  function planFail(g, r) { say(planErr(r)); if (r.d && r.d.error === 'gone') loadPlans(g, { what: 'list' }); }

  function planItem(g, p, open, isOpen) {
    const a = byId[p.plan.cid], sh = P.shared(a, p.plan, p.ticks, S, { today });
    const li = el('li', { class: 'grp-plan', 'data-pid': p.pid });
    const h = el('h5', { class: 'h5', tabindex: '-1' }); h.append(el('a', { href: '/list/' + encodeURIComponent(a.id) + '/', text: a.title })); li.append(h);
    li.append(el('p', { class: 'meta', text: whenText(p.plan) + ' · ' + (p.mine ? 'You shared this' : 'Shared by ' + (p.by || 'someone in the group')) + (sh.past ? ' · This has been and gone' : '') }));
    // who is in
    const who = el('p', { class: 'grp-who-in' });
    who.append(el('span', { text: p.in.length ? 'In: ' + p.in.join(', ') : 'Nobody has said they are in yet.' }));
    if ((open || p.me_in) && !sh.past) {
      if (p.me_in) who.append(' ', el('strong', { text: "You're in." }));
      const b = el('button', { type: 'button', class: 'btn btn-small' + (p.me_in ? ' btn-ghost' : ''), 'data-gp-in': '', text: p.me_in ? 'Count me out' : "I'm in" });
      b.setAttribute('aria-label', (p.me_in ? 'Count me out of ' : "I'm in for ") + a.title);
      b.addEventListener('click', async () => {
        const r = await safe('/group/in', { group: g.id, plan: p.pid, on: !p.me_in });
        if (r.status === 200) { say(r.d.on ? 'You are in for ' + a.title + '.' : 'You are no longer down for ' + a.title + '.'); await loadPlans(g, { pid: p.pid, what: 'in' }); }
        else planFail(g, r);
      });
      who.append(' ', b);
    }
    li.append(who);
    // steps, ticked for the group
    if (sh.status === 'ok' && sh.steps.length) {
      const n = sh.steps.filter(s => s.done).length;
      const det = el('details', { class: 'grp-steps' }); if (isOpen) det.open = true;
      det.append(el('summary', { text: 'Steps: ' + n + ' of ' + sh.steps.length + ' ticked off for the group' }));
      const sul = el('ul', { class: 'grp-step-list' });
      sh.steps.forEach(st => {
        const cid = 'gs-' + p.pid.slice(0, 8) + '-' + st.id;
        const box = el('input', { type: 'checkbox', id: cid, 'data-step': st.id });
        box.checked = !!st.done; if (!open) box.disabled = true;
        const t = p.ticks[st.id];
        const lab = el('label', { for: cid });
        lab.append(el('span', { class: 'grp-step-when', text: st.id === 'day' ? 'The day' : stepDay(st.date) }), ' ', el('span', { text: st.text }));
        const by = el('span', { class: 'meta grp-step-by', text: t && t.by && st.done ? ' Ticked by ' + t.by : '' });
        box.addEventListener('change', async () => {
          const want = box.checked;
          const r = await safe('/group/tick', { group: g.id, plan: p.pid, step: st.id, done: want });
          if (r.status === 200 && r.d.newer) { await loadPlans(g, { pid: p.pid, what: 'step', step: st.id }); say('Someone in the group changed that step a moment ago; this is how it stands now.'); return; }
          if (r.status === 200) { p.ticks[st.id] = { done: want, at: new Date().toISOString(), by: 'you' }; by.textContent = want ? ' Ticked by you' : '';
            const m = sh.steps.filter(s => s.id === st.id ? want : s.done).length; st.done = want; det.querySelector('summary').textContent = 'Steps: ' + m + ' of ' + sh.steps.length + ' ticked off for the group';
            say(want ? 'Ticked off for the group.' : 'Not done yet.'); }
          else { box.checked = !want; planFail(g, r); }
        });
        sul.append(el('li', { class: st.done ? 'is-done' : '' }, box, lab, by));
      });
      det.append(sul);
      if (sh.sessions) det.append(el('p', { class: 'meta', text: 'Plus ' + sh.sessions + ' training sessions, which each person keeps in their own My year.' }));
      li.append(det);
    } else if (sh.status !== 'ok') li.append(el('p', { class: 'meta', text: 'The steps for this plan cannot be shown.' }));
    // my own year
    const acts = el('p', { class: 'grp-plan-acts' });
    const own = L.get(a.id), ownPlan = own && L.sharedPlan(own);
    if (p.mine && ownPlan && !L.sameShared(ownPlan, p.plan) && open) {
      const b = el('button', { type: 'button', class: 'btn btn-ghost btn-small', text: 'Share my new day (' + whenText(ownPlan) + ')' });
      b.addEventListener('click', async () => {
        if (!window.confirm('Share the new day? Ticks on this plan start again, and everyone else is asked again whether they are in.')) return;
        const r = await safe('/group/share', { group: g.id, plan: ownPlan });
        if (r.status === 200) { say('The group now has your new day for ' + a.title + '.'); await loadPlans(g, { pid: p.pid, what: 'title' }); } else planFail(g, r);
      });
      acts.append(b, ' ');
    }
    if (ownPlan && !p.mine) acts.append(el('span', { class: 'meta', text: (L.sameShared(ownPlan, p.plan) || (ownPlan.date && ownPlan.date === p.plan.date) ? 'In your year too' : 'In your year on another day: ' + whenText(ownPlan)) + '. ' }));
    else if (!ownPlan && !sh.past) {
      const b = el('button', { type: 'button', class: 'btn btn-ghost btn-small', text: 'Add to my year too' });
      b.addEventListener('click', () => {
        L.plan(a.id, Object.assign(p.plan.date ? { date: p.plan.date, until: p.plan.until } : { month: p.plan.month }, { level: p.plan.level, race: p.plan.race }), today);
        say(a.title + ' is in your year, with its own steps to tick in My year.');
        drawPlans(g, $(`[data-gp="${g.id}"]`), { pid: p.pid, what: 'title' });
      });
      acts.append(b, ' ');
    }
    if (p.can_stop) acts.append(stopBtn(g, p, a.title));   // allowed even while the group cannot otherwise be changed (review)
    if (acts.childNodes.length) li.append(acts);
    return li;
  }

  /* ---------- rows 13-14: messages ----------
     Newest at the bottom, like any messaging app. New ones are added underneath as they arrive (asked for every 30 seconds
     while this page is in view), so nothing already on the page moves. Text is always textContent; only links to this site
     are made into links. Report, hide and delete sit behind "More" on each message. */
  const talks = {};   // group id → { msgs, more, blocked, open }
  const clock = s => { const d = new Date(s * 1000), t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); return d.toDateString() === new Date().toDateString() ? t : d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ', ' + t; };
  const planName = (g, pid) => { const p = pid && plansBy[g.id] && plansBy[g.id].plans.find(x => x.pid === pid), a = p && byId[p.plan.cid]; return a ? a.title : ''; };
  function rich(text) {   // links to our own pages only; everything else stays as typed
    const out = document.createDocumentFragment(), re = /https:\/\/(?:www\.)?dontdieretired\.com(\/[A-Za-z0-9\/_#=-]*)?(?![A-Za-z0-9.@:])/g;
    let i = 0, m;
    while ((m = re.exec(text))) { out.append(text.slice(i, m.index), el('a', { href: m[1] || '/', text: m[0] })); i = m.index + m[0].length; }
    out.append(text.slice(i)); return out;
  }
  function talkBox(g) {
    const wrap = el('div', { class: 'grp-talk', 'data-gt': g.id }), hid = 'grp-t-' + g.id, id = 'grp-say-' + g.id;
    wrap.append(el('h4', { class: 'h5', id: hid, tabindex: '-1', text: 'Messages' + (g.fresh ? ' (' + g.fresh + ' new)' : '') }));
    wrap.append(el('p', { class: 'meta', 'data-gt-body': '', text: 'Loading the messages…' }));
    wrap.append(el('ol', { class: 'grp-msgs', 'aria-labelledby': hid, tabindex: '0', hidden: '' }));
    const f = el('form', { class: 'grp-form', novalidate: '', hidden: '' });
    const ta = el('textarea', { id, class: 'grp-in', rows: '2', maxlength: '800' });
    const about = el('select', { class: 'grp-in', id: id + '-p' });
    f.append(el('label', { for: id, text: 'Write to the group' }), ta, el('div', { class: 'grp-about' }, el('label', { for: id + '-p', text: 'About' }), about), el('p', {}, el('button', { type: 'submit', class: 'btn', text: 'Send' })));
    f.addEventListener('submit', async ev => {
      ev.preventDefault();
      if (!ta.value.trim()) { say(ERR.text); ta.focus(); return; }
      const b = f.querySelector('button'); b.disabled = true;
      const r = await safe('/group/say', { group: g.id, text: ta.value, plan: about.value });
      b.disabled = false;
      if (r.status === 200) { ta.value = ''; await moreTalk(g); toEnd(g); say('Sent.'); ta.focus(); } else say(planErr(r));
    });
    wrap.append(f);
    const rules = el('details', { class: 'grp-rules' });
    rules.append(el('summary', { text: 'Being kind, and who can see this' }), el('p', { text: 'Only the people in this group can see its messages, and we do not read them unless someone reports one. Write as you would to someone’s face. Never send passwords, bank details or card numbers, and be wary of anyone who asks for money. Under “More” on a message you can delete it if it is yours, stop seeing messages from someone, or report it to us. We keep the newest 500 messages. If you leave, yours are deleted.' }));
    wrap.append(rules);
    startTalk(g);
    return wrap;
  }
  const tbox = g => $(`[data-gt="${g.id}"]`);
  const toEnd = g => { const o = tbox(g) && tbox(g).querySelector('.grp-msgs'); if (o) o.scrollTop = o.scrollHeight; };
  async function ask(g, o) { let r; try { r = await call('/group/talk', Object.assign({ group: g.id }, o)); } catch (e) { r = null; } return r && r.status === 200 ? r.d : null; }
  async function startTalk(g) {
    const [d] = await Promise.all([ask(g, {}), data().catch(() => null)]), w = tbox(g); if (!w) return;
    if (!d) { w.querySelector('[data-gt-body]').textContent = 'The messages could not load just now. Check your connection and reload the page.'; return; }
    talks[g.id] = { msgs: d.messages, more: d.more, blocked: d.blocked, open: d.open };
    drawTalk(g); toEnd(g);
  }
  function abouts(g) {   // "About": the group, or one of its shared plans; what is chosen stays chosen
    const w = tbox(g), sel = w && w.querySelector('.grp-about select'); if (!sel) return;
    const v = sel.value; sel.textContent = ''; sel.append(el('option', { value: '', text: 'Anything' }));
    ((plansBy[g.id] || {}).plans || []).forEach(p => { if (byId[p.plan.cid]) sel.append(el('option', { value: p.pid, text: byId[p.plan.cid].title })); });
    sel.value = v; if (sel.selectedIndex < 0) sel.value = '';
    w.querySelector('.grp-about').hidden = sel.options.length < 2;
  }
  function drawTalk(g) {
    const w = tbox(g), t = talks[g.id]; if (!w || !t) return;
    const o = w.querySelector('.grp-msgs'), b = w.querySelector('[data-gt-body]');
    o.textContent = '';
    if (t.more) {
      const old = el('button', { type: 'button', class: 'btn btn-ghost btn-small', text: 'Earlier messages' });
      old.addEventListener('click', async () => { const d = await ask(g, { before: t.msgs[0].n }); if (!d) return; const h = o.scrollHeight; t.msgs = d.messages.concat(t.msgs); t.more = d.more; drawTalk(g); o.scrollTop = o.scrollHeight - h; o.focus({ preventScroll: true }); });
      o.append(el('li', { class: 'grp-older' }, old));
    }
    t.msgs.forEach(m => o.append(msgItem(g, m)));
    o.hidden = !t.msgs.length; b.hidden = !!t.msgs.length; b.textContent = 'No messages yet. Say hello, or ask who is free.';
    w.querySelector('form').hidden = !t.open; abouts(g);
    const old = w.querySelector('.grp-hid'); if (old) old.remove();
    if (t.blocked.length) {
      const p = el('p', { class: 'meta grp-hid', text: 'You are not shown messages from: ' });
      t.blocked.forEach(mid => { const who = g.members.find(m => m.mid === mid); if (!who) return;
        const x = el('button', { type: 'button', class: 'btn btn-ghost btn-small', text: who.name + ': show again' }); x.addEventListener('click', () => block(g, mid, who.name, false)); p.append(x, ' '); });
      w.querySelector('.grp-rules').before(p);
    }
  }
  function msgItem(g, m) {
    const li = el('li', { class: 'grp-msg' + (m.you ? ' is-you' : ''), 'data-m': m.id }), about = planName(g, m.plan);
    li.append(el('p', { class: 'grp-msg-h' }, el('strong', { text: m.you ? 'You' : m.by }), el('time', { datetime: new Date(m.at * 1000).toISOString(), text: ' ' + clock(m.at) })));
    if (about) li.append(el('p', { class: 'grp-msg-about', text: 'About ' + about }));
    const p = el('p', { class: 'grp-msg-t' }); p.append(rich(m.text)); li.append(p);
    const d = el('details', { class: 'grp-msg-more' }), s = el('summary', { text: 'More' }); s.append(el('span', { class: 'sr-only', text: ' for the message from ' + (m.you ? 'you' : m.by) + ', ' + clock(m.at) })); d.append(s);
    const add = (t, fn) => { const b = el('button', { type: 'button', class: 'btn btn-ghost btn-small', text: t }); b.addEventListener('click', fn); d.append(b, ' '); };
    if (m.can_delete) add('Delete', async () => { if (!window.confirm('Delete this message for everyone in the group?')) return; const r = await safe('/group/unsay', { group: g.id, id: m.id }); if (r.status === 200) { drop(g, [m.id]); say('Deleted.'); } else say(planErr(r)); });
    if (!m.you) {
      add('Report', async () => { if (!window.confirm('Report this message to Don’t Die Retired? We will be sent what it says. ' + m.by + ' is not told.')) return; const r = await safe('/group/report', { group: g.id, id: m.id, reason: 'other' }); say(r.status === 200 ? 'Reported. Thank you: we will look at it.' : planErr(r)); });
      add('Stop seeing messages from ' + m.by, () => block(g, m.member, m.by, true));
    }
    li.append(d); return li;
  }
  function drop(g, ids) { const t = talks[g.id]; t.msgs = t.msgs.filter(m => !ids.includes(m.id)); drawTalk(g); const o = tbox(g).querySelector('.grp-msgs'); if (!o.hidden) o.focus({ preventScroll: true }); }
  async function block(g, mid, name, on) {
    if (on && !window.confirm('Stop seeing messages from ' + name + ' in this group? They are not told, and you can undo it here.')) return;
    const r = await safe('/group/block', { group: g.id, member: mid, on });
    if (r.status === 200) { say(on ? 'You will not see messages from ' + name + '.' : 'You will see messages from ' + name + ' again.'); await startTalk(g); } else say(planErr(r));
  }
  let asking = false;
  async function moreTalk(g) {
    const t = talks[g.id]; if (!t) return;
    const last = t.msgs.length ? t.msgs[t.msgs.length - 1].n : 0, d = await ask(g, last ? { after: last, from: t.msgs[0].n } : {});
    if (!d) return;
    const here = new Set(t.msgs.map(m => m.id)), fresh = d.messages.filter(m => !here.has(m.id));
    const gone = d.ids ? t.msgs.filter(m => !d.ids.includes(m.id)).map(m => m.id) : [];
    t.open = d.open; if (!last) t.more = d.more;
    const w = tbox(g), o = w && w.querySelector('.grp-msgs'); if (!w) return;
    if (!gone.length && !fresh.length) return;
    const atEnd = o.scrollHeight - o.scrollTop - o.clientHeight < 60, was = t.msgs.length;
    t.msgs = t.msgs.filter(m => !gone.includes(m.id)).concat(fresh);
    if (gone.length || !was) { const y = o.scrollTop; drawTalk(g); o.scrollTop = y; } else fresh.forEach(m => o.append(msgItem(g, m)));   // added underneath: nothing moves
    if (atEnd) toEnd(g);
    const others = fresh.filter(m => !m.you); if (others.length) say(others.length === 1 ? 'New message from ' + others[0].by + '.' : others.length + ' new messages.');
    if (last && d.more) await moreTalk(g);
  }
  async function pollTalk() {
    if (asking || document.visibilityState !== 'visible' || !state || $('[data-grp-in]').hidden) return;
    asking = true; try { for (const g of state.groups) await moreTalk(g); } finally { asking = false; }
  }
  setInterval(pollTalk, 30000);
  document.addEventListener('visibilitychange', pollTalk);

  const planErr = r => (r.d && r.d.error === 'not open' ? 'Plan together is being tried out and this group cannot be changed just now.'
    : r.d && r.d.error === 'owner' ? 'Only the person who shared it, or who started the group, can do that.' : errText(r));
  async function safe(path, body) {
    let r; try { r = await call(path, body); } catch (e) { r = { status: 0, d: {} }; }
    if (r.status === 401) { show('out'); $('[data-grp-out-plain]').hidden = false; }
    return r;
  }
  // back to this tab: ask again (the plans may have changed on someone else's phone); never while typing in a box
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !state || $('[data-grp-in]').hidden) return;
    const a = document.activeElement; if (a && (a.tagName === 'INPUT' && a.type !== 'checkbox' || a.tagName === 'SELECT' || a.tagName === 'TEXTAREA')) return;
    const f = a && a.closest && a.closest('[data-pid]'), keep = f ? { pid: f.dataset.pid, what: a.dataset.step ? 'step' : a.hasAttribute('data-gp-in') ? 'in' : 'title', step: a.dataset.step } : null;
    state.groups.forEach(g => loadPlans(g, keep && $(`[data-gp="${g.id}"] [data-pid="${keep.pid}"]`) ? keep : null));
  });

  async function act(g, route, body, ask, done) {
    if (ask && !window.confirm(ask)) return;
    let r; try { r = await call(route, Object.assign({ group: g.id }, body)); } catch (e) { r = { status: 0, d: {} }; }
    if (r.status === 200) { say(done); await load(route === '/group/delete' || route === '/group/leave' ? null : g.id); if (route === '/group/delete' || route === '/group/leave') $('[data-grp-in] h2').focus(); }
    else if (r.status === 401) { show('out'); $('[data-grp-out-plain]').hidden = false; }
    else say(errText(r));
  }

  // an invitation in hand: look at it first (nothing is spent until "Join the group")
  async function offer() {
    let r;
    try { r = await call('/group/peek', { token: invite }); } catch (e) { fail(); return; }
    if (r.status === 401) { show('out'); $('[data-grp-out-inv]').hidden = false; return; }
    if (r.status === 200 && r.d.already) { dropInvite(); say('You are already in ' + r.d.name + '.'); await load(r.d.id); return; }
    if (r.status !== 200) { if (r.status === 429) { say(ERR['slow down']); } dropInvite(); show('bad'); $('[data-grp-bad]').focus(); return; }
    $('[data-grp-join-name]').textContent = r.d.name;
    $('[data-grp-join-by]').textContent = r.d.by || 'Someone';
    $('[data-grp-join-n]').textContent = r.d.n === 1 ? 'They are the only person in it so far.' : r.d.n + ' people are in it so far.';
    show('join'); $('[data-grp-join]').focus();
  }
  $('[data-grp-join-form]').addEventListener('submit', async ev => {
    ev.preventDefault();
    const err = $('[data-grp-join-err]'), input = $('#grp-join-display'), btn = ev.target.querySelector('button');
    err.hidden = true; input.removeAttribute('aria-invalid');
    if (!input.value.trim()) { err.textContent = ERR.display; err.hidden = false; input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
    btn.disabled = true;
    let r; try { r = await call('/group/join', { token: invite, display: input.value }); } catch (e) { r = { status: 0, d: {} }; }
    btn.disabled = false;
    if (r.status === 200) { dropInvite(); say(r.d.already ? 'You were already in this group.' : 'You have joined the group.'); await load(r.d.id); return; }
    if (r.d && (r.d.error === 'link')) { dropInvite(); show('bad'); $('[data-grp-bad]').focus(); return; }
    err.textContent = errText(r); err.hidden = false;
    if (r.d && r.d.error === 'display') { input.setAttribute('aria-invalid', 'true'); input.focus(); }
  });
  $('[data-grp-join-no]').addEventListener('click', () => { dropInvite(); say('The invitation was not used. Open the link again if you change your mind: it works until it runs out or someone uses it.'); load().then(() => { const h = $('#grp-in-h'); if (h && !$('[data-grp-in]').hidden) h.focus(); }); });

  $('[data-grp-make-form]').addEventListener('submit', async ev => {
    ev.preventDefault();
    const err = $('[data-grp-make-err]'), btn = ev.target.querySelector('button');
    const name = $('#grp-make-name'), display = $('#grp-make-display');
    err.hidden = true; [name, display].forEach(i => i.removeAttribute('aria-invalid'));
    const miss = !name.value.trim() ? name : !display.value.trim() ? display : null;
    if (miss) { err.textContent = miss === name ? ERR.name : ERR.display; err.hidden = false; miss.setAttribute('aria-invalid', 'true'); miss.focus(); return; }
    btn.disabled = true;
    let r; try { r = await call('/group/make', { name: name.value, display: display.value }); } catch (e) { r = { status: 0, d: {} }; }
    btn.disabled = false;
    if (r.status === 200) { name.value = ''; display.value = ''; say('Your group is started. Now make an invitation link for each person.'); await load(r.d.id); return; }
    err.textContent = errText(r); err.hidden = false;
  });

  // a link opened while this page is already open changes only the part after "#": take it out and look at it the same way
  window.addEventListener('hashchange', () => {
    const m = /^#i=([A-Za-z0-9_-]{43})$/.exec(location.hash); if (!m) return;
    history.replaceState(null, '', location.pathname + location.search);
    invite = m[1]; try { localStorage.setItem(KEY, JSON.stringify({ t: invite, at: Date.now() })); } catch (e) { /* this visit only */ }
    say(''); offer();
  });
  (async () => {
    if (invite) return offer();
    return load();
  })();
})();

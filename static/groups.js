// Plan together (/groups/, RUNBOOK §6x row 11): the groups an account is in, starting one, invitation links, joining,
// leaving, removing, renaming, deleting. Talks only to the accounts Worker (worker/src/groups.js), which decides
// everything; this page only shows its answers. Every name a person typed is shown with textContent, never as HTML.
// An invitation link's token arrives after "#" (the head script takes it out of the address at once). It is kept in
// this browser (localStorage) only until it is used or turned down, so it survives the trip to sign in.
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

// Tests for Plan together, groups and invitations (worker/src/groups.js through worker/src/accounts.js, RUNBOOK §6x row 11).
// Run: node tools/test_groups.js. The Worker runs against the D1 stand-in (tools/d1_stub.js) with the real migrations.
// Nothing is sent: the sign-in email goes to a stand-in for Resend that keeps it.
process.removeAllListeners('warning'); process.on('warning', w => { if (w.name !== 'ExperimentalWarning') console.warn(w); });
const assert = require('assert');
const d1 = require('./d1_stub.js');

const SITE = 'https://dontdieretired.com', API = 'https://api.dontdieretired.com';
const mails = [];
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.startsWith('https://api.resend.com/')) { mails.push(JSON.parse(init.body)); return new Response('{"id":"m"}'); }
  throw new Error('unexpected fetch ' + url);
};

(async () => {
  const W = await import('../worker/src/accounts.js');
  const G = await import('../worker/src/groups.js');
  let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok  ' + name); };
  const ROBIN = 'robin@example.com';
  // paid: Stripe set up and the paywall on, so Plus is really checked (members are added by hand below)
  const env = (o = {}) => ({ DB: d1(), SALT: 'test-salt-0123456789', SITE_ORIGIN: SITE, API_ORIGIN: API, MAIL_FROM: 'DDR <signin@dontdieretired.com>',
    RESEND_API_KEY: 'k', REMINDERS_TRY_TO: ROBIN, GROUPS_LIVE: '0', PLUS_PAYWALL: '1', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', ...o });
  let ip = 1;
  const post = (e, route, body, h = {}) => W.handle(new Request(API + route, {
    method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.' + (h.ip || 1), ...h }, body: JSON.stringify(body),
  }), e);
  const as = (e, who, route, body = {}, h = {}) => post(e, route, body, { cookie: who.cookie, ...h });
  const J = async r => ({ status: r.status, d: await r.json() });
  const me = async (e, who) => (await (await W.handle(new Request(API + '/auth/me', { headers: { cookie: who.cookie } }), e)).json());
  const signIn = async (e, email) => {
    await post(e, '/auth/start', { email }, { ip: ++ip % 250 });
    const tok = mails[mails.length - 1].text.match(/#t=([A-Za-z0-9_-]{43})/)[1];
    const r = await post(e, '/auth/verify', { token: tok }, { ip: ip % 250 });
    const c = (r.headers.get('set-cookie') || '').match(new RegExp(W.COOKIE + '=([^;]*)'))[1];
    mails.length = 0;
    return { cookie: `${W.COOKIE}=${c}`, id: (await r.json()).account, email };
  };
  const plus = (e, who) => e.DB.raw.prepare(`INSERT INTO memberships (subscription, user_id, status, plan, period_end, cancel_at_end, updated, mode) VALUES (?, ?, 'active', 'year', ?, 0, 0, 'test')`)
    .run('sub_' + who.id, who.id, Math.floor(Date.now() / 1000) + 86400 * 300);
  const tokOf = link => link.match(/#i=([A-Za-z0-9_-]{43})$/)[1];
  const mine = async (e, who) => (await J(await as(e, who, '/group/mine'))).d;
  // a group owned by Robin (trial address, Plus) with an invitation for someone else
  const setup = async (o = {}) => {
    const e = env(o), robin = await signIn(e, ROBIN), ann = await signIn(e, 'ann@example.com');
    plus(e, robin);
    const g = (await J(await as(e, robin, '/group/make', { name: 'Saturday walkers', display: 'Robin' }))).d;
    return { e, robin, ann, gid: g.id };
  };
  const invite = async (e, who, gid) => (await J(await as(e, who, '/group/invite', { group: gid }))).d;

  await t('starting a group: trial address with Plus only; names one plain line; owner sees themselves', async () => {
    const e = env(), robin = await signIn(e, ROBIN), ann = await signIn(e, 'ann@example.com');
    let m = await me(e, robin);
    assert.deepStrictEqual(m.groups, { open: false, trial: true, n: 0 }, 'trial address without Plus: not open yet');
    assert.strictEqual((await J(await as(e, robin, '/group/make', { name: 'G', display: 'R' }))).d.error, 'plus');
    plus(e, robin); plus(e, ann);
    assert.strictEqual((await J(await as(e, ann, '/group/make', { name: 'G', display: 'A' }))).d.error, 'not open', 'Plus but not the trial: refused');
    assert.deepStrictEqual((await me(e, ann)).groups, { open: false, trial: false, n: 0 });
    for (const bad of ['', '   ', 'x'.repeat(61), 42, null, ['a']]) assert.strictEqual((await J(await as(e, robin, '/group/make', { name: bad, display: 'R' }))).status, 400);
    assert.strictEqual((await J(await as(e, robin, '/group/make', { name: 'G', display: 'x'.repeat(41) }))).d.error, 'display');
    const r = await J(await as(e, robin, '/group/make', { name: '  Saturday\n\twalkers \u202e ', display: 'Robin\u0000H' }));
    assert.strictEqual(r.status, 200);
    const d = await mine(e, robin);
    assert.strictEqual(d.groups.length, 1);
    const g = d.groups[0];
    assert.strictEqual(g.name, 'Saturday walkers', 'breaks, tabs and direction marks become one space');
    assert.ok(g.owner && g.members.length === 1 && g.members[0].you && g.members[0].owner && g.members[0].name === 'Robin H');
    assert.strictEqual(g.room, G.MAX_PEOPLE - 1);
    assert.ok(!JSON.stringify(d).includes('@') && !JSON.stringify(d).includes(robin.id), 'no email address or account id in the answer');
    assert.deepStrictEqual((await me(e, robin)).groups, { open: true, trial: true, n: 1 });
    // live: any Plus member
    const e2 = env({ GROUPS_LIVE: '1' }), bob = await signIn(e2, 'bob@example.com'); plus(e2, bob);
    assert.strictEqual((await J(await as(e2, bob, '/group/make', { name: 'G', display: 'B' }))).status, 200);
    // up to MAX_OWN each
    for (let i = 1; i < G.MAX_OWN; i++) assert.strictEqual((await J(await as(e, robin, '/group/make', { name: 'G' + i, display: 'R' }))).status, 200);
    assert.strictEqual((await J(await as(e, robin, '/group/make', { name: 'One more', display: 'R' }))).d.error, 'too many');
  });

  await t('signed out, other sites and forms are refused', async () => {
    const { e, gid } = await setup();
    assert.strictEqual((await post(e, '/group/mine', {})).status, 401);
    assert.strictEqual((await post(e, '/group/join', { token: 'x'.repeat(43), display: 'A' })).status, 401);
    const r = await W.handle(new Request(API + '/group/mine', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' }), e);
    assert.strictEqual(r.status, 403);
    assert.ok(gid);
  });

  await t('invitations: owner only, single use, a free account can join, the link is spent', async () => {
    const { e, robin, ann, gid } = await setup();
    const inv = await invite(e, robin, gid);
    assert.ok(inv.link.startsWith(SITE + '/groups/#i=') && /^[A-Za-z0-9_-]{43}$/.test(tokOf(inv.link)), 'the token is after #, never in the path or query');
    assert.ok(inv.expires > Date.now() / 1000 + 13 * 86400);
    assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM group_invites WHERE hash = ?`).get(tokOf(inv.link)).n, 0, 'only a hash is kept');
    // Ann (no Plus, not the trial) looks first: nothing spent
    const pk = await J(await as(e, ann, '/group/peek', { token: tokOf(inv.link) }));
    assert.deepStrictEqual(pk.d, { ok: true, name: 'Saturday walkers', by: 'Robin', n: 1, already: false });
    assert.strictEqual((await J(await as(e, ann, '/group/join', { token: tokOf(inv.link), display: '' }))).d.error, 'display');
    const j = await J(await as(e, ann, '/group/join', { token: tokOf(inv.link), display: 'Ann' }));
    assert.deepStrictEqual(j.d, { ok: true, id: gid });
    const a = await mine(e, ann);
    assert.strictEqual(a.groups.length, 1);
    assert.ok(!a.groups[0].owner && a.groups[0].invites === undefined && a.groups[0].room === undefined, 'members do not see the invitations');
    assert.deepStrictEqual(a.groups[0].members.map(m => [m.name, m.owner, m.you]), [['Robin', true, false], ['Ann', false, true]]);
    assert.ok(!JSON.stringify(a).includes('robin@') && !JSON.stringify(a).includes(robin.id));
    // spent: nobody else can use it
    const cat = await signIn(e, 'cat@example.com');
    assert.strictEqual((await J(await as(e, cat, '/group/join', { token: tokOf(inv.link), display: 'Cat' }))).d.error, 'link');
    assert.strictEqual((await J(await as(e, cat, '/group/peek', { token: tokOf(inv.link) }))).status, 404);
    // a member cannot invite
    assert.strictEqual((await J(await as(e, ann, '/group/invite', { group: gid }))).d.error, 'owner');
    // someone not in the group cannot invite or see it
    assert.strictEqual((await J(await as(e, cat, '/group/invite', { group: gid }))).status, 404);
    assert.strictEqual((await mine(e, cat)).groups.length, 0);
    assert.strictEqual((await me(e, ann)).groups.n, 1);
  });

  await t('a member using a second link is not added twice and the link stays unused', async () => {
    const { e, robin, ann, gid } = await setup();
    await as(e, ann, '/group/join', { token: tokOf((await invite(e, robin, gid)).link), display: 'Ann' });
    const inv2 = await invite(e, robin, gid);
    const pk = await J(await as(e, ann, '/group/peek', { token: tokOf(inv2.link) }));
    assert.ok(pk.d.already && pk.d.id === gid);
    const j = await J(await as(e, ann, '/group/join', { token: tokOf(inv2.link), display: 'Ann again' }));
    assert.ok(j.d.already);
    assert.strictEqual((await mine(e, robin)).groups[0].invites, 1, 'still there for someone else');
    assert.strictEqual((await J(await as(e, robin, '/group/join', { token: tokOf(inv2.link), display: 'R' }))).d.already, true, 'the owner is already in');
  });

  await t('twelve people at most, counting unused links; expired and cancelled links stop working', async () => {
    const { e, robin, gid } = await setup();
    const links = [];
    for (let i = 1; i < G.MAX_PEOPLE; i++) links.push((await invite(e, robin, gid)).link);
    assert.strictEqual((await J(await as(e, robin, '/group/invite', { group: gid }))).d.error, 'full');
    assert.strictEqual((await mine(e, robin)).groups[0].room, 0);
    // cancel them all: room again, the old links are dead
    assert.strictEqual((await J(await as(e, robin, '/group/uninvite', { group: gid }))).status, 200);
    const zed = await signIn(e, 'zed@example.com');
    assert.strictEqual((await J(await as(e, zed, '/group/join', { token: tokOf(links[0]), display: 'Z' }))).d.error, 'link');
    assert.strictEqual((await mine(e, robin)).groups[0].room, G.MAX_PEOPLE - 1);
    // expired
    const old = await invite(e, robin, gid);
    e.DB.raw.prepare(`UPDATE group_invites SET expires = 1`).run();
    assert.strictEqual((await J(await as(e, zed, '/group/join', { token: tokOf(old.link), display: 'Z' }))).d.error, 'link');
    assert.strictEqual((await mine(e, robin)).groups[0].room, G.MAX_PEOPLE - 1, 'an expired link holds no place');
    // fill it with real people: the twelfth joins, nobody after (the hour's invitation limit, 20, is reset for this)
    e.DB.raw.prepare(`DELETE FROM throttle`).run();
    for (let i = 1; i < G.MAX_PEOPLE; i++) {
      const p = await signIn(e, `p${i}@example.com`);
      assert.strictEqual((await J(await as(e, p, '/group/join', { token: tokOf((await invite(e, robin, gid)).link), display: 'P' + i }, { ip: 100 + i }))).status, 200);
    }
    assert.strictEqual((await mine(e, robin)).groups[0].members.length, G.MAX_PEOPLE);
    assert.strictEqual((await J(await as(e, robin, '/group/invite', { group: gid }))).d.error, 'full');
    // a link squeezed in past the count by hand still cannot add a thirteenth
    e.DB.raw.prepare(`INSERT INTO group_invites (hash, group_id, created, expires) VALUES (?, ?, 0, ?)`).run(
      require('crypto').createHash('sha256').update('A'.repeat(43)).digest('hex'), gid, Math.floor(Date.now() / 1000) + 999);
    const extra = await signIn(e, 'extra@example.com');
    assert.strictEqual((await J(await as(e, extra, '/group/join', { token: 'A'.repeat(43), display: 'X' }, { ip: 200 }))).d.error, 'full');
    assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM group_invites WHERE expires > 1`).get().n, 1, "the link was given back");
  });

  await t('closing the trial stops links made during it; Plus lapsing stops new links, not the group', async () => {
    const { e, robin, ann, gid } = await setup();
    const inv = await invite(e, robin, gid);
    const closed = Object.assign({}, e, { REMINDERS_TRY_TO: ' ' });
    assert.strictEqual((await J(await as(closed, ann, '/group/peek', { token: tokOf(inv.link) }))).d.error, 'link');
    assert.strictEqual((await J(await as(closed, robin, '/group/invite', { group: gid }))).d.error, 'not open');
    assert.strictEqual((await mine(closed, robin)).groups.length, 1, 'the group itself is kept');
    e.DB.raw.prepare(`UPDATE memberships SET status = 'canceled'`).run();
    assert.strictEqual((await J(await as(e, robin, '/group/invite', { group: gid }))).d.error, 'plus');
    assert.strictEqual((await J(await as(e, ann, '/group/join', { token: tokOf(inv.link), display: 'Ann' }))).status, 200, 'a link made while a member still works');
  });

  await t('leave, remove, rename, my name, delete: each only by the right person', async () => {
    const { e, robin, ann, gid } = await setup();
    await as(e, ann, '/group/join', { token: tokOf((await invite(e, robin, gid)).link), display: 'Ann' });
    const cat = await signIn(e, 'cat@example.com');
    await as(e, cat, '/group/join', { token: tokOf((await invite(e, robin, gid)).link), display: 'Cat' }, { ip: 9 });
    const g = (await mine(e, robin)).groups[0], annM = g.members.find(m => m.name === 'Ann'), catM = g.members.find(m => m.name === 'Cat'), robM = g.members.find(m => m.owner);
    // a member cannot rename, remove, uninvite or delete
    for (const [r, b] of [['/group/rename', { name: 'Mine now' }], ['/group/remove', { member: catM.mid }], ['/group/uninvite', {}], ['/group/delete', { confirm: true }]])
      assert.strictEqual((await J(await as(e, ann, r, Object.assign({ group: gid }, b)))).d.error, 'owner', r);
    // the owner cannot be removed, and cannot leave (they delete the group instead)
    assert.strictEqual((await J(await as(e, robin, '/group/remove', { group: gid, member: robM.mid }))).d.error, 'member');
    assert.strictEqual((await J(await as(e, robin, '/group/leave', { group: gid }))).d.error, 'owner');
    // my own name only
    assert.strictEqual((await J(await as(e, ann, '/group/display', { group: gid, display: 'Annie' }))).status, 200);
    assert.ok((await mine(e, robin)).groups[0].members.some(m => m.name === 'Annie'));
    // rename
    assert.strictEqual((await J(await as(e, robin, '/group/rename', { group: gid, name: 'Sunday walkers' }))).status, 200);
    assert.strictEqual((await mine(e, ann)).groups[0].name, 'Sunday walkers');
    // remove Cat: Cat no longer sees it, and a group id in the body does not let anyone outside act on it
    assert.strictEqual((await J(await as(e, robin, '/group/remove', { group: gid, member: catM.mid }))).status, 200);
    assert.strictEqual((await mine(e, cat)).groups.length, 0);
    assert.strictEqual((await J(await as(e, cat, '/group/display', { group: gid, display: 'Back' }))).status, 404);
    // Ann leaves
    assert.strictEqual((await J(await as(e, ann, '/group/leave', { group: gid }))).status, 200);
    assert.strictEqual((await mine(e, ann)).groups.length, 0);
    // delete needs confirm, then everything goes
    await as(e, ann, '/group/join', { token: tokOf((await invite(e, robin, gid)).link), display: 'Ann' });
    await invite(e, robin, gid);
    assert.strictEqual((await J(await as(e, robin, '/group/delete', { group: gid }))).d.error, 'confirm');
    assert.strictEqual((await J(await as(e, robin, '/group/delete', { group: gid, confirm: true }))).status, 200);
    for (const tb of ['groups', 'group_members', 'group_invites']) assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${tb}`).get().n, 0, tb);
    assert.strictEqual((await J(await as(e, robin, '/group/rename', { group: 'nope', name: 'x' }))).status, 400);
    assert.strictEqual((await J(await as(e, robin, '/group/remove', { group: gid, member: 'x' }))).status, 404);
  });

  await t('deleting an account deletes the groups it started and its memberships; the tidy catches the rest', async () => {
    const { e, robin, ann, gid } = await setup();
    await as(e, ann, '/group/join', { token: tokOf((await invite(e, robin, gid)).link), display: 'Ann' });
    plus(e, ann);
    const e2 = Object.assign({}, e, { GROUPS_LIVE: '1' });
    const ag = (await J(await as(e2, ann, '/group/make', { name: 'Ann\'s', display: 'Ann' }))).d.id;
    await as(e2, robin, '/group/join', { token: tokOf((await invite(e2, ann, ag)).link), display: 'Robin' });
    // Ann deletes her account (no real subscription to end: her membership row is a stand-in)
    e.DB.raw.prepare(`DELETE FROM memberships WHERE user_id = ?`).run(ann.id);
    assert.strictEqual((await J(await as(e, ann, '/auth/delete', { confirm: true }))).status, 200);
    const r = await mine(e, robin);
    assert.deepStrictEqual(r.groups.map(g => [g.name, g.members.length]), [['Saturday walkers', 1]], 'Ann\'s group gone, Ann gone from Robin\'s');
    // tidy: a member row and an invitation left behind by hand are cleared, and expired links
    e.DB.raw.prepare(`INSERT INTO group_members (mid, group_id, user_id, name, owner, joined) VALUES ('m-x', ?, 'gone', 'Ghost', 0, 0)`).run(gid);
    e.DB.raw.prepare(`INSERT INTO group_invites (hash, group_id, created, expires) VALUES ('h1', ?, 0, 1), ('h2', 'no-group', 0, 9999999999)`).run(gid);
    await W.tidy(e);
    assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM group_members`).get().n, 1);
    assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM group_invites`).get().n, 0);
    // Robin's account goes: his group and everything in it
    e.DB.raw.prepare(`DELETE FROM memberships`).run();
    assert.strictEqual((await J(await as(e, robin, '/auth/delete', { confirm: true }))).status, 200);
    for (const tb of ['groups', 'group_members', 'group_invites']) assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${tb}`).get().n, 0, tb);
  });

  await t('guessing links is throttled per account and per network; a bad token never reaches the database', async () => {
    const { e, ann, robin } = await setup();
    assert.strictEqual((await J(await as(e, ann, '/group/peek', { token: 'short' }))).d.error, 'link');
    let last;
    for (let i = 0; i < 31; i++) last = await J(await as(e, ann, '/group/peek', { token: 'B'.repeat(43) }, { ip: 77 + (i % 5) }));
    assert.strictEqual(last.status, 429, 'one account, many addresses');
    assert.strictEqual((await J(await as(e, robin, '/group/peek', { token: 'B'.repeat(43) }, { ip: 77 }))).status, 404, 'someone else on the same network is not held up');
    // one network, many accounts: a club on one Wi-Fi gets 150 an hour
    e.DB.raw.prepare(`DELETE FROM throttle`).run();
    let r;
    for (let i = 0; i < 151; i++) {
      // each account's own count is cleared every time (the biggest count, the network's, is kept)
      e.DB.raw.prepare(`DELETE FROM throttle WHERE n <= 30 AND n > 0 AND key NOT IN (SELECT key FROM throttle ORDER BY n DESC LIMIT 1)`).run();
      r = await J(await as(e, i % 2 ? ann : robin, '/group/peek', { token: 'B'.repeat(43) }, { ip: 90 }));
    }
    assert.strictEqual(r.status, 429);
  });


  // ---- row 12: shared plans, "I'm in" and shared ticks ----
  const PLAN = { cid: 'walk-yorkshire-three-peaks', date: '2027-06-19', month: '', until: '', plan_made: '2026-12-21', level: 'starter', race: '' };
  const withAnn = async (o) => { const x = await setup(o); await as(x.e, x.ann, '/group/join', { token: tokOf((await invite(x.e, x.robin, x.gid)).link), display: 'Ann' }); return x; };
  const plansOf = async (e, who, gid) => (await J(await as(e, who, '/group/plans', { group: gid }))).d;

  await t('sharing a plan: a free member can share; only the plan is kept; one per activity; others say "I\'m in"', async () => {
    const { e, robin, ann, gid } = await withAnn();
    const r = await J(await as(e, ann, '/group/share', { group: gid, plan: Object.assign({ note: 'my secret note', where: 'Leeds', with: 'trip', ticks: { a: { done: true, at: 'x' } } }, PLAN) }));
    assert.strictEqual(r.status, 200, 'Ann has no Plus and shares all the same');
    const row = e.DB.raw.prepare(`SELECT plan FROM group_plans`).get();
    assert.deepStrictEqual(JSON.parse(row.plan), PLAN, 'only the plan itself: no note, place, trip or ticks');
    let d = await plansOf(e, robin, gid);
    assert.strictEqual(d.plans.length, 1);
    const p = d.plans[0];
    assert.deepStrictEqual([p.by, p.mine, p.can_stop, p.in, p.me_in], ['Ann', false, true, ['Ann'], false], 'the owner may stop it; the sharer is in');
    assert.ok(d.open && !JSON.stringify(d).includes('@') && !JSON.stringify(d).includes(ann.id) && !JSON.stringify(d).includes(robin.id));
    // Robin cannot share the same activity again: he says "I'm in"
    assert.strictEqual((await J(await as(e, robin, '/group/share', { group: gid, plan: PLAN }))).d.error, 'shared');
    assert.strictEqual((await J(await as(e, robin, '/group/in', { group: gid, plan: p.pid, on: true }))).status, 200);
    assert.strictEqual((await J(await as(e, robin, '/group/in', { group: gid, plan: p.pid, on: true }))).status, 200, 'twice is the same');
    d = await plansOf(e, ann, gid);
    assert.deepStrictEqual([d.plans[0].in, d.plans[0].mine, d.plans[0].me_in], [['Ann', 'Robin'], true, true]);
    assert.strictEqual((await J(await as(e, robin, '/group/in', { group: gid, plan: p.pid, on: false }))).status, 200);
    assert.deepStrictEqual((await plansOf(e, ann, gid)).plans[0].in, ['Ann']);
    // bad plans and bad requests
    for (const bad of [null, {}, { cid: 'x-own', date: '2027-01-01', plan_made: '2026-12-21' }, { cid: 'A b', date: '2027-01-01', plan_made: '2026-12-21' }, { cid: 'a', date: '2027-01-01' }, { cid: 'a', plan_made: '2026-12-21' }, 'a'])
      assert.strictEqual((await J(await as(e, ann, '/group/share', { group: gid, plan: bad }))).status, 400, JSON.stringify(bad));
    assert.strictEqual((await J(await as(e, ann, '/group/in', { group: gid, plan: p.pid, on: 'yes' }))).status, 400);
    assert.strictEqual((await J(await as(e, ann, '/group/in', { group: gid, plan: '00000000-0000-4000-8000-000000000000', on: true }))).d.error, 'gone');
    assert.ok((await J(await as(e, ann, '/group/share', { group: gid, plan: PLAN }))).d.same, 'the sharer pressing twice is not told someone else shared it');
    // someone outside the group sees and changes nothing
    const cat = await signIn(e, 'cat@example.com');
    assert.strictEqual((await J(await as(e, cat, '/group/plans', { group: gid }))).status, 404);
    for (const [r, b] of [['/group/share', { plan: PLAN }], ['/group/in', { plan: p.pid, on: true }], ['/group/tick', { plan: p.pid, step: 'day', done: true }], ['/group/unshare', { plan: p.pid }]])
      assert.strictEqual((await J(await as(e, cat, r, Object.assign({ group: gid }, b)))).status, 404, r);
    // a plan id from another group does not reach this one
    const { e: e2 } = { e };
    plus(e, cat);
    const cg = (await J(await as(Object.assign({}, e2, { GROUPS_LIVE: '1' }), cat, '/group/make', { name: 'Cat\'s', display: 'Cat' }))).d.id;
    assert.strictEqual((await J(await as(Object.assign({}, e2, { GROUPS_LIVE: '1' }), cat, '/group/tick', { group: cg, plan: p.pid, step: 'day', done: true }))).status, 404);
  });

  await t('shared ticks: anyone in the group, newest per step wins, named; the cap per plan', async () => {
    const { e, robin, ann, gid } = await withAnn();
    const pid = (await J(await as(e, ann, '/group/share', { group: gid, plan: PLAN }))).d.pid;
    assert.strictEqual((await J(await as(e, robin, '/group/tick', { group: gid, plan: pid, step: 'book-1', done: true }))).status, 200);
    assert.strictEqual((await J(await as(e, ann, '/group/tick', { group: gid, plan: pid, step: 'learn-2', done: true }))).status, 200);
    let tk = (await plansOf(e, ann, gid)).plans[0].ticks;
    assert.deepStrictEqual([tk['book-1'].done, tk['book-1'].by, tk['learn-2'].by], [true, 'Robin', 'Ann'], 'both ticks kept, each with a name');
    await new Promise(r => setTimeout(r, 3));
    assert.strictEqual((await J(await as(e, ann, '/group/tick', { group: gid, plan: pid, step: 'book-1', done: false }))).status, 200);
    tk = (await plansOf(e, robin, gid)).plans[0].ticks;
    assert.deepStrictEqual([tk['book-1'].done, tk['book-1'].by], [false, 'Ann'], 'the later press wins');
    // an older time never overwrites a newer one (the same rule as list-store mergeMarks)
    e.DB.raw.prepare(`UPDATE group_plan_ticks SET at = '2999-01-01T00:00:00.000Z' WHERE step = 'learn-2'`).run();
    const nr = await J(await as(e, robin, '/group/tick', { group: gid, plan: pid, step: 'learn-2', done: false }));
    assert.deepStrictEqual([nr.status, nr.d.done, nr.d.newer], [200, true, true], 'told what stands, not "full"');
    assert.strictEqual((await plansOf(e, robin, gid)).plans[0].ticks['learn-2'].done, true);
    for (const bad of ['', 'A', 'x'.repeat(41), 5, '<b>']) assert.strictEqual((await J(await as(e, ann, '/group/tick', { group: gid, plan: pid, step: bad, done: true }))).status, 400);
    assert.strictEqual((await J(await as(e, ann, '/group/tick', { group: gid, plan: pid, step: 'day', done: 1 }))).status, 400);
    // the cap: up to MAX_STEPS different steps; ticking one already there still works
    const L = require('../static/list-store.js');
    const ins = e.DB.raw.prepare(`INSERT INTO group_plan_ticks (pid, step, done, at, mid) VALUES (?, ?, 1, '2026-01-01T00:00:00.000Z', '')`);
    for (let i = 0; i < L.MAX_STEPS - 2; i++) ins.run(pid, 's-' + i);
    assert.strictEqual((await J(await as(e, ann, '/group/tick', { group: gid, plan: pid, step: 'one-more', done: true }))).d.error, 'full ticks');
    assert.strictEqual((await J(await as(e, ann, '/group/tick', { group: gid, plan: pid, step: 'book-1', done: true }))).status, 200);
  });

  await t('changing the shared plan\'s day starts its ticks and others\' "I\'m in" again; only the sharer can; stop sharing', async () => {
    const { e, robin, ann, gid } = await withAnn();
    const pid = (await J(await as(e, ann, '/group/share', { group: gid, plan: PLAN }))).d.pid;
    await as(e, robin, '/group/in', { group: gid, plan: pid, on: true });
    await as(e, robin, '/group/tick', { group: gid, plan: pid, step: 'book-1', done: true });
    assert.ok((await J(await as(e, ann, '/group/share', { group: gid, plan: PLAN }))).d.same, 'the same plan again changes nothing');
    const r = await J(await as(e, ann, '/group/share', { group: gid, plan: Object.assign({}, PLAN, { date: '2027-07-17' }) }));
    assert.ok(r.d.updated && r.d.fresh && r.d.pid === pid);
    const p = (await plansOf(e, robin, gid)).plans[0];
    assert.deepStrictEqual([p.plan.date, p.in, Object.keys(p.ticks).length], ['2027-07-17', ['Ann'], 0]);
    // a member who did not share it cannot stop it; the sharer and the owner can
    const cat = await signIn(e, 'cat@example.com');
    await as(e, cat, '/group/join', { token: tokOf((await invite(e, robin, gid)).link), display: 'Cat' }, { ip: 9 });
    assert.strictEqual((await J(await as(e, cat, '/group/unshare', { group: gid, plan: pid }))).d.error, 'owner');
    assert.strictEqual((await J(await as(e, robin, '/group/unshare', { group: gid, plan: pid }))).status, 200);
    for (const tb of ['group_plans', 'group_plan_in', 'group_plan_ticks']) assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${tb}`).get().n, 0, tb);
  });

  await t('up to MAX_PLANS shared plans in a group; a closed trial keeps them readable and unchangeable', async () => {
    const { e, robin, ann, gid } = await withAnn();
    for (let i = 0; i < G.MAX_PLANS; i++) assert.strictEqual((await J(await as(e, i % 2 ? ann : robin, '/group/share', { group: gid, plan: Object.assign({}, PLAN, { cid: 'act-' + i }) }))).status, 200);
    assert.strictEqual((await J(await as(e, ann, '/group/share', { group: gid, plan: Object.assign({}, PLAN, { cid: 'one-more' }) }))).d.error, 'full plans');
    const closed = Object.assign({}, e, { REMINDERS_TRY_TO: ' ' });
    const d = await plansOf(closed, ann, gid);
    assert.ok(d.plans.length === G.MAX_PLANS && d.open === false, 'still readable');
    const pid = d.plans[0].pid;
    for (const [r, b] of [['/group/share', { plan: Object.assign({}, PLAN, { cid: 'z' }) }], ['/group/in', { plan: pid, on: true }], ['/group/tick', { plan: pid, step: 'day', done: true }]])
      assert.strictEqual((await J(await as(closed, robin, r, Object.assign({ group: gid }, b)))).d.error, 'not open', r);
    // taking things back is always allowed (review)
    assert.strictEqual((await J(await as(closed, robin, '/group/in', { group: gid, plan: pid, on: false }))).status, 200);
    assert.strictEqual((await J(await as(closed, robin, '/group/unshare', { group: gid, plan: pid }))).status, 200);
  });

  await t('leaving, removal, group and account deletion take shared plans with them; ticks on others\' plans stay without a name', async () => {
    const { e, robin, ann, gid } = await withAnn();
    const rp = (await J(await as(e, robin, '/group/share', { group: gid, plan: PLAN }))).d.pid;
    await as(e, ann, '/group/share', { group: gid, plan: Object.assign({}, PLAN, { cid: 'anns-thing' }) });
    await as(e, ann, '/group/in', { group: gid, plan: rp, on: true });
    await as(e, ann, '/group/tick', { group: gid, plan: rp, step: 'book-1', done: true });
    assert.strictEqual((await J(await as(e, ann, '/group/leave', { group: gid }))).status, 200);
    let d = await plansOf(e, robin, gid);
    assert.deepStrictEqual(d.plans.map(p => p.plan.cid), [PLAN.cid], 'Ann\'s shared plan went with her');
    assert.deepStrictEqual([d.plans[0].in, d.plans[0].ticks['book-1'].done, d.plans[0].ticks['book-1'].by], [['Robin'], true, ''], 'her tick stays, nameless');
    assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM group_plan_ticks WHERE mid <> ''`).get().n, 0);
    // removal works the same way
    const bea = await signIn(e, 'bea@example.com');
    await as(e, bea, '/group/join', { token: tokOf((await invite(e, robin, gid)).link), display: 'Bea' }, { ip: 8 });
    await as(e, bea, '/group/share', { group: gid, plan: Object.assign({}, PLAN, { cid: 'beas-thing' }) });
    const beaM = (await mine(e, robin)).groups[0].members.find(m => m.name === 'Bea');
    await as(e, robin, '/group/remove', { group: gid, member: beaM.mid });
    assert.deepStrictEqual((await plansOf(e, robin, gid)).plans.map(p => p.plan.cid), [PLAN.cid]);
    // Bea's account goes while she is in a group: her shared plan goes too
    await as(e, bea, '/group/join', { token: tokOf((await invite(e, robin, gid)).link), display: 'Bea' }, { ip: 8 });
    await as(e, bea, '/group/share', { group: gid, plan: Object.assign({}, PLAN, { cid: 'beas-thing' }) });
    assert.strictEqual((await J(await as(e, bea, '/auth/delete', { confirm: true }))).status, 200);
    assert.deepStrictEqual((await plansOf(e, robin, gid)).plans.map(p => p.plan.cid), [PLAN.cid]);
    // tidy: rows left behind by hand go
    e.DB.raw.prepare(`INSERT INTO group_plans (pid, group_id, mid, cid, plan, created, updated) VALUES ('p-x', ?, 'gone', 'c', '{}', 0, 0)`).run(gid);
    e.DB.raw.prepare(`INSERT INTO group_plan_in (pid, mid, at) VALUES ('p-y', 'gone', 0)`).run();
    e.DB.raw.prepare(`INSERT INTO group_plan_ticks (pid, step, done, at, mid) VALUES ('p-y', 's', 1, 'x', 'gone'), (?, 's2', 1, 'x', 'gone')`).run(rp);
    await W.tidy(e);
    assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM group_plans`).get().n, 1);
    assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM group_plan_in`).get().n, 1);
    assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM group_plan_ticks WHERE mid = 'gone' OR pid = 'p-y'`).get().n, 0);
    // the group goes: everything in it
    assert.strictEqual((await J(await as(e, robin, '/group/delete', { group: gid, confirm: true }))).status, 200);
    for (const tb of ['group_plans', 'group_plan_in', 'group_plan_ticks']) assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${tb}`).get().n, 0, tb);
  });

  await t('changes to shared plans are throttled per account', async () => {
    const { e, robin, gid } = await withAnn();
    const pid = (await J(await as(e, robin, '/group/share', { group: gid, plan: PLAN }))).d.pid;
    let r;
    for (let i = 0; i < 300; i++) r = await J(await as(e, robin, '/group/tick', { group: gid, plan: pid, step: 'day', done: !!(i % 2) }));
    assert.strictEqual(r.status, 429);
    assert.strictEqual((await J(await as(e, robin, '/group/plans', { group: gid }))).status, 200, 'reading is not held up');
  });

  await t('messages: members only, plain text, newest page, new-message count, about a plan', async () => {
    const { e, robin, ann, gid } = await withAnn();
    const bob = await signIn(e, 'bob@example.com');
    const say = (who, text, plan) => as(e, who, '/group/say', { group: gid, text, ...(plan ? { plan } : {}) }).then(J);
    const talk = (who, o = {}) => as(e, who, '/group/talk', { group: gid, ...o }).then(J);
    assert.strictEqual((await say(bob, 'hi')).status, 404, 'not a member'); assert.strictEqual((await talk(bob)).status, 404);
    for (const bad of ['', '  \n ', 'x'.repeat(G.TEXT_MAX + 1), 4, null, ['a']]) assert.strictEqual((await say(ann, bad)).status, 400);
    assert.strictEqual((await say(ann, 'Shall we go\r\non Saturday? <b>\u202e')).status, 200);
    let d = (await talk(robin)).d;
    assert.strictEqual(d.messages.length, 1); assert.strictEqual(d.messages[0].text, 'Shall we go\non Saturday? <b>');
    assert.ok(!JSON.stringify(d).includes('@') && !JSON.stringify(d).includes(ann.id), 'no email address or account id');
    assert.ok(d.messages[0].can_delete && !d.messages[0].you, 'the owner may delete it');
    await say(ann, 'And bring cake');
    assert.strictEqual((await mine(e, robin)).groups[0].fresh, 1); assert.strictEqual((await me(e, robin)).groups.fresh, 1);
    assert.strictEqual((await mine(e, ann)).groups[0].fresh, 0, 'my own are not new');
    d = (await talk(robin, { after: d.messages[0].n })).d; assert.deepStrictEqual(d.messages.map(m => m.text), ['And bring cake']);
    assert.strictEqual((await me(e, robin)).groups.fresh, undefined, 'seen');
    const pid = (await J(await as(e, robin, '/group/share', { group: gid, plan: PLAN }))).d.pid;
    assert.strictEqual((await say(ann, 'I can book', pid)).status, 200);
    assert.strictEqual((await say(ann, 'x', '00000000-0000-4000-8000-000000000000')).d.error, 'gone');
    assert.strictEqual((await talk(ann)).d.messages.pop().plan, pid);
    await as(e, robin, '/group/unshare', { group: gid, plan: pid });
    assert.strictEqual((await talk(ann)).d.messages.pop().plan, '', 'the message stays when the plan is no longer shared');
  });

  await t('messages: pages forwards and back, the oldest go first, deletions reach other phones, throttled', async () => {
    const { e, robin, ann, gid } = await withAnn();
    const mid = e.DB.raw.prepare(`SELECT mid FROM group_members WHERE user_id = ?`).get(ann.id).mid;
    const ins = e.DB.raw.prepare(`INSERT INTO group_messages (id, group_id, mid, text, at) VALUES (?, ?, ?, ?, 1)`);
    for (let i = 0; i < G.MAX_TALK + 3; i++) ins.run(crypto.randomUUID(), gid, mid, 'm' + i);
    assert.strictEqual((await J(await as(e, ann, '/group/say', { group: gid, text: 'last' }))).status, 200);
    assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM group_messages`).get().n, G.MAX_TALK);
    const p1 = (await J(await as(e, robin, '/group/talk', { group: gid }))).d;
    assert.ok(p1.more && p1.messages.length === 50 && p1.messages[49].text === 'last');
    const p0 = (await J(await as(e, robin, '/group/talk', { group: gid, before: p1.messages[0].n }))).d;
    assert.strictEqual(p0.messages[49].n, p1.messages[0].n - 1);
    const gone = p1.messages[10].id;
    await as(e, robin, '/group/unsay', { group: gid, id: gone });
    const d = (await J(await as(e, ann, '/group/talk', { group: gid, after: p1.messages[49].n, from: p1.messages[0].n }))).d;
    assert.ok(!d.ids.includes(gone) && d.ids.length === 49);
    let r; for (let i = 0; i < 60; i++) r = await J(await as(e, ann, '/group/say', { group: gid, text: 't' })); assert.strictEqual(r.status, 429);
  });

  await t('messages: delete, report and block; leaving takes your messages; the closed gate still lets you withdraw', async () => {
    const { e, robin, ann, gid } = await withAnn();
    const id1 = (await J(await as(e, ann, '/group/say', { group: gid, text: 'unkind thing' }))).d.id;
    const id2 = (await J(await as(e, robin, '/group/say', { group: gid, text: 'hello' }))).d.id;
    assert.strictEqual((await J(await as(e, ann, '/group/unsay', { group: gid, id: id2 }))).status, 403, "not someone else's");
    assert.strictEqual((await J(await as(e, ann, '/group/report', { group: gid, id: id1 }))).d.error, 'own');
    e.REMIND_FROM = 'DDR <plans@x>'; e.REMIND_REPLY = 'hello@x';
    assert.strictEqual((await J(await as(e, robin, '/group/report', { group: gid, id: id1, reason: 'unkind' }))).d.already, false);
    assert.strictEqual((await J(await as(e, robin, '/group/report', { group: gid, id: id1, reason: 'unkind' }))).d.already, true);
    assert.strictEqual(mails.length, 1); assert.ok(mails[0].text.includes('unkind thing') && !mails[0].text.includes('example.com') && mails[0].to[0] === 'hello@x'); mails.length = 0;
    const amid = (await mine(e, robin)).groups[0].members.find(m => !m.you).mid;
    assert.strictEqual((await J(await as(e, robin, '/group/block', { group: gid, member: amid, on: true }))).status, 200);
    let d = (await J(await as(e, robin, '/group/talk', { group: gid }))).d;
    assert.deepStrictEqual([d.messages.map(m => m.text), d.blocked], [['hello'], [amid]]);
    await as(e, ann, '/group/say', { group: gid, text: 'again' }); assert.strictEqual((await mine(e, robin)).groups[0].fresh, 0, 'blocked: not counted');
    await as(e, robin, '/group/block', { group: gid, member: amid, on: false });
    assert.strictEqual((await J(await as(e, robin, '/group/talk', { group: gid }))).d.messages.length, 3);
    e.REMINDERS_TRY_TO = '';   // the trial closes
    assert.strictEqual((await J(await as(e, ann, '/group/say', { group: gid, text: 'x' }))).d.error, 'not open');
    assert.strictEqual((await J(await as(e, ann, '/group/unsay', { group: gid, id: id1 }))).status, 200);
    await as(e, ann, '/group/leave', { group: gid });
    d = (await J(await as(e, robin, '/group/talk', { group: gid }))).d; assert.deepStrictEqual(d.messages.map(m => m.text), ['hello']);
    assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM group_reports`).get().n, 1, 'deleting does not undo a report');
    e.DB.raw.prepare(`UPDATE group_reports SET at = 1`).run(); await W.tidy(e);
    assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM group_reports`).get().n, 0);
    await as(e, robin, '/group/delete', { group: gid, confirm: true });
    assert.strictEqual(e.DB.raw.prepare(`SELECT COUNT(*) AS n FROM group_messages`).get().n, 0);
  });

  await t('cleanText(): line breaks kept, direction marks and controls out, family emoji whole', () => {
    assert.strictEqual(G.cleanText('a\n\n\n\nb \t c\u0007'), 'a\n\nb c');
    assert.strictEqual(G.cleanText('👩‍👧 hi'), '👩‍👧 hi'); assert.strictEqual(G.cleanText('a\u200db'), 'a b');
  });

  await t('cleanName(): one line, no control or direction characters, length in characters', () => {
    assert.strictEqual(G.cleanName('  a\r\n b  ', 10), 'a b');
    assert.strictEqual(G.cleanName('\u2066x\u2069', 10), 'x');
    assert.strictEqual(G.cleanName('😀'.repeat(40), 40), '😀'.repeat(40), 'emoji count as one each');
    assert.strictEqual(G.cleanName('😀'.repeat(41), 40), null);
    assert.strictEqual(G.cleanName('<b>', 10), '<b>', 'kept as text: the page shows it with textContent');
    assert.strictEqual(G.cleanName('A\u200bnn\u00ad\ufeff\u061c', 10), 'A nn', 'zero-width, soft hyphen, BOM, Arabic letter mark (review)');
  });

  console.log(`\n${n} group tests passed`);
})().catch(e => { console.error(e); process.exit(1); });

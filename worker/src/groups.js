// §6x rows 11-14, row 11 (21 Dec 2026): Plan together, groups and invitations (Robin, 17 Dec 2026: "a collaboration chat
// so people can plan together and share content"). This row is the groups themselves: start one, invite people by a
// single-use link, join, leave, remove, rename, delete. Shared plans and the chat are the next rows; nothing is shared yet.
//
// Rules (RUNBOOK §6x): starting a group, and making invitation links, needs Planner Plus (the calendar feed's rule,
// feed.js → feedOk). Joining needs only a free account (sign-in by emailed link) and a link from the owner. Up to 12
// people in a group, counting unused invitations. Invitation-only, never public or searchable; we never email anyone:
// the owner copies the link and sends it themselves. Members see each other only by the name each chose for the group,
// never an email address or account id. Any member can leave; the owner can remove people and delete the group.
//
// Nothing personal in any URL: an invitation link carries a random 43-character token after "#" (browsers never send
// that part to a server); the groups page takes it out of the address at once and posts it here. Only its SHA-256 hash
// is kept, and it is deleted when used.
//
// The gate (as with reminders, rows 8-9): until Robin has tried it, only the trial addresses (the Worker secret
// REMINDERS_TRY_TO) may start groups. GROUPS_LIVE = "1" (set by the deploy from the repository variable PLUS_GROUPS=live)
// opens it to every Planner Plus member. A link made during the trial works for whoever it is sent to.
//
// Row 12 (21 Dec 2026): shared plans. Any member can share one of their saved plans with the group (a copy of the plan's
// identity only: static/list-store.js → sharedPlan(), cleaned here by the same code), say "I'm in" to any shared plan,
// and tick its steps; ticks are the group's own, newest per step wins (list-store.js → mergeMarks()'s rule, done here in
// one statement per step). One shared plan per activity in a group, up to MAX_PLANS. While the trial gate is closed for
// the group's owner, everything stays readable and nothing can be changed (as links stop working then).
import * as Feed from './feed.js';
import { tryList } from './remind.js';
import DDRList from '../../static/list-store.js';

export const MAX_PEOPLE = 12;          // members plus unused invitations
export const MAX_OWN = 5;              // groups one account can start
export const MAX_IN = 20;              // groups one account can be in
export const INVITE_DAYS = 14;
export const MAX_PLANS = 30;          // shared plans in one group
const NAME_MAX = 60, DISPLAY_MAX = 40;
const LIMIT_PLAN_HOUR = 300;           // shares, "I'm in" and ticks per account per hour
const LIMIT_READ_HOUR = 600;           // looks at a group's shared plans per account per hour (review)
const LIMIT_EDIT_HOUR = 60, LIMIT_INVITE_HOUR = 20, LIMIT_JOIN_HOUR = 30, LIMIT_JOIN_NET_HOUR = 150;   // looks at links: per account, and per network (a club on one Wi-Fi: review)
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const now = () => Math.floor(Date.now() / 1000);

async function sha256(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
// one line of plain text: no control characters, line or paragraph breaks, or bidi overrides; spaces squeezed
export function cleanName(v, max) {
  if (typeof v !== 'string') return null;
  // review: every control and format character (\p{Cf}: zero-width, soft hyphen, direction marks and overrides, BOM)
  const s = v.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return s && [...s].length <= max ? s : null;
}

// May this account start groups? The trial or live gate, then Planner Plus.
export function gateOpen(env, email) { return env.GROUPS_LIVE === '1' || tryList(env).includes(String(email || '').toLowerCase()); }
async function mayStart(env, s) { return gateOpen(env, s.email) && (await Feed.feedOk(env, s.id)); }

// /auth/me → groups: { open: may start one now, trial: the gate is open for this address, n: groups this account is in }
export async function state(env, s) {
  const n = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM group_members WHERE user_id = ?`).bind(s.id).first()).n;
  const trial = gateOpen(env, s.email);
  return { open: trial && (await Feed.feedOk(env, s.id)), trial, n };
}

// the caller's membership of a group, or null
const myRow = (env, s, gid) => env.DB.prepare(`SELECT m.mid, m.owner, g.name, g.owner_id FROM group_members m JOIN groups g ON g.id = m.group_id WHERE m.group_id = ? AND m.user_id = ?`).bind(gid, s.id).first();
const people = async (env, gid) => {
  const r = await env.DB.prepare(`SELECT (SELECT COUNT(*) FROM group_members WHERE group_id = ?1) + (SELECT COUNT(*) FROM group_invites WHERE group_id = ?1 AND expires > ?2) AS n`).bind(gid, now()).first();
  return r ? r.n : 0;
};

// POST /group/mine {}: every group this account is in, with its members by their group names (never emails or ids)
async function mine(env, s, h) {
  const gs = (await env.DB.prepare(`SELECT g.id, g.name, g.created, m.mid, m.owner FROM group_members m JOIN groups g ON g.id = m.group_id WHERE m.user_id = ? ORDER BY g.created`).bind(s.id).all()).results || [];
  const out = [];
  for (const g of gs) {
    const ms = (await env.DB.prepare(`SELECT mid, name, owner, joined FROM group_members WHERE group_id = ? ORDER BY owner DESC, joined, mid`).bind(g.id).all()).results || [];
    const row = { id: g.id, name: g.name, owner: !!g.owner, me: g.mid, members: ms.map(m => ({ mid: m.mid, name: m.name, owner: !!m.owner, you: m.mid === g.mid })) };
    if (g.owner) {
      const inv = await env.DB.prepare(`SELECT COUNT(*) AS n, MIN(expires) AS first FROM group_invites WHERE group_id = ? AND expires > ?`).bind(g.id, now()).first();
      row.invites = inv.n; row.invites_until = inv.n ? inv.first : null;
      row.room = Math.max(0, MAX_PEOPLE - ms.length - inv.n);
    }
    out.push(row);
  }
  return h.json(env, { ok: true, groups: out, ...(await state(env, s)) });
}

// POST /group/make {name, display}
async function make(env, s, body, h) {
  const name = cleanName(body.name, NAME_MAX), display = cleanName(body.display, DISPLAY_MAX);
  if (!name) return h.json(env, { error: 'name' }, 400);
  if (!display) return h.json(env, { error: 'display' }, 400);
  if (!gateOpen(env, s.email)) return h.json(env, { error: 'not open' }, 403);
  if (!(await Feed.feedOk(env, s.id))) return h.json(env, { error: 'plus' }, 403);
  if (await h.over(env, 'gedit', s.id, LIMIT_EDIT_HOUR)) return h.json(env, { error: 'slow down' }, 429);
  const own = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM groups WHERE owner_id = ?`).bind(s.id).first()).n;
  if (own >= MAX_OWN) return h.json(env, { error: 'too many' }, 409);
  const inn = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM group_members WHERE user_id = ?`).bind(s.id).first()).n;
  if (inn >= MAX_IN) return h.json(env, { error: 'too many' }, 409);
  const id = crypto.randomUUID(), mid = crypto.randomUUID(), t = now();
  // written only while the account exists (a request racing an account deletion leaves nothing behind)
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO groups (id, name, owner_id, created) SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?3)
      AND (SELECT COUNT(*) FROM groups WHERE owner_id = ?3) < ?5 AND (SELECT COUNT(*) FROM group_members WHERE user_id = ?3) < ?6`).bind(id, name, s.id, t, MAX_OWN, MAX_IN),
    env.DB.prepare(`INSERT INTO group_members (mid, group_id, user_id, name, owner, joined) SELECT ?, ?, ?, ?, 1, ? WHERE EXISTS (SELECT 1 FROM groups WHERE id = ?)`).bind(mid, id, s.id, display, t, id),
  ]);
  if (!(await myRow(env, s, id))) {
    if (!(await env.DB.prepare(`SELECT 1 AS x FROM users WHERE id = ?`).bind(s.id).first())) return h.json(env, { error: 'signed out' }, 401);
    return h.json(env, { error: 'too many' }, 409);   // another request filled the last place a moment ago
  }
  return h.json(env, { ok: true, id });
}

// POST /group/invite {group}: a new single-use link (owner only, Plus and the gate as for starting a group)
async function invite(env, s, body, h) {
  const gid = String(body.group || '');
  if (!ID.test(gid)) return h.json(env, { error: 'group' }, 400);
  const me = await myRow(env, s, gid);
  if (!me) return h.json(env, { error: 'group' }, 404);
  if (!me.owner) return h.json(env, { error: 'owner' }, 403);
  if (!(await mayStart(env, s))) return h.json(env, { error: gateOpen(env, s.email) ? 'plus' : 'not open' }, 403);
  if (await h.over(env, 'ginvite', s.id, LIMIT_INVITE_HOUR)) return h.json(env, { error: 'slow down' }, 429);
  if ((await people(env, gid)) >= MAX_PEOPLE) return h.json(env, { error: 'full' }, 409);
  const tok = h.randomToken(), t = now(), expires = t + INVITE_DAYS * 86400;
  // the count is checked again in the same statement, so links made at the same moment cannot pass MAX_PEOPLE (review)
  const ins = await env.DB.prepare(`INSERT INTO group_invites (hash, group_id, created, expires) SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM groups WHERE id = ?2)
      AND (SELECT COUNT(*) FROM group_members WHERE group_id = ?2) + (SELECT COUNT(*) FROM group_invites WHERE group_id = ?2 AND expires > ?3) < ?5 RETURNING hash`)
    .bind(await sha256(tok), gid, t, expires, MAX_PEOPLE).first();
  if (!ins) return h.json(env, { error: 'full' }, 409);
  return h.json(env, { ok: true, link: `${env.SITE_ORIGIN}/groups/#i=${tok}`, expires });
}

// an invitation by its token: { hash, group, name, by, n } or an error word
async function lookInvite(env, req, s, tok, h) {
  if (!TOKEN.test(String(tok || ''))) return { error: 'link' };
  if (await h.over(env, 'gjoin', s.id, LIMIT_JOIN_HOUR)) return { error: 'slow down', status: 429 };
  if (await h.over(env, 'gjoinnet', h.netKey(req.headers.get('cf-connecting-ip')), LIMIT_JOIN_NET_HOUR)) return { error: 'slow down', status: 429 };
  const hash = await sha256(tok);
  const inv = await env.DB.prepare(`SELECT i.group_id, g.name, g.owner_id FROM group_invites i JOIN groups g ON g.id = i.group_id WHERE i.hash = ? AND i.expires > ?`).bind(hash, now()).first();
  if (!inv) return { error: 'link' };
  // the gate is checked against the owner again: if Robin closes the trial, links made during it stop working
  const owner = await env.DB.prepare(`SELECT email FROM users WHERE id = ?`).bind(inv.owner_id).first();
  if (!owner || !gateOpen(env, owner.email)) return { error: 'link' };
  const by = await env.DB.prepare(`SELECT name FROM group_members WHERE group_id = ? AND owner = 1`).bind(inv.group_id).first();
  const n = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?`).bind(inv.group_id).first()).n;
  const already = !!(await env.DB.prepare(`SELECT 1 AS x FROM group_members WHERE group_id = ? AND user_id = ?`).bind(inv.group_id, s.id).first());
  return { hash, group: inv.group_id, name: inv.name, by: by ? by.name : '', n, already };
}

// POST /group/peek {token}: what the link is for, before joining (nothing is spent)
async function peek(env, req, s, body, h) {
  const v = await lookInvite(env, req, s, body.token, h);
  if (v.error) return h.json(env, { error: v.error }, v.status || 404);
  return h.json(env, { ok: true, name: v.name, by: v.by, n: v.n, already: v.already, ...(v.already ? { id: v.group } : {}) });
}

// POST /group/join {token, display}: spend the link and join. Any signed-in account (a free one is enough).
async function join(env, req, s, body, h) {
  const display = cleanName(body.display, DISPLAY_MAX);
  if (!display) return h.json(env, { error: 'display' }, 400);
  const v = await lookInvite(env, req, s, body.token, h);
  if (v.error) return h.json(env, { error: v.error }, v.status || 404);
  if (v.already) return h.json(env, { ok: true, id: v.group, already: true });   // the link stays unused for someone else
  const inn = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM group_members WHERE user_id = ?`).bind(s.id).first()).n;
  if (inn >= MAX_IN) return h.json(env, { error: 'too many' }, 409);
  // spend the link in one statement, so two people (or two tabs) cannot both use it
  const spent = await env.DB.prepare(`DELETE FROM group_invites WHERE hash = ? AND expires > ? RETURNING group_id, created, expires`).bind(v.hash, now()).first();
  if (!spent) return h.json(env, { error: 'link' }, 404);
  const mid = crypto.randomUUID();
  // the link held a place, so there is room; the count is checked again in the same statement all the same
  const r = await env.DB.prepare(`INSERT INTO group_members (mid, group_id, user_id, name, owner, joined)
      SELECT ?, ?, ?, ?, 0, ? WHERE EXISTS (SELECT 1 FROM groups WHERE id = ?) AND EXISTS (SELECT 1 FROM users WHERE id = ?)
        AND (SELECT COUNT(*) FROM group_members WHERE group_id = ?) < ? AND (SELECT COUNT(*) FROM group_members WHERE user_id = ?) < ?
      ON CONFLICT DO NOTHING RETURNING mid`).bind(mid, v.group, s.id, display, now(), v.group, s.id, v.group, MAX_PEOPLE, s.id, MAX_IN).first();
  if (!r) {
    // not added (full, or the group was deleted a moment ago): give the link back if the group is still there
    await env.DB.prepare(`INSERT INTO group_invites (hash, group_id, created, expires) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM groups WHERE id = ?) ON CONFLICT DO NOTHING`)
      .bind(v.hash, v.group, spent.created, spent.expires, v.group).run();
    if (await env.DB.prepare(`SELECT 1 AS x FROM group_members WHERE group_id = ? AND user_id = ?`).bind(v.group, s.id).first()) return h.json(env, { ok: true, id: v.group, already: true });
    const inn2 = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM group_members WHERE user_id = ?`).bind(s.id).first()).n;
    return h.json(env, { error: inn2 >= MAX_IN ? 'too many' : 'full' }, 409);
  }
  return h.json(env, { ok: true, id: v.group });
}

// the owner's changes, and a member's own: {group, ...}
async function edit(env, s, route, body, h) {
  const gid = String(body.group || '');
  if (!ID.test(gid)) return h.json(env, { error: 'group' }, 400);
  if (await h.over(env, 'gedit', s.id, LIMIT_EDIT_HOUR)) return h.json(env, { error: 'slow down' }, 429);
  const me = await myRow(env, s, gid);
  if (!me) return h.json(env, { error: 'group' }, 404);
  if (route === '/group/display') {   // my own name in this group
    const display = cleanName(body.display, DISPLAY_MAX);
    if (!display) return h.json(env, { error: 'display' }, 400);
    await env.DB.prepare(`UPDATE group_members SET name = ? WHERE mid = ? AND user_id = ?`).bind(display, me.mid, s.id).run();
    return h.json(env, { ok: true });
  }
  if (route === '/group/leave') {
    // the owner deletes the group instead (handing it over is not built: decision, row 11)
    if (me.owner) return h.json(env, { error: 'owner' }, 409);
    await env.DB.batch([
      ...membersGone(env, `SELECT mid FROM group_members WHERE mid = ? AND user_id = ? AND owner = 0`, [me.mid, s.id]),
      env.DB.prepare(`DELETE FROM group_members WHERE mid = ? AND user_id = ? AND owner = 0`).bind(me.mid, s.id),
    ]);
    return h.json(env, { ok: true });
  }
  if (!me.owner) return h.json(env, { error: 'owner' }, 403);
  if (route === '/group/rename') {
    const name = cleanName(body.name, NAME_MAX);
    if (!name) return h.json(env, { error: 'name' }, 400);
    await env.DB.prepare(`UPDATE groups SET name = ? WHERE id = ? AND owner_id = ?`).bind(name, gid, s.id).run();
    return h.json(env, { ok: true });
  }
  if (route === '/group/remove') {
    const mid = String(body.member || '');
    if (!ID.test(mid)) return h.json(env, { error: 'member' }, 400);
    if (!(await env.DB.prepare(`SELECT 1 AS x FROM group_members WHERE mid = ? AND group_id = ? AND owner = 0`).bind(mid, gid).first())) return h.json(env, { error: 'member' }, 404);
    await env.DB.batch([
      ...membersGone(env, `SELECT mid FROM group_members WHERE mid = ? AND group_id = ? AND owner = 0`, [mid, gid]),
      env.DB.prepare(`DELETE FROM group_members WHERE mid = ? AND group_id = ? AND owner = 0`).bind(mid, gid),
    ]);
    return h.json(env, { ok: true });
  }
  if (route === '/group/uninvite') {   // every unused link for this group stops working
    await env.DB.prepare(`DELETE FROM group_invites WHERE group_id = ?`).bind(gid).run();
    return h.json(env, { ok: true });
  }
  if (route === '/group/delete') {
    if (body.confirm !== true) return h.json(env, { error: 'confirm' }, 400);
    await env.DB.batch(dropGroups(env, `SELECT id FROM groups WHERE id = ? AND owner_id = ?`, [gid, s.id]));
    return h.json(env, { ok: true });
  }
  return h.json(env, { error: 'not found' }, 404);
}

// statements that delete the groups `sel` picks, with their members and invitations (members and invitations first)
function dropGroups(env, sel, args) {
  const plans = `SELECT pid FROM group_plans WHERE group_id IN (${sel})`;
  return [
    env.DB.prepare(`DELETE FROM group_plan_ticks WHERE pid IN (${plans})`).bind(...args),
    env.DB.prepare(`DELETE FROM group_plan_in WHERE pid IN (${plans})`).bind(...args),
    env.DB.prepare(`DELETE FROM group_plans WHERE group_id IN (${sel})`).bind(...args),
    env.DB.prepare(`DELETE FROM group_invites WHERE group_id IN (${sel})`).bind(...args),
    env.DB.prepare(`DELETE FROM group_members WHERE group_id IN (${sel})`).bind(...args),
    env.DB.prepare(`DELETE FROM groups WHERE id IN (${sel})`).bind(...args),
  ];
}
// an account being deleted: the groups it started go, with everyone's membership of them; its other memberships go
export function forget(env, userId) {
  return [
    ...dropGroups(env, `SELECT id FROM groups WHERE owner_id = ?`, [userId]),
    ...membersGone(env, `SELECT mid FROM group_members WHERE user_id = ?`, [userId]),
    env.DB.prepare(`DELETE FROM group_members WHERE user_id = ?`).bind(userId),
  ];
}
// statements for memberships that are about to end (leave, remove, account deletion): their shared plans (with everyone's
// ticks and "I'm in" on them) and their own "I'm in" marks go; ticks they made on other people's plans stay, nameless.
// Run before the membership rows themselves are deleted.
function membersGone(env, sel, args) {
  const plans = `SELECT pid FROM group_plans WHERE mid IN (${sel})`;
  return [
    env.DB.prepare(`DELETE FROM group_plan_ticks WHERE pid IN (${plans})`).bind(...args),
    env.DB.prepare(`DELETE FROM group_plan_in WHERE pid IN (${plans})`).bind(...args),
    env.DB.prepare(`DELETE FROM group_plans WHERE mid IN (${sel})`).bind(...args),
    env.DB.prepare(`DELETE FROM group_plan_in WHERE mid IN (${sel})`).bind(...args),
    env.DB.prepare(`UPDATE group_plan_ticks SET mid = '' WHERE mid IN (${sel})`).bind(...args),
  ];
}
// the hourly clean-up: invitations past their day; anything left by an account that no longer exists
export async function tidy(env) {
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM group_invites WHERE expires < ?`).bind(now()),
    ...dropGroups(env, `SELECT id FROM groups WHERE owner_id NOT IN (SELECT id FROM users)`, []),
    env.DB.prepare(`DELETE FROM group_members WHERE user_id NOT IN (SELECT id FROM users)`),
    env.DB.prepare(`DELETE FROM group_invites WHERE group_id NOT IN (SELECT id FROM groups)`),
    env.DB.prepare(`DELETE FROM group_members WHERE group_id NOT IN (SELECT id FROM groups)`),
    // row 12: shared plans of a group or membership that is gone; "I'm in" and ticks on plans that are gone; names on ticks
    env.DB.prepare(`DELETE FROM group_plans WHERE group_id NOT IN (SELECT id FROM groups) OR mid NOT IN (SELECT mid FROM group_members)`),
    env.DB.prepare(`DELETE FROM group_plan_in WHERE pid NOT IN (SELECT pid FROM group_plans) OR mid NOT IN (SELECT mid FROM group_members)`),
    env.DB.prepare(`DELETE FROM group_plan_ticks WHERE pid NOT IN (SELECT pid FROM group_plans)`),
    env.DB.prepare(`UPDATE group_plan_ticks SET mid = '' WHERE mid <> '' AND mid NOT IN (SELECT mid FROM group_members)`),
  ]);
}


/* ---------- row 12: shared plans, "I'm in" and shared ticks ---------- */
// may this group be changed now? Its owner's gate (trial or live), as for invitation links
async function groupOpen(env, gid) {
  const o = await env.DB.prepare(`SELECT u.email FROM groups g JOIN users u ON u.id = g.owner_id WHERE g.id = ?`).bind(gid).first();
  return !!o && gateOpen(env, o.email);
}
const PID = ID;
const iso = () => new Date().toISOString();

// POST /group/plans {group}: the group's shared plans, each with who shared it, who is in and the group's ticks (names only)
async function plans(env, s, body, h) {
  const gid = String(body.group || '');
  if (!ID.test(gid)) return h.json(env, { error: 'group' }, 400);
  const me = await myRow(env, s, gid);
  if (!me) return h.json(env, { error: 'group' }, 404);
  if (await h.over(env, 'gread', s.id, LIMIT_READ_HOUR)) return h.json(env, { error: 'slow down' }, 429);
  const names = Object.fromEntries(((await env.DB.prepare(`SELECT mid, name FROM group_members WHERE group_id = ?`).bind(gid).all()).results || []).map(m => [m.mid, m.name]));
  const ps = (await env.DB.prepare(`SELECT pid, mid, cid, plan, created FROM group_plans WHERE group_id = ? ORDER BY created, pid`).bind(gid).all()).results || [];
  const ins = (await env.DB.prepare(`SELECT i.pid, i.mid FROM group_plan_in i JOIN group_plans p ON p.pid = i.pid WHERE p.group_id = ? ORDER BY i.at, i.rowid`).bind(gid).all()).results || [];
  const ticks = (await env.DB.prepare(`SELECT t.pid, t.step, t.done, t.at, t.mid FROM group_plan_ticks t JOIN group_plans p ON p.pid = t.pid WHERE p.group_id = ?`).bind(gid).all()).results || [];
  const out = ps.map(p => {
    let plan = null; try { plan = DDRList.sharedPlan(JSON.parse(p.plan)); } catch (e) { plan = null; }
    const tk = {};
    ticks.filter(t => t.pid === p.pid).forEach(t => { tk[t.step] = { done: !!t.done, at: t.at, by: names[t.mid] || '' }; });
    const inn = ins.filter(i => i.pid === p.pid);
    return { pid: p.pid, plan, by: names[p.mid] || '', mine: p.mid === me.mid, can_stop: p.mid === me.mid || !!me.owner,
      in: inn.map(i => names[i.mid]).filter(Boolean), me_in: inn.some(i => i.mid === me.mid), ticks: tk };
  }).filter(p => p.plan);
  return h.json(env, { ok: true, plans: out, open: await groupOpen(env, gid), max: MAX_PLANS });
}

// the checks every change to shared plans makes: a member, the gate open, not too fast. Returns the membership or a Response.
// Taking something back (stop sharing, "count me out") is allowed while the gate is closed (review: a member must always be
// able to withdraw what they shared without leaving the group).
async function writer(env, s, gid, h, removing) {
  if (!ID.test(gid)) return h.json(env, { error: 'group' }, 400);
  const me = await myRow(env, s, gid);
  if (!me) return h.json(env, { error: 'group' }, 404);
  if (!removing && !(await groupOpen(env, gid))) return h.json(env, { error: 'not open' }, 403);
  if (await h.over(env, 'gplan', s.id, LIMIT_PLAN_HOUR)) return h.json(env, { error: 'slow down' }, 429);
  return me;
}

// POST /group/share {group, plan}: share (or bring up to date) one of my saved plans. The sharer is "in" by sharing it.
async function share(env, s, body, h) {
  const gid = String(body.group || '');
  const plan = DDRList.sharedPlan(body.plan);
  if (!plan) return h.json(env, { error: 'plan' }, 400);
  const me = await writer(env, s, gid, h);
  if (me instanceof Response) return me;
  const t = now(), json = JSON.stringify(plan);
  const cur = await env.DB.prepare(`SELECT pid, mid, plan FROM group_plans WHERE group_id = ? AND cid = ?`).bind(gid, plan.cid).first();
  if (cur) {
    if (cur.mid !== me.mid) return h.json(env, { error: 'shared' }, 409);   // someone else shared this activity: say "I'm in" to theirs
    let old = null; try { old = DDRList.sharedPlan(JSON.parse(cur.plan)); } catch (e) { old = null; }
    if (DDRList.sameShared(old, plan) && old.until === plan.until && old.race === plan.race) return h.json(env, { ok: true, pid: cur.pid, same: true });
    // a new day (or month, or level) is a new plan, as on the list: the group's ticks and everyone else's "I'm in" start again
    const fresh = !DDRList.sameShared(old, plan);
    await env.DB.batch([
      env.DB.prepare(`UPDATE group_plans SET plan = ?, updated = ? WHERE pid = ? AND mid = ?`).bind(json, t, cur.pid, me.mid),
      ...(fresh ? [
        env.DB.prepare(`DELETE FROM group_plan_ticks WHERE pid = ?`).bind(cur.pid),
        env.DB.prepare(`DELETE FROM group_plan_in WHERE pid = ? AND mid <> ?`).bind(cur.pid, me.mid),
      ] : []),
    ]);
    return h.json(env, { ok: true, pid: cur.pid, updated: true, fresh });
  }
  const pid = crypto.randomUUID();
  // the count is checked in the same statement, so two shares at once cannot pass MAX_PLANS; the membership must still exist
  const ins = await env.DB.prepare(`INSERT INTO group_plans (pid, group_id, mid, cid, plan, created, updated) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?6
      WHERE EXISTS (SELECT 1 FROM group_members WHERE mid = ?3 AND group_id = ?2) AND (SELECT COUNT(*) FROM group_plans WHERE group_id = ?2) < ?7
      ON CONFLICT DO NOTHING RETURNING pid`).bind(pid, gid, me.mid, plan.cid, json, t, MAX_PLANS).first();
  if (!ins) {
    const other = await env.DB.prepare(`SELECT pid, mid FROM group_plans WHERE group_id = ? AND cid = ?`).bind(gid, plan.cid).first();
    if (other && other.mid === me.mid) return h.json(env, { ok: true, pid: other.pid, same: true });   // the same person pressed twice (review)
    return h.json(env, { error: other ? 'shared' : 'full plans' }, 409);
  }
  await env.DB.prepare(`INSERT INTO group_plan_in (pid, mid, at) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM group_plans WHERE pid = ?) ON CONFLICT DO NOTHING`).bind(pid, me.mid, t, pid).run();
  return h.json(env, { ok: true, pid });
}

// the shared plan `pid` in group `gid`, or null
const planRow = (env, gid, pid) => (PID.test(pid) ? env.DB.prepare(`SELECT pid, mid FROM group_plans WHERE pid = ? AND group_id = ?`).bind(pid, gid).first() : null);

// POST /group/unshare {group, plan}: the person who shared it, or the group's owner
async function unshare(env, s, body, h) {
  const gid = String(body.group || ''), pid = String(body.plan || '');
  const me = await writer(env, s, gid, h, true);
  if (me instanceof Response) return me;
  const p = await planRow(env, gid, pid);
  if (!p) return h.json(env, { error: 'gone' }, 404);
  if (p.mid !== me.mid && !me.owner) return h.json(env, { error: 'owner' }, 403);
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM group_plan_ticks WHERE pid = ?`).bind(pid),
    env.DB.prepare(`DELETE FROM group_plan_in WHERE pid = ?`).bind(pid),
    env.DB.prepare(`DELETE FROM group_plans WHERE pid = ? AND group_id = ?`).bind(pid, gid),
  ]);
  return h.json(env, { ok: true });
}

// POST /group/in {group, plan, on}: my own "I'm in" (or not), nobody else's
async function imIn(env, s, body, h) {
  const gid = String(body.group || ''), pid = String(body.plan || '');
  if (typeof body.on !== 'boolean') return h.json(env, { error: 'on' }, 400);
  const me = await writer(env, s, gid, h, !body.on);
  if (me instanceof Response) return me;
  if (!(await planRow(env, gid, pid))) return h.json(env, { error: 'gone' }, 404);
  if (body.on) await env.DB.prepare(`INSERT INTO group_plan_in (pid, mid, at) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM group_plans WHERE pid = ?1 AND group_id = ?4)
      AND EXISTS (SELECT 1 FROM group_members WHERE mid = ?2 AND group_id = ?4) ON CONFLICT DO NOTHING`).bind(pid, me.mid, now(), gid).run();
  else await env.DB.prepare(`DELETE FROM group_plan_in WHERE pid = ? AND mid = ?`).bind(pid, me.mid).run();
  return h.json(env, { ok: true, on: body.on });
}

// POST /group/tick {group, plan, step, done}: tick a step of a shared plan for the group. Newest wins per step (the server's
// time, so the last person to press decides); up to DDRList.MAX_STEPS steps per plan, as on the list.
async function tick(env, s, body, h) {
  const gid = String(body.group || ''), pid = String(body.plan || ''), step = body.step;
  if (!DDRList.okStep(step)) return h.json(env, { error: 'step' }, 400);
  if (typeof body.done !== 'boolean') return h.json(env, { error: 'done' }, 400);
  const me = await writer(env, s, gid, h);
  if (me instanceof Response) return me;
  if (!(await planRow(env, gid, pid))) return h.json(env, { error: 'gone' }, 404);
  const r = await env.DB.prepare(`INSERT INTO group_plan_ticks (pid, step, done, at, mid) SELECT ?1, ?2, ?3, ?4, ?5
      WHERE EXISTS (SELECT 1 FROM group_plans WHERE pid = ?1 AND group_id = ?6) AND EXISTS (SELECT 1 FROM group_members WHERE mid = ?5 AND group_id = ?6)
        AND ((SELECT COUNT(*) FROM group_plan_ticks WHERE pid = ?1) < ?7 OR EXISTS (SELECT 1 FROM group_plan_ticks WHERE pid = ?1 AND step = ?2))
      ON CONFLICT (pid, step) DO UPDATE SET done = excluded.done, at = excluded.at, mid = excluded.mid WHERE excluded.at >= group_plan_ticks.at
      RETURNING step`).bind(pid, step, body.done ? 1 : 0, iso(), me.mid, gid, DDRList.MAX_STEPS).first();
  if (!r) {
    // not written: either a newer tick on this step got there first (it stands, as in a merge), or the plan is full
    const cur = await env.DB.prepare(`SELECT done FROM group_plan_ticks WHERE pid = ? AND step = ?`).bind(pid, step).first();
    if (cur) return h.json(env, { ok: true, done: !!cur.done, newer: true });
    if (!(await planRow(env, gid, pid))) return h.json(env, { error: 'gone' }, 404);
    return h.json(env, { error: 'full ticks' }, 409);
  }
  return h.json(env, { ok: true, done: body.done });
}

export const ROUTES = ['/group/mine', '/group/make', '/group/invite', '/group/peek', '/group/join', '/group/display', '/group/leave', '/group/rename', '/group/remove', '/group/uninvite', '/group/delete',
  '/group/plans', '/group/share', '/group/unshare', '/group/in', '/group/tick'];
export function route(env, req, s, route, body, h) {
  if (route === '/group/mine') return mine(env, s, h);
  if (route === '/group/make') return make(env, s, body, h);
  if (route === '/group/invite') return invite(env, s, body, h);
  if (route === '/group/peek') return peek(env, req, s, body, h);
  if (route === '/group/join') return join(env, req, s, body, h);
  if (route === '/group/plans') return plans(env, s, body, h);
  if (route === '/group/share') return share(env, s, body, h);
  if (route === '/group/unshare') return unshare(env, s, body, h);
  if (route === '/group/in') return imIn(env, s, body, h);
  if (route === '/group/tick') return tick(env, s, body, h);
  return edit(env, s, route, body, h);
}

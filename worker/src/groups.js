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
import * as Feed from './feed.js';
import { tryList } from './remind.js';

export const MAX_PEOPLE = 12;          // members plus unused invitations
export const MAX_OWN = 5;              // groups one account can start
export const MAX_IN = 20;              // groups one account can be in
export const INVITE_DAYS = 14;
const NAME_MAX = 60, DISPLAY_MAX = 40;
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
    await env.DB.prepare(`DELETE FROM group_members WHERE mid = ? AND user_id = ? AND owner = 0`).bind(me.mid, s.id).run();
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
    const r = await env.DB.prepare(`DELETE FROM group_members WHERE mid = ? AND group_id = ? AND owner = 0 RETURNING mid`).bind(mid, gid).first();
    return r ? h.json(env, { ok: true }) : h.json(env, { error: 'member' }, 404);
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
  return [
    env.DB.prepare(`DELETE FROM group_invites WHERE group_id IN (${sel})`).bind(...args),
    env.DB.prepare(`DELETE FROM group_members WHERE group_id IN (${sel})`).bind(...args),
    env.DB.prepare(`DELETE FROM groups WHERE id IN (${sel})`).bind(...args),
  ];
}
// an account being deleted: the groups it started go, with everyone's membership of them; its other memberships go
export function forget(env, userId) {
  return [
    ...dropGroups(env, `SELECT id FROM groups WHERE owner_id = ?`, [userId]),
    env.DB.prepare(`DELETE FROM group_members WHERE user_id = ?`).bind(userId),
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
  ]);
}

export const ROUTES = ['/group/mine', '/group/make', '/group/invite', '/group/peek', '/group/join', '/group/display', '/group/leave', '/group/rename', '/group/remove', '/group/uninvite', '/group/delete'];
export function route(env, req, s, route, body, h) {
  if (route === '/group/mine') return mine(env, s, h);
  if (route === '/group/make') return make(env, s, body, h);
  if (route === '/group/invite') return invite(env, s, body, h);
  if (route === '/group/peek') return peek(env, req, s, body, h);
  if (route === '/group/join') return join(env, req, s, body, h);
  return edit(env, s, route, body, h);
}

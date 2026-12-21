-- §6x rows 11-14, row 12 (21 Dec 2026): Plan together, shared plans, "I'm in" and shared ticks (Robin, 17 Dec 2026).
-- A member shares one of their saved plans with a group: a copy of the plan's identity only (static/list-store.js →
-- sharedPlan(): activity id, day or month, last day of a stay, the day the plan was made, training level, race id), never
-- their note, the place they typed or their own ticks. The steps are rebuilt from it by static/planner.js, as for the
-- sharer. One shared plan per activity in a group. Everything here goes when the group goes; a member's own shared plans
-- and "I'm in" marks go when they leave or are removed; a tick they made on someone else's plan stays, without their name.
CREATE TABLE IF NOT EXISTS group_plans (
  pid TEXT PRIMARY KEY,                -- random (crypto.randomUUID)
  group_id TEXT NOT NULL,
  mid TEXT NOT NULL,                   -- the membership that shared it (group_members.mid)
  cid TEXT NOT NULL,                   -- the activity
  plan TEXT NOT NULL,                  -- JSON: sharedPlan() of the sharer's plan
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  UNIQUE (group_id, cid)
);
CREATE INDEX IF NOT EXISTS group_plans_mid ON group_plans (mid);
-- "I'm in": one row per member who said so
CREATE TABLE IF NOT EXISTS group_plan_in (
  pid TEXT NOT NULL,
  mid TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (pid, mid)
);
CREATE INDEX IF NOT EXISTS group_plan_in_mid ON group_plan_in (mid);
-- the group's ticks on a shared plan: newest wins per step (list-store.js → mergeMarks(), the same rule as one plan on
-- two devices). `mid` is who ticked it last ('' once they have left the group)
CREATE TABLE IF NOT EXISTS group_plan_ticks (
  pid TEXT NOT NULL,
  step TEXT NOT NULL,
  done INTEGER NOT NULL,
  at TEXT NOT NULL,
  mid TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (pid, step)
);
CREATE INDEX IF NOT EXISTS group_plan_ticks_mid ON group_plan_ticks (mid);

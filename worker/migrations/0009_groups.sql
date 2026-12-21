-- §6x rows 11-14, row 11 (21 Dec 2026): Plan together, groups and invitations (Robin, 17 Dec 2026).
-- A small private group (a couple, friends, a club). Starting one needs Planner Plus; joining needs only a free account
-- and a single-use invitation link the owner sends themselves. Up to 12 people per group, counting unused invitations.
-- Nothing here is public or searchable. Members see each other only by the name each chose for that group, never by
-- email address or account id: `mid` is a random id for one membership, which is all another member ever sees.
-- Deleting the group (or the owner's account) deletes its members and invitations; leaving deletes that membership.
CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,                 -- random (crypto.randomUUID)
  name TEXT NOT NULL,                  -- the group's name, chosen by its owner (one line, up to 60 characters)
  owner_id TEXT NOT NULL,              -- the account that started it
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS groups_owner ON groups (owner_id);
CREATE TABLE IF NOT EXISTS group_members (
  mid TEXT PRIMARY KEY,                -- random; how other members refer to this membership (remove, later: "I'm in")
  group_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,                  -- the name this member goes by in this group (one line, up to 40 characters)
  owner INTEGER NOT NULL DEFAULT 0,
  joined INTEGER NOT NULL,
  UNIQUE (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS group_members_user ON group_members (user_id);
-- Single-use invitation links: only a SHA-256 hash of the link's random token is kept, never the token, so a link is
-- shown once, when it is made. Spent (deleted) when someone joins with it; expires after 14 days.
CREATE TABLE IF NOT EXISTS group_invites (
  hash TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS group_invites_group ON group_invites (group_id);

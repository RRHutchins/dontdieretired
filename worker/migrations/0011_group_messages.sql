-- §6x rows 13-14 (22 Dec 2026): Plan together, messages (Robin, 17 and 22 Dec 2026). Members of a group write to each
-- other, about the group or about one of its shared plans. Members only; plain text; never read by us unless a member
-- reports one. A message goes when its writer deletes it, the group's owner removes it, the writer leaves or is removed,
-- or the group goes; only the newest MAX_TALK (worker/src/groups.js) in a group are kept.
CREATE TABLE IF NOT EXISTS group_messages (
  n INTEGER PRIMARY KEY AUTOINCREMENT, -- order, and "what have I seen"
  id TEXT NOT NULL UNIQUE,             -- random; how the page refers to it
  group_id TEXT NOT NULL,
  mid TEXT NOT NULL,                   -- the membership that wrote it
  pid TEXT NOT NULL DEFAULT '',        -- the shared plan it is about ('' = the group; also once that plan is gone)
  text TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS group_messages_group ON group_messages (group_id, n);
CREATE INDEX IF NOT EXISTS group_messages_mid ON group_messages (mid);
-- a member who does not want to see another member's messages: only they know
CREATE TABLE IF NOT EXISTS group_blocks (
  mid TEXT NOT NULL,                   -- who blocked
  blocked TEXT NOT NULL,               -- whose messages they no longer see
  PRIMARY KEY (mid, blocked)
);
CREATE INDEX IF NOT EXISTS group_blocks_blocked ON group_blocks (blocked);
-- a reported message: a copy, so that deleting it does not undo the report. Kept REPORT_DAYS, then deleted.
CREATE TABLE IF NOT EXISTS group_reports (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  text TEXT NOT NULL,
  writer_id TEXT NOT NULL,             -- the account that wrote it
  reporter_id TEXT NOT NULL,           -- the account that reported it
  reason TEXT NOT NULL,
  at INTEGER NOT NULL,
  UNIQUE (message_id, reporter_id)
);
-- the last message this member has been shown (group_messages.n), for "2 new messages"
ALTER TABLE group_members ADD COLUMN seen INTEGER NOT NULL DEFAULT 0;

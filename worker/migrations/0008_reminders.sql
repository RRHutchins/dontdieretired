-- §6x rows 8-9 (20 Dec 2026): email reminders for Planner Plus members who turn them on (opt-in, on the account page).
-- One row per account that has turned at least one kind on; turning both off deletes the row. We keep which kinds,
-- which consent wording was agreed to and when, a SHA-256 hash of the stop link's token (never the token: it is worked
-- out again from the Worker secret SALT and `gen` when an email is sent), and the last day the account was looked at and
-- the last day an email went. No list content, no email text: each email is built from the plans on the day and not kept.
CREATE TABLE IF NOT EXISTS reminders (
  user_id TEXT PRIMARY KEY,
  steps INTEGER NOT NULL DEFAULT 0,      -- organisers' entry and booking dates (14 and 3 days before) and first steps on their day
  weekly INTEGER NOT NULL DEFAULT 0,     -- the Monday "this week" note
  consent TEXT NOT NULL,                 -- the version of the wording agreed to (worker/src/remind.js → CONSENT)
  consent_at INTEGER NOT NULL,
  gen TEXT NOT NULL,                     -- random; the stop link's token is an HMAC of it with SALT
  unsub TEXT NOT NULL UNIQUE,            -- SHA-256 of the stop link's token
  last_day TEXT,                         -- the last UK day (YYYY-MM-DD) the daily run looked at this account
  sent_day TEXT                          -- the last UK day an email was sent to it
);
CREATE INDEX IF NOT EXISTS reminders_last ON reminders (last_day);

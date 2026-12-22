-- §6x row 19 (22 Dec 2026): "Tell me when the dates are out" (Planner Plus, inside the email reminders). A member can watch
-- an activity or a race on their list (the watch itself is kept in their list: static/list-store.js → watch). When the
-- daily run emails them about new dates for a watch, it notes that here so it never tells them about that watch again.
-- The key is the activity id, the race id and the day they asked ("<activity>|<race>|YYYY-MM-DD"): no list content, no
-- dates, no email text. A row is written just before the email goes (and taken back if it could not be sent). Rows for
-- watches no longer on the list are removed whenever the daily run looks at the account; all of them go when reminders
-- are turned off, by the stop link, when the account is deleted, and by the hourly tidy for any account without reminders.
CREATE TABLE IF NOT EXISTS watch_told (
  user_id TEXT NOT NULL,
  wkey TEXT NOT NULL,
  day TEXT NOT NULL,                     -- the UK day (YYYY-MM-DD) the email went
  PRIMARY KEY (user_id, wkey)
);

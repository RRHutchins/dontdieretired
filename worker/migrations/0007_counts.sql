-- §6x row 7 (19 Dec 2026): an anonymous count of what people do with the free planner, so Robin can decide in early
-- February 2027 whether it is working. One row per day and event name with a running total: no account, no cookie, no
-- network address, no list content, nothing that could tell one person from another. Kept about 400 days (hourly tidy).
CREATE TABLE IF NOT EXISTS counts (
  day TEXT NOT NULL,      -- YYYY-MM-DD (UTC)
  event TEXT NOT NULL,    -- one of the names in worker/src/count.js → EVENTS
  n INTEGER NOT NULL,
  PRIMARY KEY (day, event)
);

"""How far ahead DDR social posts go into Buffer, and which packs are locked because of it (RUNBOOK §6d).

Robin, 3 Dec 2026: Buffer only ever showed the rest of today, so he could not see anything planned. post_social.py
now loads packs up to AHEAD_DAYS ahead (the daily puzzle only PUZZLE_AHEAD_DAYS ahead, because its pack can still
change), keeping at most CAP_PER_CHANNEL waiting posts per channel: Buffer's free plan allows 10, and two are kept
spare for videos and same-day extras. On a paid Buffer plan, raise CAP_PER_CHANNEL and AHEAD_DAYS together.

Once a pack inside that window is committed, it may already be in Buffer, and Buffer matches posts by their text:
rewriting it would post the new text as well as the old. So the pack writers call locked() and leave such a pack alone.
"""
import datetime as dt, pathlib, subprocess
from zoneinfo import ZoneInfo

AHEAD_DAYS = 3
PUZZLE_AHEAD_DAYS = 1
CAP_PER_CHANNEL = 8
ROOT = pathlib.Path(__file__).resolve().parent.parent
UK = ZoneInfo("Europe/London")


def uk_today():
    return dt.datetime.now(UK).date()


def window_end(puzzle=False, today=None):
    today = today or uk_today()
    return today + dt.timedelta(days=PUZZLE_AHEAD_DAYS if puzzle else AHEAD_DAYS)


def _committed(meta):
    try:
        rel = meta.resolve().relative_to(ROOT).as_posix()
        return subprocess.run(["git", "-C", str(ROOT), "cat-file", "-e", f"HEAD:{rel}"],
                              capture_output=True).returncode == 0
    except Exception:
        return True       # cannot tell: treat it as possibly in Buffer


def locked(folder, date, puzzle=False, today=None):
    """True if this pack's meta.json must not be rewritten: its date has passed, or it is committed and inside
    the window that post_social.py loads into Buffer ahead of time."""
    meta = pathlib.Path(folder) / "meta.json"
    if not meta.exists():
        return False
    today = today or uk_today()
    d = dt.date.fromisoformat(str(date)[:10])
    if d < today:
        return True
    return d <= window_end(puzzle, today) and _committed(meta)

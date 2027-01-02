"""My year: the planner's data (RUNBOOK §6s).

prepare() checks the planning fields on every activity, works out each one's best months, lead time, plan shape and any
engine event, and returns the data the planner pages use. build.py calls it and writes dist/planner/activities.json.

Run on its own for a summary:  python3 tools/planner.py
"""
from __future__ import annotations

import copy
import datetime as dt
import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
STRANDS = ("book", "learn", "train", "travel", "kit")
STEP_KEYS = ("race_date", "race_month", "race_check", "reading", "inspire", "first", "second", "ongoing", "after_start", "dates", "book", "travel", "kit_before", "kit_after", "kit_early", "safety", "day", "day_month", "day_month_begun", "train_start", "look_back", "take_stock", "safety_month", "later", "day_span", "book_window", "route_check")
START_AT = ("first", "second", "ongoing", "after_start", "later", "travel", "day")
NO_TEXT = ("first", "second", "ongoing", "after_start", "later")   # an activity's own start step supplies the words
TRIP_KEYS = ("head", "find_head", "find_detail", "where_label", "where_q", "where_help", "where_hint", "where_save", "where_change", "where_source", "when_none", "getting", "getting_help", "step_detail", "my_needs", "getting_help_span",
             "head_away", "stay", "stay_fold", "stay_help_span", "stay_help_day", "stay_help_month", "stay_more", "eat", "eat_help",
             "near", "near_help", "near_help_after", "near_area", "near_tours", "near_tours_help", "goes", "goes_help", "add", "add_on", "added", "see_plan", "pick_date", "pick_why_event", "pick_why_fixed", "pick_why_long")
PICK_KEYS = ("head", "open", "top", "good", "value", "read", "buy", "note")
PICK_TIERS = ("top", "good", "value")
TOUR_AFF = ("viator", "getyourguide")   # the only travel-side affiliate schemes Robin has joined (site.yaml → affiliates)
NEAR_MAX, GOES_MAX = 6, 4
COUNTRY = re.compile(r"[A-Z]{2}")
NOTE_KEYS = ("squeezed", "month_begun", "month_begun_squeezed", "outside", "too_soon", "train_short", "past", "suggest_fixed", "suggest_fixed_soon", "suggest_season", "suggest_season_soon", "suggest_any", "month_good", "saved", "saved_past", "affiliate", "moved_you", "moved_day", "moved_busy", "clash_day", "clash_train", "cal_step", "cal_day_month", "cal_why", "cal_plan", "cal_help",
             "level_q", "level_opt", "level_starter", "level_active", "level_advanced", "level_help", "train_month", "train_offline", "train_week", "train_about", "cal_why_train", "train_level_long", "train_level_short", "clash_span", "span_q", "span_last", "span_help", "span_err",
             "trip_train", "trip_train_key", "trip_train_eve", "with_trip", "book_closed", "kit_got", "kit_compare", "kit_list_head", "kit_list_help", "kit_list_by", "kit_list_got", "kit_list_aff",
             "week_head", "week_help", "week_today", "week_waiting", "week_more", "week_next", "week_ready", "week_later", "week_day", "week_today_day", "week_steps", "week_see", "week_next_for", "week_ask", "week_mark", "week_newdate", "week_rest",
             "done_head", "done_help", "done_planned", "done_last", "done_head_back", "done_help_back", "done_undo", "felt_q", "felt_more", "felt_glad", "felt_no", "felt_said_more", "felt_said_glad", "felt_said_no", "felt_off", "idea_surprise", "race_for", "race_for_check", "race_for_own", "race_day_differs", "race_org", "route_for_check", "route_org")
# Build my year for me (RUNBOOK §6x rows 4-5): the words round DDRPlan.suggestYear(); content/planner.yaml → year
GIFT_YEAR_KEYS = ("add", "help", "q_each", "each_any", "each_taster", "each_free", "each_u20", "each_home", "each_away", "save", "take_off", "saved", "taken_off",
                  "used_cannot", "came_with", "card", "got_head", "got_help", "got_replace", "got_open", "opened", "sum_each", "q_interests")   # §6x row 20: Give a plan
STORY_KEYS = ("head", "help", "why_fixed", "why_fixed_soon", "why_season", "why_season_soon", "why_any", "add", "added", "see", "change", "undo", "undone",
              "in_year", "in_past", "done", "train", "plan_link", "saved", "saved_account")   # §6x row 22: Do what they did
YEAR_KEYS = ("head", "intro", "q_interests", "q_interests_help", "q_country", "q_country_uk", "q_country_us", "q_country_other", "q_area", "q_area_none", "q_area_help",
             "q_pace", "pace_few", "pace_most", "pace_weekly", "q_goal", "goal_none", "goal_challenge", "goal_trip", "goal_skill",
             "strip_head", "strip_help", "strip_from", "strip_to", "q_where", "where_any", "where_home", "where_daytrip", "where_away", "where_abroad",
             "q_spend", "spend_any", "spend_free", "spend_u20", "spend_low", "spend_mid", "spend_u20_help", "daytrip_help", "q_time", "time_any", "time_afternoon", "time_weekend", "time_help", "away_time",
             "q_taster", "taster_help", "taster_list", "q_off", "set", "clear_set", "month_default", "build", "result_head", "result_help",
             "why_asked", "why_fixed", "why_season", "why_any", "why_list", "why_interest", "why_other", "why_near", "why_more", "why_goal", "why_habit", "why_try", "first_step", "carry_on",
             "month_off", "rest", "none_fit", "none_area", "nearest", "near_area", "use_nearest", "keep", "kept", "swap", "swap_none", "remove", "removed", "keep_all", "kept_all", "mix", "mix_free", "mix_low", "mix_mid", "mix_high", "sum_taster", "mix_away", "mix_abroad", "saved", "again")
PLUS_KEYS = ("intro", "diy_head", "diy_tag", "diy_help", "diy_open", "diy_book", "diy_place_help", "diy_nearby", "diy_goes", "head", "head_open", "free_tag", "free_line",
             "what", "adds", "adds_link", "price", "sample", "join", "signin", "sample_title", "sample_intro")


def _load(p: Path):
    return yaml.safe_load(p.read_text(encoding="utf-8")) if p.exists() else None


def resolve_picks(c: dict, shared: dict) -> dict | None:
    """An activity's reviewers' picks: its own `picks:` block, or the key of a shared block in content/picks.yaml (one review
    serves every walking or birding activity, and is re-checked in one place). Returns a fresh copy; build.py validates it."""
    pk = c.get("picks")
    if isinstance(pk, str):
        assert pk in shared, f"challenge {c['id']}: picks key {pk!r} is not in content/picks.yaml"
        pk = shared[pk]
    return copy.deepcopy(pk) if pk else None


def _kit_types(root: Path) -> dict:
    """The reviewers' comparison pages (/kit/<type>/, RUNBOOK §6w) a kit item can link to, by its normalised name: only
    types the build publishes (at least one product recommended in two or more reviews), matched exactly as build.py
    matches them (kit_names, brackets removed, lower case). {name: {"id", "name", "n" (reviews read)}}"""
    import importlib.util
    spec = importlib.util.spec_from_file_location("kitscore", str(root / "tools" / "kitscore.py"))
    km = importlib.util.module_from_spec(spec); spec.loader.exec_module(km)
    out = {}
    for f in sorted((root / "content" / "kit").glob("*.yaml")) if (root / "content" / "kit").exists() else []:
        d = _load(f) or {}
        sc = km.score_type(d)
        if not sc["main"]: continue
        for n in d.get("kit_names") or []:
            out[_kit_norm(n)] = {"id": d["id"], "name": d["name"], "n": sc["N"]}
    return out


def _kit_norm(n) -> str:
    return re.sub(r"\s*\(.*?\)", "", str(n).lower()).strip()


def _picks(c: dict, shared: dict):
    """The plan's kit step carries the picks only with the activity's own kit list (row 17, 17 Nov 2026)."""
    pk = resolve_picks(c, shared)
    if not pk or not c.get("kit"): return None
    opts = sorted(pk["options"], key=lambda o: PICK_TIERS.index(o["tier"]))
    for o in opts:
        assert o.get("tier") in PICK_TIERS and o.get("name") and o.get("label") and o.get("reviewer") and str((o.get("review") or {}).get("url", "")).startswith("https://") and str(o.get("buy", "")).startswith("https://www.amazon.co.uk/"), f"challenge {c['id']}: a pick needs tier, name, label, reviewer, review url and an amazon.co.uk buy link"
    return {"item": pk["item"], "checked": max(str(o["review"]["checked"]) for o in opts),
            "options": [{"tier": o["tier"], "name": o["name"], "label": o["label"], "reviewer": o["reviewer"], "review": o["review"]["url"], "buy": o["buy"]} for o in opts]}


def _months_ok(m) -> bool:
    return isinstance(m, list) and all(isinstance(x, int) and 1 <= x <= 12 for x in m) and len(set(m)) == len(m)



MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]


def race_entries(root: Path, today: dt.date) -> dict:
    """The races a plan can be for (§6x row 6, 18 Dec 2026; first built 2 Dec 2026 for "Plan this race"). For each activity a
    race hub plans with, every race whose page shows "Plan this race": its id, name, the hub's word for it (race, ride, swim),
    the organiser's page, the race day when the first sentence of `note` gives it ("... is on <day> <month> <year>", as
    build.py reads it, and only while still to come), and its `entry_dates` still to come, each with the organiser's words,
    page and the day we checked it. The race page passes the race's id (?race=) and day (?on=); the plan keeps the id, so the
    planner can add those dates as fixed booking steps (or, with none, a step to check entry dates on the organiser's page)
    whatever day the reader picks. Routing follows build.py: a race's own plan_activity, then the hub's `plans` by distance
    (longest first, never for stage races), then the hub's plan_activity within plan_km. Any race hub that sets these takes
    part, so swims, rides and walks join as soon as they have a plan to offer."""
    out: dict = {}
    for f in sorted((root / "content" / "hubs").glob("*.yaml")):
        h = _load(f) or {}
        if h.get("kind", "race") != "race": continue
        for e in h.get("events") or []:
            act = e.get("plan_activity") or h.get("plan_activity")
            if act and not e.get("plan_activity") and h.get("plan_km") and not any(h["plan_km"][0] <= float(k) <= h["plan_km"][1] for k in e.get("km") or []):
                act = None
            if not e.get("plan_activity") and h.get("plans") and e.get("format") != "stage":
                for pl in sorted(h["plans"], key=lambda q: -q["km"][1]):
                    if any(pl["km"][0] <= float(k) <= pl["km"][1] for k in e.get("km") or []):
                        act = pl["activity"]; break
            if not act: continue
            m = re.search(r"\bis on (?:[A-Z][a-z]+day )?(\d{1,2}) (" + "|".join(MONTH_NAMES) + r") (20\d\d)\b", re.split(r"(?<=\.)\s", e.get("note", ""))[0])
            day = dt.date(int(m.group(3)), MONTH_NAMES.index(m.group(2)) + 1, int(m.group(1))) if m else None
            if day and day < today: day = None
            ds = []
            for d in e.get("entry_dates") or []:
                if d.get("date"):
                    x = dt.date.fromisoformat(str(d["date"]))
                    if x < today or (day and x > day): continue
                    ds.append({"date": x.isoformat(), "what": d["what"], "url": d["url"], "checked": str(d["checked"])})
                elif d.get("month"):
                    y, mo = map(int, str(d["month"]).split("-"))
                    last = dt.date(y + (mo == 12), mo % 12 + 1, 1) - dt.timedelta(days=1)
                    if last < today or (day and dt.date(y, mo, 1) > day): continue
                    ds.append({"month": f"{y}-{mo:02d}", "what": d["what"], "url": d["url"], "checked": str(d["checked"])})
            ds.sort(key=lambda d: d.get("date") or d["month"] + "-01")
            link = e.get("link") or {}
            assert re.fullmatch(r"[a-z0-9-]{1,80}", e["id"]) and str(link.get("url", "")).startswith("https://"), f"hub {h.get('id')} event {e['id']}: a race to plan for needs an id and an https organiser link"
            rs = out.setdefault(act, [])
            assert not any(r["id"] == e["id"] for r in rs), f"activity {act}: two races share the id {e['id']}"
            rs.append({"id": e["id"], "name": e["name"], "word": h.get("word") or "race", "url": link["url"],
                       "day": day.isoformat() if day else "", "dates": ds})
    return out

def prepare(chs: list[dict], root: Path = ROOT, today: dt.date | None = None):
    """Return (data, warnings). Raises AssertionError on a malformed planning field, as build.py does elsewhere."""
    today = today or dt.date.today()
    cfg = _load(root / "content" / "planner.yaml") or {}
    kinds, seasons = cfg.get("kinds") or {}, cfg.get("seasons") or {}
    warn: list[str] = []

    for k, v in kinds.items():
        assert v.get("label") and v.get("why") and isinstance(v.get("lead_weeks"), int) and v["lead_weeks"] >= 0, f"planner kind {k}: needs label, why, lead_weeks"
        assert "lead_weeks_local" not in v or (isinstance(v["lead_weeks_local"], int) and 0 <= v["lead_weeks_local"] <= v["lead_weeks"]), f"planner kind {k}: lead_weeks_local must be a whole number no bigger than lead_weeks"
        assert v.get("strands") and all(s in STRANDS for s in v["strands"]), f"planner kind {k}: strands must be from {STRANDS}"
    for phrase, m in seasons.items():
        assert m is None or _months_ok(m), f"planner season {phrase!r}: months must be distinct numbers 1-12, or null"

    # Step wording (static/planner.js): when and why only; what to do comes from the activity itself
    steps, notes = cfg.get("steps") or {}, cfg.get("notes") or {}
    at_ok = lambda a: isinstance(a, int) or a == "start" or bool(re.fullmatch(r"start\+\d+|lead\*(0(\.\d+)?|1(\.0+)?)", str(a)))
    for k in STEP_KEYS:
        v = steps.get(k) or {}
        assert v.get("why"), f"planner steps.{k}: needs why"
        if k not in ("day_month", "day_month_begun", "day_span", "train_start", "book_window", "race_date", "race_month"): assert "at" in v and at_ok(v["at"]), f"planner steps.{k}: at must be days, 'start', 'start+N' or 'lead*F'"
        if k not in NO_TEXT + ("book_window",): assert v.get("text"), f"planner steps.{k}: needs text"
    for k in NOTE_KEYS: assert notes.get(k), f"planner notes.{k}: missing"
    # Where it is and getting there (Planner Plus day 8): the words, and the searches built from a place
    trip = cfg.get("trip") or {}
    for k in TRIP_KEYS: assert trip.get(k), f"planner trip.{k}: missing"
    tids = set()
    AREA_IDS = set(_areas(root))
    for l in trip.get("links") or []:
        assert l.get("id") and l["id"] not in tids and l.get("label") and l.get("why"), f"planner trip link {l.get('id')}: needs a unique id, label and why"
        tids.add(l["id"])
        near = trip.get("near_q") or {}
        assert isinstance(near, dict) and all(isinstance(v, str) and v.strip() for v in near.values()), "planner trip.near_q: words for each {q_<key>}"
        ph = lambda u: set(re.findall(r"\{([^}]*)\}", u))
        okq = lambda x: x == "q" or (x.startswith("q_") and x[2:] in near)
        u = str(l.get("url", ""))
        assert u.startswith("https://") and all(okq(x) for x in ph(u)), f"planner trip link {l['id']}: url must be https:// and use only {{q}} or {{q_<key in trip.near_q>}}"
        assert l.get("section") in ("where", "getting", "stay", "eat", "near"), f"planner trip link {l['id']}: section is where, getting, stay, eat or near"
        if "url_dated" in l:
            d_ = str(l["url_dated"])
            assert l["section"] == "stay" and d_.startswith("https://") and {"in", "out"} <= ph(d_) and all(okq(x) or x in ("in", "out") for x in ph(d_)), f"planner trip link {l['id']}: url_dated is for stay links, https://, with {{in}} and {{out}}"
        # affiliate ids only where Robin has sent one: tours (Viator, GetYourGuide) under "While you're there" (day 10);
        # none yet for trains or hotels (RUNBOOK §6t)
        assert not l.get("aff") or (l["section"] == "near" and l["aff"] in TOUR_AFF), f"planner trip link {l['id']}: affiliate ids only on tour searches (section near, aff {'/'.join(TOUR_AFF)}); none yet for travel or hotels"
        c_ = l.get("countries")
        assert c_ == "any" or (isinstance(c_, list) and c_ and all(isinstance(x, str) and COUNTRY.fullmatch(x) for x in c_)), f"planner trip link {l['id']}: countries is any or a list of two-letter codes"
        a_ = l.get("areas")
        assert a_ is None or (isinstance(a_, list) and a_ and all(x in AREA_IDS for x in a_)), f"planner trip link {l['id']}: areas is a list of area ids from content/map_shapes.json (uk, us)"
    assert any(l["section"] == "where" for l in trip.get("links") or []), "planner trip: needs a map link (section: where)"
    yw = cfg.get("year") or {}   # Build my year for me (§6x rows 4-5)
    for k in YEAR_KEYS: assert isinstance(yw.get(k), str) and yw[k].strip(), f"planner year.{k}: missing"
    gy = cfg.get("gift_year") or {}   # §6x row 20: Give a plan, the words round a gift's ready-made year
    for k in GIFT_YEAR_KEYS: assert isinstance(gy.get(k), str) and gy[k].strip(), f"planner gift_year.{k}: missing"
    sw = cfg.get("story") or {}   # §6x row 22: Do what they did, the words round a story's one-press plan
    for k in STORY_KEYS: assert isinstance(sw.get(k), str) and sw[k].strip(), f"planner story.{k}: missing"
    plus = cfg.get("plus") or {}   # Planner Plus day 15: the two ways to plan, the paywall and the sample plan
    for k in PLUS_KEYS: assert isinstance(plus.get(k), str) and plus[k].strip(), f"planner plus.{k}: missing"
    sp = plus.get("sample_plan") or {}
    assert sp.get("activity") and sp.get("place") and all(re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(sp.get(k, ""))) for k in ("date", "made")), "planner plus.sample_plan: needs activity, place, date and made (YYYY-MM-DD)"
    assert str(sp["made"]) < str(sp["date"]) and (not sp.get("until") or str(sp["until"]) > str(sp["date"])), "planner plus.sample_plan: made before the date, until after it"
    pw = cfg.get("picks") or {}   # row 17: the words round an activity's reviewers' picks in the kit step
    for k in PICK_KEYS: assert isinstance(pw.get(k), str) and pw[k].strip(), f"planner picks.{k}: missing"
    shared_picks = _load(root / "content" / "picks.yaml") or {}
    kit_types = _kit_types(root)   # kit in the plan links to the reviewers' comparison where there is one (17 Dec 2026)
    busy = cfg.get("busy_day", 3)
    assert isinstance(busy, int) and 2 <= busy <= 10, "planner busy_day: a whole number from 2 to 10"
    begun = cfg.get("month_begun_days", 14)
    assert isinstance(begun, int) and 7 <= begun <= 28, "planner month_begun_days: a whole number from 7 to 28"

    # Engine events (engine/events/*.yaml): the only source of training plans.
    events = {}
    for f in sorted((root / "engine" / "events").glob("*.yaml")):
        e = _load(f) or {}
        eid = e.get("id") or f.stem
        w = e.get("weeks") or {}
        assert isinstance(w.get("default"), int) and isinstance(w.get("min"), int) and w["min"] <= w["default"], f"engine event {eid}: weeks.default and weeks.min needed"
        ks = e.get("key_session") or {}
        events[eid] = {"id": eid, "name": e.get("name", eid), "activity": e.get("activity"), "weeks": w["default"], "min_weeks": w["min"], "prerequisite": e.get("prerequisite", ""),
                       "key": ks.get("name", ""), "levels": {lv: _engine(root).fmt(ks["start"][lv], ks["unit"]) for lv in ("starter", "active", "advanced")}}
    by_act = {e["activity"]: e["id"] for e in events.values() if e.get("activity")}

    ids = {c["id"] for c in chs}
    part_in: dict = {}   # the other way round: the activities that are stops on this one
    for c in chs:
        if c.get("part_of"): part_in.setdefault(c["part_of"], set()).add(c["id"])
    for a, eid in by_act.items():
        if a not in ids: warn.append(f"engine event {eid} points at activity {a}, which is not in the catalogue")

    # Dated things (content/dates.yaml)
    dates = {}
    for d in (_load(root / "content" / "dates.yaml") or {}).get("dates") or []:
        a = d.get("activity")
        assert a in ids, f"dates.yaml: unknown activity {a}"
        assert _months_ok(d.get("months")) and d["months"], f"dates.yaml {a}: months must be distinct numbers 1-12"
        s = d.get("source") or {}
        assert str(s.get("url", "")).startswith("https://") and s.get("label") and s.get("checked"), f"dates.yaml {a}: source needs url, label, checked"
        if (today - dt.date.fromisoformat(str(s["checked"]))).days > 366: warn.append(f"dates.yaml {a}: last checked over a year ago; dates move, re-check it")
        nxt = None
        if d.get("next"):
            n = dt.date.fromisoformat(str(d["next"]))
            ns = d.get("next_source") or s
            assert str(ns.get("url", "")).startswith("https://"), f"dates.yaml {a}: next needs a next_source (or the main source) with a url"
            nxt = n.isoformat() if n >= today else None
        # A booking window for one year's date (Planner Plus, 17 Nov 2026, checkpoint item 2): which of the activity's
        # start steps it governs, not before `from` (a day, or a month when only the month is published) and not after
        # `by`, for the event on `for`. Sourced like everything else; dropped once that year's event has passed.
        bk = None
        if d.get("book"):
            b = d["book"]
            n_start = len(next(c for c in chs if c["id"] == a)["start"])
            assert isinstance(b.get("step"), int) and 0 <= b["step"] < n_start, f"dates.yaml {a}: book.step must be the index of one of the activity's start steps"
            assert b.get("from") or b.get("by"), f"dates.yaml {a}: book needs from or by"
            for k in ("from", "by"):
                assert not b.get(k) or re.fullmatch(r"\d{4}-\d{2}(-\d{2})?", str(b[k])), f"dates.yaml {a}: book.{k} must be YYYY-MM-DD or YYYY-MM"
            fr = str(b["from"]) + ("-01" if b.get("from") and len(str(b["from"])) == 7 else "") if b.get("from") else ""
            by = str(b["by"]) if b.get("by") else ""
            assert not by or len(by) == 10, f"dates.yaml {a}: book.by must be a day"
            assert not (fr and by) or fr <= by, f"dates.yaml {a}: book.from is after book.by"
            fo = str(b.get("for", ""))
            assert d.get("next") and fo == str(d["next"]), f"dates.yaml {a}: book.for must be the `next` date it belongs to"
            assert (by or fr) < fo, f"dates.yaml {a}: the booking window must be before the event"
            assert b.get("note"), f"dates.yaml {a}: book.note says what the page says about the window"
            bs = b.get("source") or {}
            assert str(bs.get("url", "")).startswith("https://") and bs.get("label") and bs.get("checked"), f"dates.yaml {a}: book.source needs url, label, checked"
            # §6x rows 8-9 (20 Dec 2026): `checked` and whether `from` is only a month, for email reminders (planner.js → reminders())
            if nxt: bk = {"step": b["step"], "from": fr, "by": by, "for": fo, "note": b["note"], "from_month": bool(b.get("from")) and len(str(b["from"])) == 7,
                          "source": {"label": bs["label"], "url": bs["url"], "checked": str(bs["checked"])}}
        # §6x row 19 (22 Dec 2026): where the `next` date was read and the day we checked it, so a "watch" can tell a member
        # once when a date checked after they asked appears (planner.js → watched()); "" when the page gave no checked day
        nsrc = None
        if nxt:
            ns = d.get("next_source") or s
            nsrc = {"label": ns.get("label") or s["label"], "url": ns["url"], "checked": str(ns.get("checked") or "")}
        dates[a] = {"months": d["months"], "note": d.get("note", ""), "next": nxt, "next_src": nsrc, "source": {"label": s["label"], "url": s["url"]}, "book": bk}

    out = []
    for c in chs:
        cid, kind = c["id"], c["kind"]
        assert isinstance(c.get("start"), list) and c["start"] and all(isinstance(x, str) for x in c["start"]), f"challenge {cid}: every start step must be plain text (quote a step that contains a colon)"
        assert kind in kinds, f"challenge {cid}: kind {kind} has no plan shape in content/planner.yaml"
        k = kinds[kind]
        # best months: explicit `when`, else a fixed date's months, else our reading of the season line
        if "when" in c:
            assert _months_ok(c["when"]), f"challenge {cid}: when must be distinct month numbers 1-12 (or [] for any time)"
            when, when_from = c["when"], "when"
        elif cid in dates:
            when, when_from = dates[cid]["months"], "dates"
        elif c.get("season"):
            if c["season"] in seasons:
                when, when_from = seasons[c["season"]] or [], "season"
            else:
                warn.append(f"challenge {cid}: season {c['season']!r} is not read in content/planner.yaml, so the planner treats it as any time")
                when, when_from = [], "unread"
        else:
            when, when_from = [], "any"
        # training: only from the engine
        eid = c.get("plan_event") or by_act.get(cid)
        if c.get("plan_event"):
            assert eid in events, f"challenge {cid}: plan_event {eid} is not in engine/events"
        ev = events.get(eid) if eid else None
        if "lead_weeks" in c:
            assert isinstance(c["lead_weeks"], int) and 0 <= c["lead_weeks"] <= 104, f"challenge {cid}: lead_weeks must be a whole number from 0 to 104"
            lead = c["lead_weeks"]
            if ev: assert lead >= ev["min_weeks"], f"challenge {cid}: lead_weeks {lead} is shorter than the engine's minimum for {eid} ({ev['min_weeks']})"
        else:
            local = c["time"] == "afternoon" and not c.get("places") and cid not in dates
            lead = ev["weeks"] if ev else k.get("lead_weeks_local", k["lead_weeks"]) if local else k["lead_weeks"]
        # The shorter local run-up for someone who lives in the area an afternoon is tied to (RUNBOOK §6x log, 29 Dec 2026,
        # evening): `lead_weeks_local` is for an afternoon "not tied to a far-off place", and a place in the reader's own area
        # is not far off for them. Only Build my year uses it, and only for that reader; never with a published date, an
        # engine event, an Event kind (they sell out), or an activity's own lead_weeks (set because it books up ahead).
        lead_local = None
        if "lead_weeks" not in c and not ev and kind != "event" and c["time"] == "afternoon" and c.get("places") and cid not in dates and "lead_weeks_local" in k:
            lead_local = k["lead_weeks_local"]
            assert lead_local <= lead, f"challenge {cid}: the local run-up is longer than the usual one"
        assert "kit_early" not in c or (c["kit_early"] is True and c.get("kit")), f"challenge {cid}: kit_early is true, and only with a kit list"
        if "start_at" in c:
            assert isinstance(c["start_at"], list) and len(c["start_at"]) == len(c["start"]) and all(x in START_AT for x in c["start_at"]), f"challenge {cid}: start_at needs one of {START_AT} per start step"
        # §6x row 18 (22 Dec 2026): `start_pick`, the start steps that are about choosing an event ("Pick a race in our
        # finder…"). A plan made from one event's page ("Plan this race / ride / swim") leaves them out: the reader has chosen.
        if "start_pick" in c:
            assert isinstance(c["start_pick"], list) and c["start_pick"] and all(isinstance(i, int) and 0 <= i < len(c["start"]) for i in c["start_pick"]), f"challenge {cid}: start_pick lists start step numbers (from 0)"
        where = None
        if "where" in c:   # the activity's own place (Planner Plus day 8), from its official page
            w = c["where"]
            assert isinstance(w, dict) and set(w) <= {"town", "venue", "postcode", "country", "note", "source"}, f"challenge {cid}: where takes town, venue, postcode, country, note, source"
            assert isinstance(w.get("town"), str) and w["town"].strip(), f"challenge {cid}: where needs a town"
            assert isinstance(w.get("country"), str) and COUNTRY.fullmatch(w["country"]), f"challenge {cid}: where.country is a two-letter code (GB, US, FR...)"
            for f_ in ("venue", "postcode", "note"):
                assert f_ not in w or (isinstance(w[f_], str) and w[f_].strip()), f"challenge {cid}: where.{f_} must be text"
            src = w.get("source") or {}
            assert str(src.get("url", "")).startswith("https://") and src.get("label") and src.get("checked"), f"challenge {cid}: where needs a source with url, label and checked (the official page it came from)"
            dt.date.fromisoformat(str(src["checked"]))
            where = {"town": w["town"], "venue": w.get("venue", ""), "postcode": w.get("postcode", ""), "country": w["country"], "note": w.get("note", ""),
                     "source": {"label": src["label"], "url": src["url"], "checked": str(src["checked"])}}
        # "Find one near you" (improvements by 1 Jan 2027, item 1(1); first built 23 Nov 2026): the official finders that
        # search by place, each opened in a session (`checked`). A plain link: the member types their own town or
        # postcode on the finder's page (no finder with a place in its address has been checked yet). No affiliate ids.
        finders = []
        for f_ in c.get("finders") or []:
            assert isinstance(f_, dict) and set(f_) <= {"label", "url", "why", "region", "checked"}, f"challenge {cid}: a finder takes label, url, why, region, checked"
            assert f_.get("label") and f_.get("why") and str(f_.get("url", "")).startswith("https://"), f"challenge {cid}: a finder needs label, why and an https:// url"
            assert f_.get("region", "any") in ("uk", "us", "any"), f"challenge {cid}: finder region is uk, us or any"
            assert not re.search(r"amazon\.|[?&](tag|aid|partner_id|ref)=", f_["url"]), f"challenge {cid}: no affiliate links in finders"
            dt.date.fromisoformat(str(f_.get("checked")))
            finders.append({"label": f_["label"], "url": f_["url"], "why": f_["why"], "region": f_.get("region", "any")})
        fnd = {f_["url"].lower().rstrip("/") for f_ in finders}
        regs = c.get("regions") or []
        country = where["country"] if where else "GB" if regs == ["uk"] else "US" if regs == ["us"] else ""
        strands = list(k["strands"])
        if ev and "train" not in strands: strands.insert(1, "train")
        if c.get("book") and "book" not in strands: strands.insert(0, "book")
        if c.get("kit") and "kit" not in strands: strands.append("kit")
        assert isinstance(c.get("safety", ""), str), f"{cid}: safety must be one line of text, not a list"
        # The cheapest way to try it once (RUNBOOK §6x, Robin 17 Dec 2026: "under £20 etc. One off tasters"): the price exactly
        # as the provider's own page shows it, with that page and the day it was read. Never estimated. "Under £20 / $25" in
        # Build my year uses only these prices and cost: free; an activity without one is never shown there.
        # The fewest days in a row the activity itself takes, from its own text (a 6-day trail, a 2-day course, a stay with a
        # night away). Build my year leaves anything over 1 out of "A day trip" and tasters, and anything over 3 out of "A
        # weekend at most" (RUNBOOK §6x, 26 Dec 2026). Only for things that take some days; no shorter way may be on the page.
        md = c.get("min_days")
        if md is not None:
            assert isinstance(md, int) and not isinstance(md, bool) and 2 <= md <= 60, f"challenge {cid}: min_days is a whole number of days, 2 to 60"
            assert c["time"] in ("days", "weeks"), f"challenge {cid}: min_days goes only with time: days or weeks"
        # Done only at the sea, by its own text (rockpooling, sea fishing, a coastwatch lookout): not "close to home", an
        # afternoon or a taster for someone whose area has no sea coast (RUNBOOK §6x log, 27 Dec 2026). Only for an activity
        # tied to no place (a tied one is already placed); never for one its own text says can also be done on a lake or in a pool.
        # part_of (RUNBOOK §6x log, 1 Jan 2027): a stop on another activity's route, as both activities' own text says
        # (USS Constitution is on the Freedom Trail), so Build my year never offers both in one year
        if "part_of" in c:
            assert c["part_of"] in ids and c["part_of"] != cid, f"challenge {cid}: part_of must name another activity"
        if "coast" in c:
            assert c["coast"] is True, f"challenge {cid}: coast is only ever true (leave it out otherwise)"
            assert not c.get("places") and not c.get("where"), f"challenge {cid}: coast is for an activity tied to no place"
        tr = None
        if "try" in c:
            t_ = c["try"]
            assert isinstance(t_, dict) and set(t_) <= {"what", "gbp", "usd", "from", "url", "label", "checked"}, f"challenge {cid}: try takes what, gbp, usd, from, url, label, checked"
            assert isinstance(t_.get("what"), str) and t_["what"].strip(), f"challenge {cid}: try needs what (e.g. one taster session)"
            assert "gbp" in t_ or "usd" in t_, f"challenge {cid}: try needs gbp or usd, as the provider's page gives it"
            for cur in ("gbp", "usd"):
                assert cur not in t_ or (isinstance(t_[cur], (int, float)) and not isinstance(t_[cur], bool) and 0 <= t_[cur] <= 10000), f"challenge {cid}: try.{cur} must be a price in {cur.upper()}"
            assert str(t_.get("url", "")).startswith("https://") and t_.get("label"), f"challenge {cid}: try needs the provider's page (url, label)"
            assert not (t_.get("from") and 0 in (t_.get("gbp"), t_.get("usd"))), f"challenge {cid}: a price of 0 (no fee) cannot be 'from'"
            ck = dt.date.fromisoformat(str(t_.get("checked")))
            if (today - ck).days > 183: warn.append(f"challenge {cid}: try price last checked over six months ago; re-check it on the provider's page")
            tr = {"what": t_["what"], "url": t_["url"], "label": t_["label"], "checked": ck.isoformat(), "from": bool(t_.get("from")),
                  **({"gbp": t_["gbp"]} if "gbp" in t_ else {}), **({"usd": t_["usd"]} if "usd" in t_ else {})}
        # the countries an activity's place is in, for Build my year's "abroad" and "away" (UK area keys are lower case,
        # US states two capitals, Canadian provinces CA-xx, other countries their three-letter code as on the map)
        pcs = sorted({_place_country(pl) for pl in (c.get("places") or [])} | ({where["country"]} if where else set()))
        # named_in (RUNBOOK §6x log, 2 Jan 2027): the title and first step name a place in this one country (Jodrell Bank,
        # the Kennedy Space Center, Leicester's Diwali); `places` in other countries are alternatives the page mentions. Build
        # my year then treats it as being in that country only (a West Virginian's day trip was "See the Lovell Telescope at
        # Jodrell Bank"); its page, map and nearby lists keep every place. Only where the title itself names the place.
        ypl = None
        if "named_in" in c:
            ni = c["named_in"]
            assert isinstance(ni, str) and ni in pcs and len(pcs) > 1, f"challenge {cid}: named_in must be one of the countries of its places, and it needs places in another country too"
            ypl = [pl for pl in (c.get("places") or []) if _place_country(pl) == ni]
            pcs = [ni]
        out.append({
            "id": cid, "title": c["title"], "category": c["category"], "kind": kind, "effort": c["effort"], "time": c["time"], "cost": c["cost"], "regions": list(c.get("regions") or []), "pcs": pcs, **({"try": tr} if tr else {}), **({"min_days": md} if md else {}), **({"coast": True} if c.get("coast") else {}), **({"with": sorted(({c["part_of"]} if c.get("part_of") else set()) | part_in.get(cid, set()))} if c.get("part_of") or cid in part_in else {}), **({"lead_local": lead_local} if lead_local is not None else {}), **({"yplaces": ypl} if ypl is not None else {}),
            "when": sorted(when), "when_from": when_from, "season": c.get("season", ""),
            "lead_weeks": lead, "strands": strands, "event": ({"id": ev["id"], "name": ev["name"], "weeks": ev["weeks"], "min_weeks": ev["min_weeks"], "prerequisite": ev["prerequisite"], "key": ev["key"], "levels": ev["levels"]} if ev else None),
            "dates": dates.get(cid), "place_tied": bool(c.get("places")), "places": list(c.get("places") or []),
            "where": where, "country": country, "area": c.get("place_label", ""),
            "start": c["start"], "start_at": c.get("start_at"), "start_pick": c.get("start_pick") or [], "kit_early": bool(c.get("kit_early")), "safety": c.get("safety", ""),
            "links": [{"label": l["label"], "url": l["url"], "region": l.get("region", "any")} for l in c["links"] if l["url"].lower().rstrip("/") not in fnd],
            "finders": finders,
            "book": [{"label": b["label"], "why": b["why"], "url": b["url"], "aff": b.get("aff")} for b in c.get("book") or []],
            "kit": [dict({"name": x["name"], "why": x["why"], "url": x["url"]}, **({"type": kit_types[_kit_norm(x["name"])]} if _kit_norm(x["name"]) in kit_types else {})) for x in c.get("kit") or []],
            "inspire": [{"person": x["person"], "title": x["title"], "outlet": x["outlet"], "url": x["url"], "line": x["line"]} for x in c.get("inspire") or [] if x.get("kind") == "read"],
            "reading": [{"title": x["title"], "author": x["author"], "what": x["what"], "url": x["url"], "amazon": x["amazon"]} for x in c.get("reading") or []],
            "picks": _picks(c, shared_picks),
        })
    # Planner Plus day 10: "While you're there" (other activities tied to the same area: same `places` key; not a weekly
    # habit, which is not something you do on a trip) and "Goes well with" (the activity's `related`, then the activities
    # that list it as related, then the rest of its collection). Ids only; the pages look up titles and plans.
    # Season (Robin's "make the most of the year"; found 19 Nov 2026): a nearby activity that can never happen in the same
    # months as this one (Hogmanay or Celtic Connections offered on an August Fringe trip) is left out. An empty `when`
    # means any month. DDRPlan.extras() also drops one that is out of season for the plan's own dates.
    area_names = _areas(root)
    by_c = {c["id"]: c for c in chs}
    months = {a["id"]: set(a["when"]) for a in out}
    for a in out:
        c = by_c[a["id"]]
        mine = list(c.get("places") or [])
        near = []
        if mine:
            for m in chs:
                if m is c or m.get("kind") == "habit": continue
                if months[c["id"]] and months[m["id"]] and not (months[c["id"]] & months[m["id"]]): continue
                shared = [pl for pl in mine if pl in (m.get("places") or [])]
                if shared: near.append((-len(shared), m.get("time") != "afternoon", m["title"].lower(), m["id"], area_names.get(shared[0], shared[0])))
        a["nearby"] = [[x[3], x[4]] for x in sorted(near)[:NEAR_MAX]]
        goes = []
        for r in c.get("related") or []:
            assert r in by_c and r != c["id"], f"challenge {c['id']}: related id {r} does not exist"
            if r not in goes: goes.append(r)
        goes += [m["id"] for m in chs if m is not c and c["id"] in (m.get("related") or []) and m["id"] not in goes]
        if c.get("collection"):
            goes += [m["id"] for m in chs if m is not c and m.get("collection") == c["collection"] and m["id"] not in goes]
        a["goes"] = goes[:GOES_MAX]
    # Race entry and ballot dates (2 Dec 2026): attached only where there are some, to keep the file small
    for act, rs in race_entries(root, today).items():
        a = next((x for x in out if x["id"] == act), None)
        if a is not None: a["races"] = rs
        else: warn.append(f"race entry dates point at activity {act}, which is not in the catalogue")
    data = {"version": 1, "built": today.isoformat(),
            "kinds": {k: {"label": v["label"], "why": v["why"], "why_train": v.get("why_train", ""), "lead_weeks": v["lead_weeks"], "strands": v["strands"]} for k, v in kinds.items()},
            "steps": steps, "notes": notes, "trip": trip, "picks": {k: pw[k] for k in PICK_KEYS}, "plus": {k: v for k, v in (cfg.get("plus") or {}).items() if k != "sample_plan"}, "sample": (cfg.get("plus") or {}).get("sample_plan"), "busy": busy, "begun_days": begun, "year": {k: yw[k] for k in YEAR_KEYS}, "gift_year": {k: gy[k] for k in GIFT_YEAR_KEYS}, "story": {k: sw[k] for k in STORY_KEYS}, "events": events, "activities": out}
    return data, warn


def _place_country(pl: str) -> str:
    """The country of a `places` key: UK area keys are lower case (GB), US states two capitals (US), Canadian provinces
    CA-xx and CAN (CA), and any other country its three-letter code as on the World map (GBR and USA folded in)."""
    if pl.islower(): return "GB"
    if re.fullmatch(r"[A-Z]{2}", pl): return "US"
    if pl.startswith("CA-") or pl == "CAN": return "CA"
    return {"GBR": "GB", "USA": "US"}.get(pl, pl)


def _areas(root: Path = ROOT) -> dict:
    """Area key → name, from content/map_shapes.json (the same names build.py shows as an activity's place label)."""
    shapes = _load(root / "content" / "map_shapes.json") or {}
    return {a["id"]: a["name"] for k in ("uk", "us", "ca", "world") for a in (shapes.get(k) or {}).get("areas", [])
            if not (k == "world" and a["id"] in ("GBR", "USA"))}


_ENG = {}
def _engine(root: Path = ROOT):
    """tools/engine.py, loaded once (it is a script, not a package)."""
    if root not in _ENG:
        import importlib.util as ilu
        spec = ilu.spec_from_file_location("ddr_engine", root / "tools" / "engine.py")
        m = ilu.module_from_spec(spec); spec.loader.exec_module(m); _ENG[root] = m
    return _ENG[root]


def training(data: dict, root: Path = ROOT) -> dict:
    """The engine's dated-training data (tools/engine.py export()) for every event an activity plans with: one file each,
    dist/planner/training/<event>.json, loaded by the planner pages only when a plan has training (RUNBOOK §6s, day 6)."""
    eng = _engine(root)
    out = {}
    for a in data["activities"]:
        e = a.get("event")
        if e and e["id"] not in out:
            x = eng.export(e["id"])
            assert x["min"] == e["min_weeks"] and x["default"] == e["weeks"], f"engine event {e['id']}: export and planner disagree on weeks"
            for k, p in x["plans"].items():
                for wk in p["weeks"]:
                    assert all(s[0] in (1, 2, 3, 5, 6) and x["t"][s[2]] for s in wk[2]), f"engine event {e['id']} {k}: a session with no day or no words"
            out[e["id"]] = x
    return out


if __name__ == "__main__":
    import collections, json, sys
    chs = _load(ROOT / "content" / "challenges.yaml")
    data, warn = prepare(chs)
    if "--json" in sys.argv:   # for tools/test_planner.js (with the engine's training, which the site serves separately)
        data["training"] = training(data)
        print(json.dumps(data, ensure_ascii=False)); sys.exit(0)
    acts = data["activities"]
    print(f"{len(acts)} activities ready to plan")
    print("best months from:", dict(collections.Counter(a["when_from"] for a in acts)))
    print("with an engine training plan:", [a["id"] for a in acts if a["event"]])
    print("with a fixed date:", [a["id"] for a in acts if a["dates"]])
    print("with something else in the same area:", sum(1 for a in acts if a["nearby"]), "· with goes-well-with:", sum(1 for a in acts if a["goes"]))
    by_m = collections.Counter(m for a in acts for m in a["when"])
    print("month-bound activities per month:", {m: by_m[m] for m in range(1, 13)})
    tr = training(data)
    print("dated training from the engine:", {k: f"{v['min']}-{v['default']} weeks, {len(v['plans'])} plans" for k, v in tr.items()})
    for w in warn: print("LIST WARNING:", w)

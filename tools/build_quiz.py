#!/usr/bin/env python3
"""Daily quiz (RUNBOOK §6y): five questions a day from our own stories.

  python tools/build_quiz.py --check          validate content/quiz.yaml against the articles
  python tools/build_quiz.py --extend 60      schedule days up to 60 days ahead of today in content/quiz_days.json

Rules: a day already in quiz_days.json is never changed (people may be part-way through it). Each day has five
questions from five different stories. A question is not used again within REPEAT_GAP days. New questions are used
before old ones come round again. Standard library plus PyYAML (already a build dependency).
"""
import argparse, datetime as dt, hashlib, json, random, sys
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parent.parent
BANK = ROOT / "content" / "quiz.yaml"
DAYS = ROOT / "content" / "quiz_days.json"
PER_DAY, REPEAT_GAP = 5, 60


def load_bank():
    return [q for q in (yaml.safe_load(BANK.read_text(encoding="utf-8")) or [])]


def story_slugs():
    """slug -> (kind, title) for every published article."""
    out = {}
    for f in (ROOT / "content" / "articles").glob("*.md"):
        fm = yaml.safe_load(f.read_text(encoding="utf-8").split("---", 2)[1]) or {}
        if fm.get("draft"):
            continue
        out[str(fm.get("slug") or f.stem)] = (fm.get("kind", "story"), fm.get("title", ""))
    return out


def validate(bank, slugs):
    errs, ids = [], set()
    for q in bank:
        i = q.get("id")
        if not i or i in ids:
            errs.append(f"duplicate or missing id: {i}")
        ids.add(i)
        for k in ("slug", "q", "a", "wrong", "why"):
            if not q.get(k):
                errs.append(f"{i}: missing {k}")
        if q.get("slug") not in slugs:
            errs.append(f"{i}: no article with slug {q.get('slug')}")
        elif slugs[q["slug"]][0] != "story":
            errs.append(f"{i}: {q['slug']} is not a story")
        w = [str(x) for x in (q.get("wrong") or [])]
        if len(w) != 3 or len(set(w)) != 3 or str(q.get("a")) in w:
            errs.append(f"{i}: needs three different wrong answers, none equal to the answer")
    return errs


def live(bank):
    return [q for q in bank if not q.get("retired")]


def extend(days_ahead, today=None):
    today = today or dt.date.today()
    bank = live(load_bank())
    sched = json.loads(DAYS.read_text()) if DAYS.exists() else {}
    last_used = {}
    for d in sorted(sched):
        for i in sched[d]:
            last_used[i] = d
    d = max([today] + [dt.date.fromisoformat(x) + dt.timedelta(days=1) for x in sched])
    end = today + dt.timedelta(days=days_ahead)
    added = 0
    while d <= end:
        rnd = random.Random("quiz-" + d.isoformat())
        cutoff = (d - dt.timedelta(days=REPEAT_GAP)).isoformat()
        fresh = [q for q in bank if q["id"] not in last_used]
        old = sorted([q for q in bank if q["id"] in last_used and last_used[q["id"]] < cutoff], key=lambda q: last_used[q["id"]])
        rnd.shuffle(fresh)
        pick, seen = [], set()
        for q in fresh + old:
            if q["slug"] in seen:
                continue
            pick.append(q); seen.add(q["slug"])
            if len(pick) == PER_DAY:
                break
        if len(pick) < PER_DAY:
            print(f"QUIZ WARNING: not enough questions to fill {d}: add questions to content/quiz.yaml (RUNBOOK §6y).")
            break
        sched[d.isoformat()] = [q["id"] for q in pick]
        for q in pick:
            last_used[q["id"]] = d.isoformat()
        d += dt.timedelta(days=1); added += 1
    DAYS.write_text(json.dumps(dict(sorted(sched.items())), indent=0, separators=(",", ":")) + "\n")
    return added, max(sched) if sched else None


def options(q, date):
    """The four options in a fixed order for that day (the same for everyone), and where the answer is."""
    opts = [str(q["a"])] + [str(w) for w in q["wrong"]]
    seed = int(hashlib.sha1((date + q["id"]).encode()).hexdigest()[:8], 16)
    random.Random(seed).shuffle(opts)
    return opts, opts.index(str(q["a"]))


def day_payload(date, ids, bank_by_id, article_by_slug):
    qs = []
    for i in ids:
        q = bank_by_id.get(i)
        a = article_by_slug.get(q["slug"]) if q else None
        if not q or not a:
            raise ValueError(f"quiz {date}: question {i} or its article is missing")
        opts, k = options(q, date)
        qs.append({"q": q["q"], "o": opts, "k": k, "why": q["why"], "url": a["url"], "title": a["title"]})
    return {"d": date, "qs": qs}


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--extend", type=int)
    a = ap.parse_args()
    bank = load_bank()
    errs = validate(bank, story_slugs())
    for e in errs:
        print("QUIZ ERROR:", e)
    if errs:
        sys.exit(1)
    print(f"quiz bank: {len(bank)} questions ({len(live(bank))} live) from {len({q['slug'] for q in bank})} stories: OK")
    if a.extend:
        n, last = extend(a.extend)
        print(f"scheduled {n} new days; the schedule now runs to {last}")

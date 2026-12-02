"""Fetch one race route from OpenStreetMap and its terrain from open elevation tiles.

Prototype for the race map (Robin, 2 Dec 2026). Runs in GitHub Actions, because the cloud
session cannot reach OpenStreetMap or the terrain tiles.

Sources (both open):
- Route line: OpenStreetMap hiking relation (ODbL, "(c) OpenStreetMap contributors").
- Heights and hillshade: AWS Terrain Tiles (Mapzen/Tilezen terrarium format; SRTM, GMTED,
  ETOPO1, EU-DEM and others; see https://github.com/tilezen/joerd/blob/master/docs/attribution.md).

Usage: python tools/routes/fetch_route.py <out_id> "<relation name>" <south,west,north,east search box>
Writes tools/routes/out/<out_id>.json and <out_id>-terrain.png
"""
import io, json, math, sys, time, os
import requests
import numpy as np
from PIL import Image

UA = {"User-Agent": "dontdieretired.com race-map prototype (github.com/RRHutchins/dontdieretired)"}
OVERPASS = "https://overpass-api.de/api/interpreter"
TILE = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
OUT = os.path.join(os.path.dirname(__file__), "out")


MIRRORS = [OVERPASS, "https://overpass.private.coffee/api/interpreter", "https://overpass.kumi.systems/api/interpreter",
           "https://maps.mail.ru/osm/tools/overpass/api/interpreter"]


def overpass(q):
    for i in range(8):
        url = MIRRORS[i % len(MIRRORS)]
        try:
            r = requests.post(url, data={"data": q}, headers=UA, timeout=180)
            print(url, r.status_code)
            if r.status_code == 200:
                return r.json()
        except requests.RequestException as ex:
            print(url, ex)
        time.sleep(10 * (i + 1))
    sys.exit("Overpass unavailable")


def hav(a, b):
    R = 6371008.8
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def stitch(ways):
    """Join way geometries into the longest single line by matching end points."""
    segs = [[(p["lat"], p["lon"]) for p in w["geometry"]] for w in ways if w.get("geometry")]
    segs = [s for s in segs if len(s) > 1]
    lines = []
    while segs:
        line = segs.pop(0)
        grown = True
        while grown:
            grown = False
            for i, s in enumerate(segs):
                if s[0] == line[-1]: line += s[1:]
                elif s[-1] == line[-1]: line += s[::-1][1:]
                elif s[-1] == line[0]: line = s + line[1:]
                elif s[0] == line[0]: line = s[::-1] + line[1:]
                else: continue
                segs.pop(i); grown = True; break
        lines.append(line)
    lines.sort(key=lambda l: -sum(hav(l[i], l[i + 1]) for i in range(len(l) - 1)))
    # join remaining pieces to the main line if their ends are close (gaps in the mapping)
    main = lines[0]
    rest = lines[1:]
    changed = True
    while changed and rest:
        changed = False
        for i, l in enumerate(rest):
            opts = [(hav(main[-1], l[0]), "ea"), (hav(main[-1], l[-1]), "eb"), (hav(main[0], l[-1]), "sa"), (hav(main[0], l[0]), "sb")]
            d, k = min(opts)
            if d < 3000:
                if k == "ea": main = main + l
                elif k == "eb": main = main + l[::-1]
                elif k == "sa": main = l + main
                else: main = l[::-1] + main
                rest.pop(i); changed = True; break
    return main, len(rest)


def rel_ways(r_id, depth=0):
    r = requests.get(f"https://api.openstreetmap.org/api/0.6/relation/{r_id}/full.json", headers=UA, timeout=180)
    print("osm api", r_id, r.status_code, len(r.content))
    els = r.json()["elements"]
    nodes = {e["id"]: e for e in els if e["type"] == "node"}
    wd = {e["id"]: e for e in els if e["type"] == "way"}
    relm = next(e for e in els if e["type"] == "relation" and e["id"] == r_id)
    out = []
    for m in relm["members"]:
        if m["type"] == "way" and m["ref"] in wd and m.get("role", "") in ("", "main", "forward", "backward"):
            out.append({"geometry": [{"lat": nodes[n]["lat"], "lon": nodes[n]["lon"]} for n in wd[m["ref"]]["nodes"] if n in nodes]})
        elif m["type"] == "relation" and depth < 2 and m.get("role", "") in ("", "main", "section", "stage"):
            time.sleep(1)
            out += rel_ways(m["ref"], depth + 1)
    return out


def lonlat_to_px(lon, lat, z):
    n = 2 ** z * 256
    x = (lon + 180) / 360 * n
    y = (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n
    return x, y


_cache = {}
def tile(z, x, y):
    k = (z, x, y)
    if k not in _cache:
        r = requests.get(TILE.format(z=z, x=x, y=y), headers=UA, timeout=60)
        r.raise_for_status()
        a = np.asarray(Image.open(io.BytesIO(r.content)).convert("RGB")).astype(np.float64)
        _cache[k] = (a[:, :, 0] * 256 + a[:, :, 1] + a[:, :, 2] / 256 - 32768).astype(np.float32)
    return _cache[k]


def mosaic(z, x0, y0, x1, y1):
    rows = []
    for ty in range(y0, y1 + 1):
        rows.append(np.hstack([tile(z, tx, ty) for tx in range(x0, x1 + 1)]))
    return np.vstack(rows)


def main():
    out_id, name, box = sys.argv[1], sys.argv[2], sys.argv[3]
    os.makedirs(OUT, exist_ok=True)
    rid, line, left = None, None, 0
    # 1) Waymarked Trails (built on OpenStreetMap) gives the relation id and an ordered line, superroutes included
    try:
        r = requests.get("https://hiking.waymarkedtrails.org/api/v1/list/search", params={"query": name, "limit": 10}, headers=UA, timeout=60)
        print("wmt search", r.status_code, r.text[:600])
        hits = [h for h in r.json().get("results", []) if (h.get("name") or "").strip().lower() == name.lower()]
        best = None
        for h in hits[:4]:
            cand = h["id"]
            try:
                ws = rel_ways(cand)
                ln, lf = stitch(ws)
                L = sum(hav(ln[i], ln[i + 1]) for i in range(len(ln) - 1))
                print("candidate", cand, "ways", len(ws), "km", round(L / 1000, 1), "unjoined", lf)
                if best is None or L > best[0]:
                    best = (L, cand, ln, lf)
            except Exception as ex:
                print("candidate failed", cand, ex)
        if best:
            _, rid, line, left = best
    except Exception as ex:
        print("wmt failed", ex)
    # 2) the OpenStreetMap API itself: the relation with all its ways and nodes
    if line is None and rid:
        try:
            ways = rel_ways(rid)
            print("member ways", len(ways))
            line, left = stitch(ways)
        except Exception as ex:
            print("osm api failed", ex)
    # 3) fall back to Overpass
    if line is None:
        rels = overpass(f'[out:json][timeout:170];relation["route"~"hiking|foot"]["name"="{name}"]({box});out tags;')["elements"]
        if not rels:
            sys.exit(f"no relation named {name}")
        rid = rels[0]["id"]
        data = overpass(f'[out:json][timeout:170];relation({rid});(way(r);relation(r);way(r););out geom;')
        line, left = stitch([e for e in data["elements"] if e["type"] == "way"])
    rel = {"id": rid, "tags": {"name": name}}
    print("relation", rid, "points", len(line), "unjoined pieces", left)

    # orient the line in the race's direction: the end nearer the given start point comes first
    if len(sys.argv) > 4:
        st0 = tuple(float(v) for v in sys.argv[4].split(","))
        if hav(line[0], st0) > hav(line[-1], st0):
            line = line[::-1]
    # resample at exactly every STEP metres along the line, interpolating between OSM nodes
    STEP = 20.0
    seg = [hav(a, b) for a, b in zip(line, line[1:])]
    tot = sum(seg)
    dense, dd = [], []
    k, run = 0, 0.0
    t = 0.0
    while t <= tot:
        while k < len(seg) - 1 and run + seg[k] < t:
            run += seg[k]; k += 1
        f = 0 if seg[k] == 0 else min(1, (t - run) / seg[k])
        a_, b_ = line[k], line[k + 1]
        dense.append((a_[0] + (b_[0] - a_[0]) * f, a_[1] + (b_[1] - a_[1]) * f)); dd.append(t)
        t += STEP
    dense.append(line[-1]); dd.append(tot)

    # heights 1: AWS Terrain Tiles at z14 (about 9.5 m a pixel at the equator, 5 to 6 m in Britain), bilinear
    zh = 14
    def tt_height(lat, lon):
        x, y = lonlat_to_px(lon, lat, zh)
        x -= 0.5; y -= 0.5
        i0, j0 = int(math.floor(y)), int(math.floor(x)); fy, fx = y - i0, x - j0
        def px(i, j):
            return tile(zh, j // 256, i // 256)[i % 256, j % 256]
        return float(px(i0, j0) * (1 - fx) * (1 - fy) + px(i0, j0 + 1) * fx * (1 - fy) + px(i0 + 1, j0) * (1 - fx) * fy + px(i0 + 1, j0 + 1) * fx * fy)
    ele = [tt_height(la, lo) for la, lo in dense]
    print("terrain tiles fetched", len(_cache))
    _cache.clear()

    # heights 2 (independent check): Copernicus GLO-30 DEM, 1-degree COG tiles on AWS open data
    cop = None
    try:
        import rasterio
        groups = {}
        for idx, (la, lo) in enumerate(dense):
            groups.setdefault((math.floor(la), math.floor(lo)), []).append(idx)
        cop = [None] * len(dense)
        for (la0, lo0), ids in groups.items():
            nm = f"Copernicus_DSM_COG_10_{'N' if la0 >= 0 else 'S'}{abs(la0):02d}_00_{'E' if lo0 >= 0 else 'W'}{abs(lo0):03d}_00_DEM"
            url = f"/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com/{nm}/{nm}.tif"
            with rasterio.open(url) as ds:
                arr = ds.read(1).astype(np.float32); inv = ~ds.transform
                for idx in ids:
                    la, lo = dense[idx]
                    c, r = inv * (lo, la); c -= 0.5; r -= 0.5
                    i0, j0 = int(math.floor(r)), int(math.floor(c)); fy, fx = r - i0, c - j0
                    i0 = min(max(i0, 0), arr.shape[0] - 2); j0 = min(max(j0, 0), arr.shape[1] - 2)
                    cop[idx] = float(arr[i0, j0] * (1 - fx) * (1 - fy) + arr[i0, j0 + 1] * fx * (1 - fy) + arr[i0 + 1, j0] * (1 - fx) * fy + arr[i0 + 1, j0 + 1] * fx * fy)
            print("copernicus tile", nm, len(ids))
    except Exception as ex:
        print("copernicus failed", ex); cop = None

    def climb_h(e, thr):
        """Total ascent and descent, counting a change only once it exceeds thr metres (removes data noise)."""
        up = dn = 0.0; ref = e[0]
        for v in e[1:]:
            if v - ref >= thr: up += v - ref; ref = v
            elif ref - v >= thr: dn += ref - v; ref = v
        return up, dn
    for thr in (0, 1, 2, 3, 5):
        u1, _ = climb_h(ele, thr); u2 = climb_h(cop, thr)[0] if cop else None
        print(f"climb threshold {thr} m: terrain tiles {u1:.0f} m, copernicus {u2 if u2 is None else round(u2)} m")
    THR = 3.0
    climb, descent = climb_h(ele, THR)
    climb_cop = climb_h(cop, THR)[0] if cop else None

    # known heights along the routes, to check the data (OS / Wikipedia summit heights)
    CHECKS = [("Devil's Staircase top", 56.6764, -4.9135, 550), ("Cross Fell", 54.7028, -2.4869, 893), ("Pen-y-ghent", 54.1564, -2.2489, 694),
              ("Great Shunner Fell", 54.3711, -2.2353, 716), ("Ditchling Beacon", 50.9013, -0.1063, 248), ("Lowther Hill", 55.3781, -3.7528, 725),
              ("Round Hill, Urra Moor", 54.4069, -1.0889, 454)]
    checks = []
    for nm_, la, lo, h in CHECKS:
        i = min(range(len(dense)), key=lambda q: hav(dense[q], (la, lo)))
        dist_m = hav(dense[i], (la, lo))
        if dist_m < 400:
            checks.append({"name": nm_, "published_m": h, "route_m": round(ele[i]), "copernicus_m": round(cop[i]) if cop else None, "metres_from_summit": round(dist_m)})
    print("checks", checks)

    # keep every 50 m for the page, with the climb so far at each point (so a cut route can read its own climb)
    keep = list(range(0, len(dense), 3)) + ([len(dense) - 1] if (len(dense) - 1) % 3 else [])
    cum_up = [0.0]; ref = ele[0]; up = 0.0
    for v in ele[1:]:
        if v - ref >= THR: up += v - ref; ref = v
        elif ref - v >= THR: ref = v
        cum_up.append(up)
    pts = [dense[i] for i in keep]
    dist = [dd[i] for i in keep]
    pele = [round(ele[i], 1) for i in keep]
    pup = [round(cum_up[i]) for i in keep]
    hi_i = max(range(len(ele)), key=lambda q: ele[q])

    # terrain image (hillshade + height tint) at z10 over the route box with a margin
    zt = 10
    lats = [p[0] for p in pts]; lons = [p[1] for p in pts]
    padlat = (max(lats) - min(lats)) * 0.08 + 0.05; padlon = (max(lons) - min(lons)) * 0.08 + 0.08
    S, N, W, E = min(lats) - padlat, max(lats) + padlat, min(lons) - padlon, max(lons) + padlon
    # widen the box so the picture is between 0.8 and 1.5 times as wide as it is tall (no empty bands on the page)
    for _ in range(2):
        ax0, ay1 = lonlat_to_px(W, S, zt); ax1, ay0 = lonlat_to_px(E, N, zt)
        ratio = (ax1 - ax0) / (ay1 - ay0)
        if ratio < 0.8:
            extra = (E - W) * (0.8 / ratio - 1) / 2; W -= extra; E += extra
        elif ratio > 1.5:
            mid = (S + N) / 2; half = (N - S) / 2 * ratio / 1.5; S, N = mid - half, mid + half
    x0, y1p = lonlat_to_px(W, S, zt); x1, y0p = lonlat_to_px(E, N, zt)
    tx0, ty0, tx1, ty1 = int(x0 // 256), int(y0p // 256), int(x1 // 256), int(y1p // 256)
    big = mosaic(zt, tx0, ty0, tx1, ty1)
    big = big[int(y0p - ty0 * 256):int(y1p - ty0 * 256), int(x0 - tx0 * 256):int(x1 - tx0 * 256)]
    # metres per pixel at mid latitude
    mpp = 156543.03 * math.cos(math.radians((S + N) / 2)) / 2 ** zt
    gy, gx = np.gradient(big, mpp)
    slope = np.arctan(np.hypot(gx, gy) * 1.6)
    aspect = np.arctan2(-gx, gy)
    az, alt = math.radians(315), math.radians(45)
    shade = np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect)
    shade = np.clip(shade, 0, 1)
    # height tint: sea, then low green to high brown/grey
    stops = [(-50, (168, 200, 224)), (0.5, (168, 200, 224)), (1, (200, 222, 186)), (150, (184, 210, 160)),
             (400, (214, 206, 160)), (700, (196, 170, 130)), (1000, (176, 160, 150)), (1400, (236, 236, 236))]
    h = np.clip(big, stops[0][0], stops[-1][0])
    rgb = np.zeros(big.shape + (3,))
    for c in range(3):
        rgb[:, :, c] = np.interp(h, [s[0] for s in stops], [s[1][c] for s in stops])
    sea = big <= 0.5
    k = 0.45 + 0.75 * shade
    k[sea] = 1.0
    img = np.clip(rgb * k[:, :, None], 0, 255).astype(np.uint8)
    im = Image.fromarray(img)
    big_side = max(im.width, im.height)
    if big_side > 1500:
        k = 1500 / big_side
        im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    im.save(os.path.join(OUT, f"{out_id}-terrain.jpg"), quality=82, optimize=True)

    res = {
        "id": out_id,
        "osm_relation": rel["id"],
        "osm_name": rel.get("tags", {}).get("name"),
        "unjoined_pieces": left,
        "length_km": round(dist[-1] / 1000, 1),
        "climb_m": round(climb), "descent_m": round(descent), "climb_copernicus_m": round(climb_cop) if climb_cop else None,
        "climb_method": "heights every 20 m along the line; a rise or fall counts once it passes 3 m",
        "high_m": round(ele[hi_i]), "high_km": round(dd[hi_i] / 1000, 2), "high_copernicus_m": round(max(cop)) if cop else None, "low_m": round(min(ele)),
        "checks": checks,
        "terrain_bounds": [S, W, N, E],
        "points": [[round(p[0], 5), round(p[1], 5), el, round(d / 1000, 3), u] for p, el, d, u in zip(pts, pele, dist, pup)],
        "sources": {
            "route": "OpenStreetMap relation %s, (c) OpenStreetMap contributors, ODbL" % rel["id"],
            "terrain": "AWS Terrain Tiles (Mapzen/Tilezen; SRTM, GMTED, ETOPO1, EU-DEM, UK lidar and others), zoom 14",
            "check": "Copernicus GLO-30 DEM (ESA, Copernicus programme), AWS open data",
        },
        "fetched": time.strftime("%Y-%m-%d"),
    }
    json.dump(res, open(os.path.join(OUT, f"{out_id}.json"), "w"))
    print({k: v for k, v in res.items() if k != "points"})


if __name__ == "__main__":
    main()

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
            if d < 400:
                if k == "ea": main = main + l
                elif k == "eb": main = main + l[::-1]
                elif k == "sa": main = l + main
                else: main = l[::-1] + main
                rest.pop(i); changed = True; break
    return main, len(rest)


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
        _cache[k] = a[:, :, 0] * 256 + a[:, :, 1] + a[:, :, 2] / 256 - 32768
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
        if hits:
            h = hits[0]; rid = h["id"]; kind = h.get("type", "relation")
            gj = None
            for path in ("geometry/geojson", "geometry"):
                g = requests.get(f"https://hiking.waymarkedtrails.org/api/v1/details/{kind}/{rid}/{path}", headers=UA, timeout=120)
                print("wmt geometry", path, g.status_code, len(g.content), g.text[:200])
                if g.status_code == 200:
                    gj = g.json(); break
            if gj is None:
                raise RuntimeError("no geometry")
            geoms = gj.get("features", [gj])
            parts = []
            for f in geoms:
                geo = f.get("geometry", f)
                if geo["type"] == "LineString": parts.append(geo["coordinates"])
                elif geo["type"] == "MultiLineString": parts += geo["coordinates"]
            # Waymarked Trails returns Web Mercator (EPSG:3857) in some versions: convert if values are large
            def ll(c):
                x, y = c[0], c[1]
                if abs(x) > 180 or abs(y) > 90:
                    return (math.degrees(2 * math.atan(math.exp(y / 6378137)) - math.pi / 2), math.degrees(x / 6378137))
                return (y, x)
            ways = [{"geometry": [{"lat": ll(c)[0], "lon": ll(c)[1]} for c in pt]} for pt in parts]
            line, left = stitch(ways)
    except Exception as ex:
        print("wmt failed", ex)
    # 2) the OpenStreetMap API itself: the relation with all its ways and nodes
    if line is None and rid:
        try:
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

    # resample every ~100 m
    # resample every ~100 m, keeping the true distance along the full line
    pts = [line[0]]; cum = [0.0]; acc = 0.0; tot = 0.0
    for a, b in zip(line, line[1:]):
        d = hav(a, b); acc += d; tot += d
        if acc >= 100:
            pts.append(b); cum.append(tot); acc = 0.0
    if pts[-1] != line[-1]: pts.append(line[-1]); cum.append(tot)
    if len(sys.argv) > 4:
        # run the line in the race's direction: the end nearer the given start point comes first
        st0 = tuple(float(v) for v in sys.argv[4].split(","))
        if hav(pts[0], st0) > hav(pts[-1], st0):
            pts = pts[::-1]; cum = [tot - c for c in cum[::-1]]

    # heights from terrain tiles at z12 (about 38 m per pixel at the equator, ~22 m in Scotland)
    zh = 12
    xs, ys = zip(*[lonlat_to_px(p[1], p[0], zh) for p in pts])
    tx0, ty0, tx1, ty1 = int(min(xs) // 256), int(min(ys) // 256), int(max(xs) // 256), int(max(ys) // 256)
    dem = mosaic(zh, tx0, ty0, tx1, ty1)
    ele = []
    for x, y in zip(xs, ys):
        px, py = x - tx0 * 256, y - ty0 * 256
        i, j = int(py), int(px)
        fy, fx = py - i, px - j
        v = (dem[i, j] * (1 - fx) * (1 - fy) + dem[i, j + 1] * fx * (1 - fy) + dem[i + 1, j] * (1 - fx) * fy + dem[i + 1, j + 1] * fx * fy)
        ele.append(round(float(v), 1))
    dist = cum
    # smooth heights a little before summing climb (tile noise inflates it)
    e = np.convolve(np.array(ele), np.ones(5) / 5, mode="same"); e[:2] = ele[:2]; e[-2:] = ele[-2:]
    diffs = np.diff(e)
    climb = float(diffs[diffs > 0].sum()); descent = float(-diffs[diffs < 0].sum())

    # terrain image (hillshade + height tint) at z10 over the route box with a margin
    zt = 10
    lats = [p[0] for p in pts]; lons = [p[1] for p in pts]
    padlat = (max(lats) - min(lats)) * 0.08 + 0.05; padlon = (max(lons) - min(lons)) * 0.08 + 0.08
    S, N, W, E = min(lats) - padlat, max(lats) + padlat, min(lons) - padlon, max(lons) + padlon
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
        "climb_m": round(climb), "descent_m": round(descent),
        "high_m": round(max(ele)), "low_m": round(min(ele)),
        "terrain_bounds": [S, W, N, E],
        "points": [[round(p[0], 5), round(p[1], 5), el, round(d / 1000, 2)] for p, el, d in zip(pts, ele, dist)],
        "sources": {
            "route": "OpenStreetMap relation %s, (c) OpenStreetMap contributors, ODbL" % rel["id"],
            "terrain": "AWS Terrain Tiles (Mapzen/Tilezen; SRTM, GMTED, ETOPO1, EU-DEM and others)",
        },
        "fetched": time.strftime("%Y-%m-%d"),
    }
    json.dump(res, open(os.path.join(OUT, f"{out_id}.json"), "w"))
    print({k: v for k, v in res.items() if k != "points"})


if __name__ == "__main__":
    main()

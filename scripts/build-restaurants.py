#!/usr/bin/env python3
"""Builds js/restaurants-nl.json, the restaurant list on the get-together form.

  python3 scripts/build-restaurants.py places.json towns.json

Both files come from OpenStreetMap's Overpass API (ODbL, credited on the form):
  places  nwr["amenity"~"^(restaurant|pub|bar|cafe)$"]["name"] in CA-NL, out center tags
  towns   place nodes and admin_level 8 boundaries in CA-NL, out geom tags
A row is [name, town, street address or ""]. The town is the one written on the
map entry, else the town boundary it sits in, else the nearest named place. An
address is never made up: with no house number on the map it stays empty.

restaurant-edits.json, next to this script, adds places the map is missing and
takes out ones that have closed. It is applied on every build.
"""
import json, math, os, re, sys

CHAINS = re.compile(r"^(tim horton|starbucks|robin'?s donuts|mcdonald|subway|a&w|burger king|kfc|wendy|dairy queen|canteen$|cafeteria$|water st\.variety)", re.I)
fix = lambda s: re.sub(r"\s+", " ", (s or "").replace("\u2019", "'").replace("\u2013", "-").replace("\u2014", "-")).strip()
at = lambda e: (e["lat"], e["lon"]) if "lat" in e else (e["center"]["lat"], e["center"]["lon"])

places = json.load(open(sys.argv[1]))["elements"]
towns = json.load(open(sys.argv[2]))["elements"]
nodes = [(fix(t["tags"]["name"]), t["lat"], t["lon"]) for t in towns if t["type"] == "node"]
areas = [t for t in towns if t["type"] == "relation" and t["tags"].get("name")]

def inside(area, la, lo):
    # Even-odd over every outer and inner segment, so split rings are fine
    hit = False
    for m in area.get("members", []):
        g = m.get("geometry") or []
        for a, b in zip(g, g[1:]):
            if (a["lat"] > la) != (b["lat"] > la) and lo < (b["lon"] - a["lon"]) * (la - a["lat"]) / (b["lat"] - a["lat"]) + a["lon"]:
                hit = not hit
    return hit

def town(e):
    t, (la, lo) = e["tags"], at(e)
    if t.get("addr:city"): return fix(re.sub(r",?\s*(NL|Newfoundland.*)$", "", t["addr:city"]))
    for a in areas:
        if inside(a, la, lo): return fix(re.sub(r"^(Town|City) of ", "", a["tags"]["name"]))
    return min(nodes, key=lambda n: math.hypot(n[1] - la, (n[2] - lo) * math.cos(math.radians(la))))[0]

rows = {}
for e in places:
    t = e["tags"]; name = fix(t["name"])
    if CHAINS.match(name) or any(k.startswith(("disused", "closed", "abandoned")) for k in t): continue
    where, num, street = town(e), fix(t.get("addr:housenumber")), fix(t.get("addr:street"))
    addr = f"{num} {street}, {where}, NL" if num and street else ""
    key = (re.sub(r"[^a-z0-9]", "", name.lower()), where, addr)
    rows[key] = [name, where, addr]
# Same name and town twice, once with an address: keep the one with it
full = {k[:2] for k in rows if k[2]}
edits = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "restaurant-edits.json")))
closed = {tuple(c) for c in edits["closed"]}
kept = [r for k, r in rows.items() if (k[2] or k[:2] not in full) and (r[0], r[1]) not in closed]
have = {(r[0].lower(), r[1]) for r in kept}
kept += [a for a in edits["add"] if (a[0].lower(), a[1]) not in have]
out = sorted(kept, key=lambda r: (r[1].lower(), r[0].lower()))
json.dump(out, open("js/restaurants-nl.json", "w"), ensure_ascii=False, separators=(",", ":"))
print(len(out), "places,", sum(1 for r in out if r[2]), "with a full address")

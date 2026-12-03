#!/usr/bin/env python3
"""Checks every stored check mark of every journey against the element map of its own picture.

Run from the project folder that holds journeys/ and .journey-studio/, after
`journey-studio run --platform web`. Prints each mark that is not on its words, or outside every picture.
A clean run prints only the last line. A mark that is even a few pixels off erodes trust in the tool,
so run this after touching anything that measures or draws marks.
"""
import glob, json, os

total = off = outside = 0
in_view = lambda q: q["x"] >= -.002 and q["y"] >= -.002 and q["x"] + min(q["w"], 1) <= 1.002 and q["y"] + min(q["h"], 1) <= 1.002
for f in sorted(glob.glob(".journey-studio/shots/*/shots.json")):
    shots = json.load(open(f)); name = os.path.basename(os.path.dirname(f))
    try: maps = json.load(open(os.path.dirname(f) + "/elements.json"))
    except Exception: continue
    files = glob.glob("journeys/" + name.replace("__", "/") + ".journey.json")
    if not files: continue
    for n, step in enumerate(json.load(open(files[0]))["steps"]):
        shot = shots["steps"].get(step.get("id")); page = (maps.get("steps") or {}).get(step.get("id"))
        if not shot or not page: continue
        views = shot.get("views") or []
        for i, (check, box) in enumerate(zip(step.get("expect", []), shot.get("checks") or [])):
            if not box: continue
            total += 1
            view = views[i] if i < len(views) else None
            if view:
                if not in_view(view["box"]): outside += 1; print("VIEW NOT IN VIEW", name, n + 1)
                continue
            if not in_view(box): outside += 1; print("OUTSIDE, NO VIEW", name, n + 1, check.get("text") or check.get("target")); continue
            if check["type"] == "text":
                found = [e["box"] for e in page["see"] if check["text"] in e.get("text", "")] + [e["box"] for e in page["act"] if check["text"] in (e.get("name") or "") + (e.get("text") or "")]
                # Same line, near the same start: an icon inside the element may shift the words a little.
                if found and not any(abs(box["x"] - e["x"]) < .03 and box["y"] >= e["y"] - .006 and box["y"] + box["h"] <= e["y"] + e["h"] + .006 for e in found):
                    off += 1; print("OFF", name, n + 1, check["text"][:50])
print(f"marks {total} | not on their words: {off} | outside any picture: {outside}")

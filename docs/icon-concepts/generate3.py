#!/usr/bin/env python3
"""Lumen app-icon concepts, round 3 — FRESH MOTIFS.

Round 1 was too sparse; round 2 proved bold-solid marks read best. Round 3 keeps
that weight but explores ten *new* ideas: editorial drop-cap, horizon-light,
press seal, lines-as-letter, the workhorse dot, ribbon, companion ring monogram,
envelope-of-light, crescent, and a dark-mode tile.

Still strictly faithful to DESIGN.md: near-monochrome warm ink (#111111) on warm
paper (#f4f4f2), serif (Didone / Newsreader feel), editorial, foundry quality.
No gradient, no glow, no shadow, no color. Light is shown as SHAPE, never as glow.
"""
import base64
import json
import os
import urllib.request
from concurrent.futures import ThreadPoolExecutor

API_KEY = os.environ["OPENAI_API_KEY"]
HERE = os.path.dirname(os.path.abspath(__file__))

STYLE = (
    "macOS app icon, rounded-square. The mark is BOLD and fills roughly 60-70% of "
    "the tile with strong visual weight and confident composition — premium, foundry / "
    "fine-press quality, NOT sparse, NOT a thin hairline floating in empty space. "
    "STRICTLY monochrome: solid warm ink (#111111) on warm off-white paper (#f4f4f2). "
    "Light is conveyed by SHAPE and contrast only — NO gradient, NO glow, NO drop shadow, "
    "NO neon, NO color besides ink and paper, NO photo texture, NO 3D bevel. Flat "
    "editorial vector with real craft."
)
INK_TILE = (
    "macOS app icon, rounded-square, the WHOLE tile is solid warm-black ink (#161618). The "
    "mark is reversed out in warm off-white (#f2f2f0), bold and filling ~65% of the tile. "
    "NO gradient, NO glow, NO shadow, NO texture, NO color. Flat editorial vector, premium "
    "foundry quality."
)

CONCEPTS = [
    ("01-drop-cap-page",
     "An editorial 'morning brief' page: a few neat horizontal hairline text lines, with "
     "an oversized high-contrast Didone serif capital 'L' set as a dramatic DROP CAP at the "
     "top-left, solid and weighty. Reads like a beautifully typeset page. " + STYLE),
    ("02-L-horizon-light",
     "A bold high-contrast serif capital 'L' whose horizontal foot extends into a clean "
     "horizon line, with a single solid disc of sun resting where letter meets horizon — the "
     "letterform and the rising light read as one unified mark. 'Lumen' = light. " + STYLE),
    ("03-wax-seal-L",
     "A solid circular press seal / fine-press medallion filling the tile, with a single "
     "elegant Didone serif capital 'L' reversed out of it in paper white. Looks stamped, "
     "premium, like a book publisher's mark. " + STYLE),
    ("04-stacked-lines-L",
     "A bold capital 'L' constructed entirely from stacked horizontal bars of varying length "
     "(like lines of inbox text / a reading list) — the negative space and arrangement form "
     "the letter L. Clever, geometric, evokes email + reading. " + STYLE),
    ("05-bold-l-dot",
     "A tall, confident high-contrast serif lowercase 'l' with a single bold solid round dot "
     "of light beside its top — the 'dot is the workhorse' motif made premium and weighty, "
     "filling most of the tile. " + STYLE),
    ("06-ribbon-L",
     "A solid editorial bookmark ribbon (a vertical banner with a notched tail) filling the "
     "tile, carrying a single Didone serif capital 'L' reversed out near its top. Evokes a "
     "well-kept reading list, premium and tactile. " + STYLE),
    ("07-ring-monogram-L",
     "A bold drawn ring (the Companion / assistant identity mark) with a single elegant serif "
     "capital 'L' nested confidently at its center — monogram plus assistant ring as one "
     "weighty mark. Solid ink ring, not a thin hairline. " + STYLE),
    ("08-envelope-of-light",
     "A bold geometric envelope in solid ink, its flap open, with a crisp bright paper-white "
     "rectangle (a letter / sheet of light) emerging from inside — pure shape and contrast, "
     "the white letter is the 'light'. Instantly reads as mail. " + STYLE),
    ("09-crescent-L",
     "A bold solid crescent (a sliver of light, like a waxing moon or cupped hand of light) "
     "cradling a single high-contrast serif capital 'L' in its curve — calm, editorial, "
     "'Lumen' as gentle light. Solid ink shapes. " + STYLE),
    ("10-dark-tile-L",
     "A single elegant high-contrast Didone serif capital 'L', bold and centered, filling "
     "most of the tile, reversed out in warm off-white. " + INK_TILE),
]


def gen(item):
    slug, prompt = item
    payload = json.dumps({
        "model": "gpt-image-2",
        "prompt": prompt,
        "n": 1,
        "size": "1024x1024",
        "quality": "high",
    }).encode()
    req = urllib.request.Request(
        "https://api.openai.com/v1/images/generations",
        data=payload,
        headers={"Authorization": f"Bearer {API_KEY}",
                 "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            data = json.load(r)
        out = os.path.join(HERE, f"concept-v3-{slug}.png")
        with open(out, "wb") as f:
            f.write(base64.b64decode(data["data"][0]["b64_json"]))
        return f"OK   concept-v3-{slug}.png"
    except urllib.error.HTTPError as e:
        return f"FAIL {slug}: HTTP {e.code} {e.read().decode()[:300]}"
    except Exception as e:
        return f"FAIL {slug}: {e}"


with ThreadPoolExecutor(max_workers=10) as ex:
    for line in ex.map(gen, CONCEPTS):
        print(line, flush=True)

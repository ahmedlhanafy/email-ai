#!/usr/bin/env python3
"""Lumen app-icon concepts, round 2 — BOLDER & MORE CRAFTED.

Round 1 read as 'empty box with a thin line'. This round: the mark fills
60-70% of the tile, solid and weighty, foundry-quality. Still strictly
near-monochrome ink (#111) on warm paper (#f4f4f2) per DESIGN.md, but
confident and premium, never sparse.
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
    "fine-press quality, NOT sparse, NOT a thin hairline outline floating in empty space. "
    "STRICTLY monochrome: solid warm ink (#111111) on warm off-white paper (#f4f4f2). "
    "NO gradient, NO glow, NO drop shadow, NO neon, NO color besides ink and paper, NO "
    "photo texture, NO 3D bevel. Flat editorial vector with real craft."
)
INK_TILE = (
    "macOS app icon, rounded-square, the WHOLE tile is solid warm ink (#111111). The "
    "mark is reversed out in warm paper white (#f4f4f2), bold and filling ~65% of the "
    "tile. NO gradient, NO glow, NO shadow, NO texture, NO color. Flat editorial vector, "
    "premium foundry quality."
)

CONCEPTS = [
    ("01-bold-serif-L",
     "A large capital 'L' in a high-contrast Didone serif with dramatic thick/thin "
     "strokes and crisp bracketed serifs, filling most of the tile. A confident "
     "logotype mark. " + STYLE),
    ("02-ink-tile-L",
     "A single elegant Didone capital serif 'L' reversed out in paper white, bold and "
     "centered, filling most of the tile. " + INK_TILE),
    ("03-L-envelope",
     "A clever monogram where a bold capital 'L' is integrated into the flap and body of "
     "an envelope — the letter and the envelope read as one solid mark. Geometric, "
     "branded, instantly recognizable as mail. " + STYLE),
    ("04-bold-envelope",
     "A bold, confident envelope mark with real weight — solid ink shapes for the flap "
     "and body (not a thin outline), modern and geometric, filling most of the tile. "
     "Instantly reads as an email app. " + STYLE),
    ("05-folded-letter",
     "A folded sheet of letter paper / origami note, rendered as bold solid geometric "
     "planes of ink with crisp fold lines, filling most of the tile. Tactile and "
     "confident. " + STYLE),
    ("06-sun-disc",
     "A bold solid half-sun rising over a horizon with a few strong solid rays — a "
     "confident sunrise mark for 'Lumen' (light), filling most of the tile. Solid ink "
     "shapes, not thin lines. " + STYLE),
    ("07-flame",
     "A single bold solid flame (a candle's light) as an elegant editorial mark, "
     "filling most of the tile. Smooth confident silhouette in solid ink. Evokes "
     "'Lumen' = light. " + STYLE),
    ("08-aperture",
     "A camera-aperture / starburst made of bold solid ink wedges radiating from a "
     "center opening, filling most of the tile. Geometric, premium, evokes light. "
     + STYLE),
    ("09-L-sunrise",
     "A bold serif capital 'L' with a solid rising sun or solid dot of light nested in "
     "the crook of the letter — monogram plus light, one confident mark filling the "
     "tile. " + STYLE),
    ("10-lumen-wordmark",
     "The word 'Lumen' set LARGE and bold in an elegant high-contrast serif, filling "
     "the width of the tile like a confident book-cover title. Correct spelling "
     "L-u-m-e-n, capital L. Solid ink on warm paper. " + STYLE),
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
        out = os.path.join(HERE, f"concept-v2-{slug}.png")
        with open(out, "wb") as f:
            f.write(base64.b64decode(data["data"][0]["b64_json"]))
        return f"OK   concept-v2-{slug}.png"
    except urllib.error.HTTPError as e:
        return f"FAIL {slug}: HTTP {e.code} {e.read().decode()[:300]}"
    except Exception as e:
        return f"FAIL {slug}: {e}"


with ThreadPoolExecutor(max_workers=10) as ex:
    for line in ex.map(gen, CONCEPTS):
        print(line, flush=True)

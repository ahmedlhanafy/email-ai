#!/usr/bin/env python3
"""Generate 10 app-icon concepts for Lumen via OpenAI gpt-image-2.

Faithful to DESIGN.md: near-monochrome (ink #111 on warm paper), no gradients,
no glow, hairlines over fills, high-contrast serif letterforms, generous space.
"""
import base64
import json
import os
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

API_KEY = os.environ["OPENAI_API_KEY"]
HERE = os.path.dirname(os.path.abspath(__file__))

# Shared style spine — repeated so the model holds the line on every concept.
STYLE = (
    "macOS app icon, rounded-square format, centered with generous margins like a "
    "printed page. STRICTLY near-monochrome: a single warm ink color (#111111) on a "
    "warm off-white paper background (#f4f4f2). Absolutely NO gradient, NO glow, NO "
    "drop shadow, NO neon, NO color other than ink and paper, NO photographic texture, "
    "NO 3D bevel. Flat editorial vector. Calm, restrained, lots of negative space, "
    "high craft. Think a fine literary book cover or a well-set page, not a glossy "
    "tech logo."
)

CONCEPTS = [
    ("01-serif-L",
     "A single capital letter 'L' set in an elegant high-contrast serif (Newsreader/"
     "Didone style, thick and thin strokes), solid ink, perfectly centered. The letter "
     "is the entire icon. " + STYLE),
    ("02-lowercase-l-dot",
     "A lowercase serif letter 'l' with a separate small solid ink dot beside its base, "
     "like a quiet status dot. Typographic and minimal. " + STYLE),
    ("03-companion-ring",
     "A single thin perfect circle outline (1px-feeling hairline ring) drawn in ink, "
     "centered, with nothing inside it. An identity mark for an AI companion. Empty, "
     "calm, mysterious. " + STYLE),
    ("04-brief-page",
     "An abstract printed page: three or four short horizontal ink hairlines stacked to "
     "suggest a column of text, with one slightly heavier serif headline rule on top. "
     "An editorial 'morning brief' rendered as a tiny page. " + STYLE),
    ("05-light-rings",
     "A small solid ink dot at center surrounded by two or three evenly spaced thin "
     "concentric hairline rings, suggesting emanating light rendered purely as line, not "
     "glow. Geometric and quiet. " + STYLE),
    ("06-hairline-envelope",
     "An envelope drawn ONLY with thin ink hairlines (a rectangle with the flap triangle "
     "lines), completely unfilled, no shading. Pure line drawing of an envelope. " + STYLE),
    ("07-ink-tile-L",
     "A solid ink (#111111) rounded square tile with a single capital serif letter 'L' "
     "reversed out in warm paper white at the center. High-contrast, confident, one bold "
     "filled surface. (For this concept the background IS the ink fill.) Elegant Didone "
     "serif L. No gradient, no glow, no shadow, no texture. Flat editorial vector."),
    ("08-dawn-arc",
     "A thin ink arc (the top of a rising sun) sitting just above a single straight "
     "horizon hairline, centered, lots of empty space above. Editorial sunrise / morning, "
     "rendered as minimal line. " + STYLE),
    ("09-lumen-wordmark",
     "The single word 'Lumen' set in an elegant high-contrast serif, ink, centered on "
     "warm paper, like a minimalist book cover title. Correct spelling L-u-m-e-n, "
     "lowercase except the capital L. " + STYLE),
    ("10-the-dot",
     "One single solid ink circle (a dot) centered on a large empty warm-paper field. "
     "Extreme reduction, enormous negative space, the dot occupies maybe a quarter of the "
     "width. Confident and minimal. " + STYLE),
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
        b64 = data["data"][0]["b64_json"]
        out = os.path.join(HERE, f"concept-{slug}.png")
        with open(out, "wb") as f:
            f.write(base64.b64decode(b64))
        return f"OK   concept-{slug}.png"
    except urllib.error.HTTPError as e:
        return f"FAIL {slug}: HTTP {e.code} {e.read().decode()[:300]}"
    except Exception as e:
        return f"FAIL {slug}: {e}"


with ThreadPoolExecutor(max_workers=10) as ex:
    for line in ex.map(gen, CONCEPTS):
        print(line, flush=True)

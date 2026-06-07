#!/usr/bin/env python3
"""Lumen app-icon concepts via Nano Banana 2 (Gemini 3.1 Flash Image).

Same 10 round-3 motifs as generate3.py, but generated with Google's
gemini-3.1-flash-image-preview instead of OpenAI gpt-image-2. Drives the
nano-banana-pro skill script (which already targets the 3.1-flash model) once
per concept, in parallel. Saves as concept-nb2-NN-slug.png in this directory.

Run: GEMINI_API_KEY=… python3 generate_nb2.py
"""
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
SKILL = os.path.expanduser("~/.claude/skills/nano-banana-pro/scripts/generate_image.py")
API_KEY = os.environ["GEMINI_API_KEY"]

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
     "A tall confident high-contrast serif letterform resembling a lowercase letter el, paired "
     "with a single bold solid round dot of ink set beside its top, like a typographic title "
     "mark. The dot is the central motif. Filling most of the tile. " + STYLE),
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
    out = os.path.join(HERE, f"concept-nb2-{slug}.png")
    try:
        r = subprocess.run(
            ["uv", "run", SKILL,
             "--prompt", prompt,
             "--filename", out,
             "--resolution", "2K",
             "--api-key", API_KEY],
            capture_output=True, text=True, timeout=600,
        )
        if r.returncode == 0 and os.path.exists(out):
            return f"OK   concept-nb2-{slug}.png"
        return f"FAIL {slug}: rc={r.returncode} {(r.stderr or r.stdout).strip()[:300]}"
    except Exception as e:
        return f"FAIL {slug}: {e}"


with ThreadPoolExecutor(max_workers=10) as ex:
    for line in ex.map(gen, CONCEPTS):
        print(line, flush=True)

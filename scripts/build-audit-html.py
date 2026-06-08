#!/usr/bin/env python3
"""Render ARCHITECTURE-AUDIT.md as a styled HTML page following DESIGN.md.

Editorial, near-monochrome, serif-to-read / sans-to-operate. Severity is a
monochrome dot (darkness + weight), never a colored chip. Dark theme via tokens.
"""
import html
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "ARCHITECTURE-AUDIT.md"
OUT = ROOT / "ARCHITECTURE-AUDIT.html"


def inline(text: str) -> str:
    """Escape, then apply `code`, **bold**, _italic_. Protect code spans first."""
    spans: list[str] = []

    def stash(m: re.Match) -> str:
        spans.append(m.group(1))
        return f"\x00{len(spans) - 1}\x00"

    text = re.sub(r"`([^`]+)`", stash, text)
    text = html.escape(text, quote=False)
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"(?<!\w)_(.+?)_(?!\w)", r"<em>\1</em>", text)

    def unstash(m: re.Match) -> str:
        return f"<code>{html.escape(spans[int(m.group(1))], quote=False)}</code>"

    return re.sub(r"\x00(\d+)\x00", unstash, text)


def sections(md: str) -> dict[str, list[str]]:
    """Split markdown into '## ' sections keyed by the (raw) header text."""
    out: dict[str, list[str]] = {}
    key = "__head__"
    out[key] = []
    for line in md.splitlines():
        if line.startswith("## "):
            key = line[3:].strip()
            out[key] = []
        else:
            out[key].append(line)
    return out


def paras(lines: list[str]):
    """Yield ('p', text) prose paragraphs and ('ul', [items]) bullet groups."""
    buf: list[str] = []
    bullets: list[str] = []

    def flush_p():
        nonlocal buf
        if buf:
            yield_val = ("p", " ".join(buf).strip())
            buf = []
            return yield_val
        return None

    blocks = []
    for raw in lines:
        line = raw.rstrip()
        if line.startswith("- "):
            p = flush_p()
            if p:
                blocks.append(p)
            bullets.append(line[2:].strip())
        elif not line.strip():
            p = flush_p()
            if p:
                blocks.append(p)
            if bullets:
                blocks.append(("ul", bullets))
                bullets = []
        else:
            if bullets:
                blocks.append(("ul", bullets))
                bullets = []
            buf.append(line.strip())
    p = flush_p()
    if p:
        blocks.append(p)
    if bullets:
        blocks.append(("ul", bullets))
    return blocks


def render_finding_list(items: list[str]) -> str:
    lis = "\n".join(f"      <li>{inline(it)}</li>" for it in items)
    return f'    <ul class="findings">\n{lis}\n    </ul>'


def render_prose_blocks(lines: list[str], cls_p: str = "lede") -> str:
    out = []
    for kind, val in paras(lines):
        if kind == "p":
            out.append(f'    <p class="{cls_p}">{inline(val)}</p>')
        else:
            out.append(render_finding_list(val))
    return "\n".join(out)


# ---- section renderers -------------------------------------------------------

def render_health(text: str) -> str:
    # "Health: B- — Strong layering ..."
    body = text[len("Health:"):].strip()
    grade, _, rest = body.partition("—")
    grade = grade.strip().replace("B-", "B−")
    return f"""  <section class="health">
    <div class="health-grade">
      <span class="eyebrow">Overall health</span>
      <span class="grade">{html.escape(grade)}</span>
    </div>
    <p class="health-note">{inline(rest.strip())}</p>
  </section>"""


def render_status(lines: list[str]) -> str:
    intro: list[str] = []
    groups: list[tuple[str, list[str]]] = []
    label = None
    cur: list[str] = []
    for raw in lines:
        line = raw.strip()
        m = re.match(r"\*\*(.+?)\*\*", line)
        if line.startswith("- "):
            cur.append(line[2:].strip())
        elif m and not line.startswith("- "):
            if label is not None:
                groups.append((label, cur))
                cur = []
            label = m.group(1)
        elif line:
            if label is None:
                intro.append(line)
    if label is not None:
        groups.append((label, cur))

    parts = [f'    <p class="lede">{inline(" ".join(intro))}</p>'] if intro else []
    parts.append('    <div class="status-cols">')
    for label, items in groups:
        shipped = label.lower().startswith("done")
        cls = "shipped" if shipped else "deferred"
        tag = "Shipped" if shipped else label
        lis = "\n".join(f"        <li>{inline(it)}</li>" for it in items)
        parts.append(
            f'      <div class="status-col {cls}">\n'
            f'        <span class="eyebrow">{html.escape(tag)}</span>\n'
            f'        <ul>\n{lis}\n        </ul>\n'
            f'      </div>'
        )
    parts.append('    </div>')
    return "  <section>\n" + "\n".join(parts) + "\n  </section>"


def render_themes(lines: list[str]) -> str:
    # split into ### theme subsections
    subs: list[tuple[str, list[str]]] = []
    title = None
    cur: list[str] = []
    for raw in lines:
        if raw.startswith("### "):
            if title is not None:
                subs.append((title, cur))
                cur = []
            title = raw[4:].strip()
        else:
            cur.append(raw)
    if title is not None:
        subs.append((title, cur))

    out = ['  <section>', '    <h2><span>Themes</span></h2>']
    for title, body in subs:
        out.append(f'    <h3 class="theme">{inline(title)}</h3>')
        out.append(render_prose_blocks(body))
    out.append('  </section>')
    return "\n".join(out)


def render_plan(lines: list[str]) -> str:
    items: list[list[str]] = []
    cur: list[str] = []
    for raw in lines:
        if raw.startswith("### "):
            if cur and cur[0].startswith("### "):
                items.append(cur)
            cur = [raw]
        else:
            cur.append(raw)
    if cur and cur[0].startswith("### "):
        items.append(cur)

    out = ['  <section>', '    <h2><span>Prioritized remediation plan</span></h2>',
           '    <ol class="plan">']
    for block in items:
        head = block[0][4:].strip()  # "1. Title"
        num, _, title = head.partition(".")
        rest = "\n".join(block[1:])
        sev = re.search(r"severity:\s*(\w+)", rest)
        eff = re.search(r"effort:\s*(\w+)", rest)
        sev_v = sev.group(1) if sev else "medium"
        eff_v = eff.group(1) if eff else ""

        def grab(label: str) -> str:
            m = re.search(rf"\*\*{label}:\*\*\s*(.+?)(?=\n\*\*|\Z)", rest, re.S)
            return inline(" ".join(m.group(1).split())) if m else ""

        action = grab("Action")
        files = grab("Files")
        risk = grab("Risk")
        # files: render the code refs as chips
        file_chips = ""
        if files:
            refs = re.findall(r"<code>(.+?)</code>", files)
            file_chips = "".join(f'<span class="chip">{r}</span>' for r in refs)

        out.append(f"""      <li class="plan-item">
        <div class="plan-head">
          <span class="rank">{html.escape(num.strip())}</span>
          <h3>{inline(title.strip())}</h3>
        </div>
        <div class="tags">
          <span class="sev sev-{html.escape(sev_v)}">{html.escape(sev_v)}</span>
          <span class="eyebrow effort">{html.escape(eff_v)} effort</span>
        </div>
        <p class="action">{action}</p>
        <div class="files"><span class="eyebrow">Files</span><span class="chips">{file_chips}</span></div>
        <p class="risk"><span class="eyebrow">Risk</span> {risk}</p>
      </li>""")
    out.append('    </ol>')
    out.append('  </section>')
    return "\n".join(out)


def render_quickwins(title: str, lines: list[str]) -> str:
    blocks = paras(lines)
    items: list[str] = []
    for kind, val in blocks:
        if kind == "ul":
            items = val
    lis = "\n".join(f'      <li>{inline(it)}</li>' for it in items)
    return f"""  <section>
    <h2><span>Quick wins</span></h2>
    <p class="eyebrow standalone">Safe, near-zero risk</p>
    <ul class="quickwins">
{lis}
    </ul>
  </section>"""


def render_rejected(lines: list[str]) -> str:
    blocks = paras(lines)
    items: list[str] = []
    for kind, val in blocks:
        if kind == "ul":
            items = val
    lis = []
    for it in items:
        m = re.match(r"\*\*(.+?)\*\*\s*—\s*(.*)", it, re.S)
        if m:
            claim, why = m.group(1), m.group(2)
            lis.append(
                f'      <li><p class="claim">{inline(claim)}</p>'
                f'<p class="why">{inline(why)}</p></li>'
            )
        else:
            lis.append(f"      <li>{inline(it)}</li>")
    body = "\n".join(lis)
    return f"""  <section>
    <h2><span>Rejected by verification</span></h2>
    <p class="eyebrow standalone">Findings the adversarial pass refuted — kept for the record</p>
    <ul class="rejected">
{body}
    </ul>
  </section>"""


# ---- assembly ----------------------------------------------------------------

def main() -> None:
    md = SRC.read_text()
    secs = sections(md)

    head = secs["__head__"]
    prov = next((l for l in head if l.startswith("_")), "")
    prov = prov.strip().strip("_")

    health_key = next(k for k in secs if k.startswith("Health:"))
    status_key = next(k for k in secs if k.startswith("Remediation status"))
    quick_key = next(k for k in secs if k.startswith("Quick wins"))
    rej_key = next(k for k in secs if k.startswith("Rejected by verification"))

    body = "\n".join([
        render_health(health_key),
        '  <section>\n    <h2><span>Remediation status</span></h2>\n'
        + render_status(secs[status_key]).split("\n", 1)[1],
        '  <section>\n    <h2><span>Executive summary</span></h2>\n'
        + render_prose_blocks(secs["Executive summary"], "summary") + "\n  </section>",
        render_themes(secs["Themes"]),
        render_plan(secs["Prioritized remediation plan"]),
        render_quickwins(quick_key, secs[quick_key]),
        render_rejected(secs[rej_key]),
    ])

    page = TEMPLATE.format(provenance=inline(prov), body=body)
    OUT.write_text(page)
    print(f"wrote {OUT.relative_to(ROOT)} ({len(page.splitlines())} lines)")


TEMPLATE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Lumen — Architecture Audit</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,400..600;1,6..72,400..500&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root {{
  --serif: 'Newsreader', Georgia, serif;
  --sans: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
  --mono: ui-monospace, 'SF Mono', Menlo, monospace;
  --ink: #111111; --ink-2: #1a1a1a;
  --gray-1: #666666; --gray-2: #999999; --gray-3: #c4c4c4;
  --line: #e8e8e8; --line-soft: #eeeeee;
  --paper: #ffffff; --sunken: #fafafa; --highlight: #f4f4f2; --backdrop: #e9e9e7;
  --ok: #1a7f37; --danger: #b3261e; --focus: #2563eb;
  --sheet-shadow: 0 0 60px rgba(0,0,0,.06);
}}
@media (prefers-color-scheme: dark) {{
  :root:not([data-theme="light"]) {{
    --ink: #f2f2f0; --ink-2: #e6e6e4;
    --gray-1: #a2a2a0; --gray-2: #8a8a88; --gray-3: #56565a;
    --line: #2b2b2e; --line-soft: #242427;
    --paper: #161618; --sunken: #1d1d1f; --highlight: #232326; --backdrop: #0e0e10;
    --ok: #4ade80; --danger: #f87171; --focus: #4b82f0;
    --sheet-shadow: 0 0 0 1px #232326;
  }}
}}
[data-theme="dark"] {{
  --ink: #f2f2f0; --ink-2: #e6e6e4;
  --gray-1: #a2a2a0; --gray-2: #8a8a88; --gray-3: #56565a;
  --line: #2b2b2e; --line-soft: #242427;
  --paper: #161618; --sunken: #1d1d1f; --highlight: #232326; --backdrop: #0e0e10;
  --ok: #4ade80; --danger: #f87171; --focus: #4b82f0;
  --sheet-shadow: 0 0 0 1px #232326;
}}

* {{ box-sizing: border-box; }}
html {{ -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }}
body {{
  margin: 0; background: var(--backdrop); color: var(--ink-2);
  font-family: var(--serif); font-size: 16px; line-height: 1.6;
}}
.sheet {{
  max-width: 768px; margin: 0 auto; background: var(--paper);
  box-shadow: var(--sheet-shadow);
  padding: 72px 76px 96px;
}}
@media (max-width: 680px) {{ .sheet {{ padding: 44px 24px 64px; }} }}

::selection {{ background: var(--highlight); }}
a {{ color: inherit; }}
a:focus-visible, [tabindex]:focus-visible {{ outline: 2px solid var(--focus); outline-offset: 2px; }}

/* eyebrow / label pattern */
.eyebrow {{
  font-family: var(--sans); font-size: 10.5px; font-weight: 500;
  letter-spacing: .18em; text-transform: uppercase; color: var(--gray-2);
}}
.eyebrow.standalone {{ display: block; margin: -10px 0 26px; }}

/* masthead */
header.mast {{ margin-bottom: 56px; }}
.mast .kicker {{ display: block; margin-bottom: 22px; }}
h1 {{
  font-family: var(--serif); font-weight: 500; font-size: 46px; line-height: 1.05;
  letter-spacing: -.02em; color: var(--ink); margin: 0 0 18px;
}}
.provenance {{
  font-family: var(--sans); font-size: 12.5px; line-height: 1.65; color: var(--gray-1);
  max-width: 50ch; margin: 0;
}}
.provenance em {{ font-style: normal; color: var(--ink); font-weight: 500; }}

/* sections */
section {{ margin: 0 0 52px; }}
h2 {{
  font-family: var(--serif); font-weight: 500; font-size: 13px; letter-spacing: .02em;
  color: var(--ink); margin: 0 0 22px; display: flex; align-items: center; gap: 16px;
  text-transform: uppercase; letter-spacing: .16em; font-family: var(--sans);
}}
h2 > span {{ flex: none; }}
h2::after {{ content: ""; flex: 1; height: 1px; background: var(--line); }}

p.lede, p.summary {{
  font-family: var(--serif); font-size: 16.5px; line-height: 1.62; color: var(--ink-2);
  max-width: 64ch; margin: 0 0 16px;
}}
p.summary {{ font-size: 17px; }}

/* health */
.health {{
  display: flex; gap: 40px; align-items: baseline; flex-wrap: wrap;
  border-top: 1px solid var(--line); border-bottom: 1px solid var(--line);
  padding: 30px 0 34px; margin-bottom: 52px;
}}
.health-grade {{ flex: none; }}
.health-grade .eyebrow {{ display: block; margin-bottom: 6px; }}
.grade {{
  font-family: var(--serif); font-weight: 500; font-size: 84px; line-height: .9;
  letter-spacing: -.03em; color: var(--ink);
}}
.health-note {{
  flex: 1; min-width: 280px; font-family: var(--serif); font-size: 17px;
  line-height: 1.55; color: var(--ink-2); margin: 0;
}}

/* status columns */
.status-cols {{ display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin-top: 8px; }}
@media (max-width: 640px) {{ .status-cols {{ grid-template-columns: 1fr; }} }}
.status-col .eyebrow {{ display: block; margin-bottom: 14px; padding-bottom: 8px; border-bottom: 1px solid var(--line); }}
.status-col ul {{ list-style: none; margin: 0; padding: 0; }}
.status-col li {{
  font-family: var(--sans); font-size: 13px; line-height: 1.5; color: var(--gray-1);
  padding: 0 0 11px 18px; position: relative;
}}
.status-col li::before {{
  content: ""; position: absolute; left: 0; top: 7px;
  width: 5px; height: 5px; border-radius: 50%; background: var(--gray-3);
}}
.status-col.shipped li::before {{ background: var(--ok); }}
.status-col li strong, .status-col li code {{ color: var(--ink); }}

/* themes */
h3.theme {{
  font-family: var(--serif); font-weight: 500; font-size: 21px; line-height: 1.25;
  letter-spacing: -.01em; color: var(--ink); margin: 34px 0 12px;
}}
ul.findings {{ list-style: none; margin: 6px 0 0; padding: 0; }}
ul.findings li {{
  font-family: var(--sans); font-size: 13px; line-height: 1.55; color: var(--gray-1);
  padding: 0 0 9px 18px; position: relative;
}}
ul.findings li::before {{
  content: ""; position: absolute; left: 0; top: 8px;
  width: 4px; height: 4px; border-radius: 50%; background: var(--gray-3);
}}

/* code */
code {{
  font-family: var(--mono); font-size: .855em; color: var(--ink);
  letter-spacing: -.01em; word-break: break-word;
}}
li code, .health-note code, p code {{ color: var(--ink); }}

/* plan */
ol.plan {{ list-style: none; margin: 0; padding: 0; counter-reset: none; }}
.plan-item {{ padding: 26px 0; border-top: 1px solid var(--line-soft); }}
.plan-item:first-child {{ border-top: none; }}
.plan-head {{ display: flex; gap: 16px; align-items: baseline; }}
.rank {{
  font-family: var(--sans); font-variant-numeric: tabular-nums; font-weight: 600;
  font-size: 13px; color: var(--gray-2); flex: none; width: 1.4em; text-align: right;
}}
.plan-head h3 {{
  font-family: var(--serif); font-weight: 500; font-size: 19px; line-height: 1.3;
  letter-spacing: -.01em; color: var(--ink); margin: 0;
}}
.tags {{ display: flex; align-items: center; gap: 16px; margin: 12px 0 14px 2.0em; }}
.sev {{
  font-family: var(--sans); font-size: 10.5px; font-weight: 600; letter-spacing: .14em;
  text-transform: uppercase; color: var(--gray-1); display: inline-flex; align-items: center; gap: 7px;
}}
.sev::before {{ content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--gray-3); }}
.sev-high {{ color: var(--ink); }}
.sev-high::before {{ background: var(--ink); }}
.sev-medium {{ color: var(--gray-1); }}
.sev-medium::before {{ background: var(--gray-1); }}
.sev-low::before {{ background: var(--gray-3); }}
.effort {{ color: var(--gray-2); }}
.action {{
  font-family: var(--serif); font-size: 15.5px; line-height: 1.6; color: var(--ink-2);
  margin: 0 0 14px 2.0em; max-width: 62ch;
}}
.files {{ margin: 0 0 12px 2.0em; }}
.files .eyebrow {{ display: block; margin-bottom: 8px; }}
.chips {{ display: flex; flex-wrap: wrap; gap: 6px; }}
.chip {{
  font-family: var(--mono); font-size: 11px; color: var(--gray-1);
  border: 1px solid var(--line); border-radius: 100px; padding: 3px 10px; white-space: nowrap;
}}
.risk {{
  font-family: var(--serif); font-size: 14.5px; line-height: 1.55; color: var(--gray-1);
  margin: 0 0 0 2.0em; max-width: 62ch;
  border-left: 2px solid var(--line); padding-left: 16px;
}}
.risk .eyebrow {{ margin-right: 4px; }}

/* quick wins */
ul.quickwins {{ list-style: none; margin: 0; padding: 0; }}
ul.quickwins li {{
  font-family: var(--sans); font-size: 13px; line-height: 1.55; color: var(--gray-1);
  padding: 0 0 12px 20px; position: relative;
}}
ul.quickwins li::before {{
  content: "+"; position: absolute; left: 0; top: 0; font-family: var(--sans);
  color: var(--ink); font-weight: 500;
}}
ul.quickwins li code {{ color: var(--ink); }}

/* rejected */
ul.rejected {{ list-style: none; margin: 0; padding: 0; }}
ul.rejected li {{ padding: 22px 0; border-top: 1px solid var(--line-soft); }}
ul.rejected li:first-child {{ border-top: none; }}
.claim {{
  font-family: var(--serif); font-weight: 500; font-style: italic; font-size: 17px;
  line-height: 1.4; color: var(--ink); margin: 0 0 10px;
}}
.why {{
  font-family: var(--sans); font-size: 12.5px; line-height: 1.65; color: var(--gray-1);
  margin: 0; max-width: 70ch;
}}
.why code {{ color: var(--ink-2); }}

footer {{
  margin-top: 64px; padding-top: 22px; border-top: 1px solid var(--line);
  font-family: var(--sans); font-size: 11px; letter-spacing: .04em; color: var(--gray-2);
}}
</style>
</head>
<body>
<main class="sheet">
  <header class="mast">
    <span class="eyebrow kicker">Lumen · Architecture Review</span>
    <h1>Architecture Audit</h1>
    <p class="provenance">{provenance}</p>
  </header>
{body}
  <footer>Generated from ARCHITECTURE-AUDIT.md · merged to master</footer>
</main>
</body>
</html>
"""


if __name__ == "__main__":
    sys.exit(main())

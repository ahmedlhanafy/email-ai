# Design Language

This is a calm, editorial email client. It reads like a well-set page, not a
dashboard. The whole aesthetic rests on four commitments:

1. **Typography does the work.** A serif for anything you *read*, a sans for
   anything you *operate*. Hierarchy comes from type, not boxes.
2. **Near-monochrome.** Ink on paper. Color is reserved for meaning, never
   decoration.
3. **Words first, icons where they earn it.** Actions are labelled in words by
   default. Status is a dot, a hairline, or a weight change. Reach for an icon
   only when a word would be clumsier than the glyph — a recognized spatial or
   system action (expand/collapse, open in new window) where the symbol *is* the
   shorter, clearer label.
4. **Lines, not fills.** Structure is drawn with 1px hairlines and whitespace.
   Filled surfaces are rare and therefore loud.

If a change makes the app louder, busier, or more colorful, it's probably
wrong. When in doubt, take something away.

---

## 1. Typography

Two families, loaded from Google Fonts. Everything else inherits.

```
--serif: 'Newsreader', Georgia, serif;   /* read */
--sans:  'Inter', -apple-system, sans-serif;  /* operate */
```

**The serif/sans split is the core of the system.** Get this right and the rest
follows.

| Use serif (`--serif`) for…            | Use sans (`--sans`) for…                  |
| ------------------------------------- | ----------------------------------------- |
| Email subjects                        | Sender names                              |
| Headlines (`h1`, `h2`, page heads)    | Eyebrows, crumbs, labels                  |
| Body copy you actually read           | Counts, timestamps, metadata              |
| The Companion's prose & briefs        | Buttons, chips, form controls             |
| Composer & search input text          | Section heads, table-like data            |
| Empty-state / placeholder prose       | Anything uppercase or tracked-out         |

Newsreader is used at `400`–`600`, often *italic* for accent (`em`) — quiet
emphasis, never bold color. Inter runs `400`–`600`; weight is how we signal
importance, not size jumps.

### Type scale (observed, not enforced)

Sizes are deliberately specific (half-pixels are fine). There's no rigid modular
scale — each size is tuned to its role.

| Role                         | Size      | Family | Notes                                  |
| ---------------------------- | --------- | ------ | -------------------------------------- |
| Page headline (`h1`)         | 34px / 500| serif  | `letter-spacing:-.015em`               |
| Inbox headline               | 30px / 500| serif  | `letter-spacing:-.01em`                |
| Brief title                  | 27px / 400| serif  | editorial "morning brief"              |
| Email subject (detail)       | 27px / 500| serif  |                                        |
| Companion `h2`               | 21px / 500| serif  |                                        |
| Nudge / section subhead      | 18–20px   | serif  | `weight:500`                           |
| Subject (list row)           | 16.5px/500| serif  | truncates with ellipsis                |
| Body / lede / brief prose    | 15.5–16px | serif  | `line-height:1.55–1.62`                |
| Sender name                  | 14px / 600| sans   |                                        |
| Snippet, sub                 | 13px      | sans   | `--gray-1`                             |
| **Eyebrow / crumb / label**  | 10–11px   | sans   | `text-transform:uppercase`             |
| Timestamp, count             | 11–12px   | sans   | `--gray-2`, `tabular-nums` for numbers |

### The eyebrow / label pattern

The single most repeated motif. A small, uppercase, letter-spaced sans label in
a muted gray — used for crumbs, section heads, status tags, day stamps,
metadata.

```css
font-family: var(--sans);
font-size: 10–11px;
letter-spacing: .13em–.20em;   /* smaller text → more tracking */
text-transform: uppercase;
color: var(--gray-2);          /* or --gray-1 when it must register */
```

Rule of thumb: **the smaller the label, the wider the tracking.** 10px wants
`.18–.20em`; 13px wants almost none.

### Reading measure

Long-form text is held to a comfortable column. Don't let prose run full-bleed.

- Body copy / email: `max-width: 640–660px`
- Page ledes: `max-width: 46ch`
- Snippet: `max-width: 560px`

---

## 2. Color

The palette is a grayscale ramp from ink to paper, plus a backdrop and two
semantic accents. **There is no brand color.** Both themes share the same token
names; only the values flip.

### Tokens — always use the variable, never a raw hex

```
--ink        #111111   primary text, the one "filled" color
--ink-2      #1a1a1a   body copy (a hair softer than headlines)
--gray-1     #666666   secondary text, snippets
--gray-2     #999999   metadata, timestamps, muted labels
--gray-3     #c4c4c4   faintest text, inactive dots
--line       #e8e8e8   structural hairlines
--line-soft  #eeeeee   softer dividers (between rows)
--paper      #ffffff   primary surface
--sunken     #fafafa   recessed surface (chat thread, hover)
--highlight  #f4f4f2   selected / surfaced rows
--backdrop   #e9e9e7   behind the window
```

**Semantic accents — the only chromatic color in the app:**

```
--ok      #1a7f37   success status text
--danger  #b3261e   destructive / error
--focus   #2563eb   keyboard focus ring ONLY (never decorative)
```

These three are used sparingly and only for meaning: a confirmed save, an error
toast, a keyboard focus outline. A blue focus ring is the *only* time blue
appears. Status colors are text-only — we don't paint backgrounds with them
(the error toast is the lone exception, and it's an always-dark surface).

### Ink as a surface

`--ink` is the one color we *fill* with. When something is filled with ink, its
text flips to `--on-ink` (white in light theme, near-black in dark). Reserve
filled-ink surfaces for moments that should dominate:

- The primary **Compose** CTA
- The **bulk action bar** (inverted while you have a selection)
- **Toasts**
- User chat bubbles
- The account avatar mark, unread/status dots

On-ink translucent helpers exist for borders/fills/text *on* those dark
surfaces: `--on-ink-border`, `--on-ink-fill`, `--on-ink-faint`.

### Dark theme

Activated by `:root[data-theme="dark"]`. It is **not** an inversion — paper
becomes a warm-black `#161618`, ink becomes an off-white `#f2f2f0`. Every token
has a hand-tuned dark value; semantic accents brighten (`--ok` → `#4ade80`).
Author against tokens and dark mode comes for free. The one hardcoded surface:
rendered HTML emails stay on a fixed light background (sender markup isn't
safely invertible) and get framed as a card in dark mode.

---

## 3. Color discipline — what NOT to do

- ❌ No brand/accent color. No purple, no gradient fills, no "primary blue"
  buttons. Blue is focus-ring only.
- ❌ Don't tint backgrounds with status color. Status lives in text.
- ❌ Don't introduce a new gray. The 6-step ramp is enough; pick the closest.
- ❌ No colored category labels. Email labels are **monochrome dots** at varying
  grays (`--ink` / `#9a9a9a` / `#7a7a7a`), differentiated by darkness + weight,
  not hue. (User-defined AI labels may carry a swatch color — that's the single
  sanctioned exception, and it's user data, not chrome.)

---

## 4. Iconography

**Default to words.** "Reply", "Archive", "Snooze", "Send" are written, not
drawn. Most of the app carries no icons at all.

The marks we draw, in order of preference:

1. **A dot.** `5–6px` circle for status, unread, label, list bullet. The
   workhorse "icon."
2. **A hairline.** A trailing 1px rule after a section head; the underline under
   an active filter.
3. **A drawn ring/circle** for the assistant's identity mark (a 14px bordered
   circle, no glyph inside).
4. **A bare typographic character** for simple inline affordances — a `+` on
   Compose, a `×` close, an arrow `→`. Set in the font, never an icon asset.

### When an icon beats a word

A word is the default, but it isn't always the clearest label. Some controls are
*spatial or system-level gestures* where a familiar glyph reads faster than any
verb and a written label would feel heavy or redundant. Use an icon there:

- **Expand / collapse** affordances — e.g. the chevron that opens and closes the
  Companion menu. A `▾`/`▸` carries the state and the action in one mark;
  "Expand"/"Collapse" labels would be noisier than the thing they describe.
- **Open in a new window** — e.g. the pop-out control on the compose dialog. The
  standard pop-out glyph is instantly legible; the verb phrase is not.
- Other recognized chrome gestures of the same kind (close, back, more) where
  the symbol is the shorter, clearer label.

Guidelines for the icons we do draw:

- **Lean on the convention.** Only use an icon when its meaning is near-universal
  (chevron = expand, pop-out = new window). If it needs a tooltip to be
  understood, it isn't earning its place — use a word.
- **Match the system.** Monochrome, current `--ink`/`--gray` token, 1–1.5px
  stroke or a bare typographic glyph. No filled, colored, or multi-tone icons;
  an icon should look drawn by the same hairline that draws everything else.
- **Pair with a label when the action is named, not gestural.** Toolbar verbs
  (Reply, Archive) stay as words; gestures (expand, pop-out, close) can stand
  alone as a glyph.

If you're reaching for an icon on a *named action*, first ask whether a word, a
weight change, or a dot conveys it. It usually does. The exception is the
spatial/system gestures above.

---

## 5. Structure & space

### Hairlines define everything

Layout is drawn with `1px solid var(--line)` (or `--line-soft` for row-internal
dividers). No card has a heavy border; no section uses a filled header band.
Separation is a hairline or whitespace — usually whitespace.

### Generous, asymmetric padding

The app breathes. Header padding is large and not uniform — e.g. inbox head is
`30px 40px 18px 40px`. Horizontal padding (40px) exceeds vertical, giving the
reading column wide margins like a printed page. Density tightens contextually
(reading mode shrinks the list to `13px 22px` rows).

### Radii

Soft, consistent. `7–9px` for controls and small cards, `10–14px` for floating
panels (Companion, command palette, drawer), `100px` for chips/pills, `50%` for
dots and avatars.

### Elevation

Shadows are large, soft, and low-opacity — atmosphere, not chrome. Floating
surfaces (Companion, drawer, palette, toast) lift off the page; inline
structure never casts a shadow.

```css
--drawer-shadow: 0 0 50px rgba(0,0,0,.10);
/* Companion */  box-shadow: 0 24px 60px rgba(0,0,0,.16), 0 3px 10px rgba(0,0,0,.06);
```

### Selection / surfaced state

A selected, opened, or AI-surfaced row reads as `background: var(--highlight)`
plus a 2–3px **inset ink rail** on the left edge (`box-shadow: inset 2px 0 0
var(--ink)`). That left rail is the consistent "this one" signal across inbox,
reading, and search.

---

## 6. Motion

Motion is quiet and functional. Nothing bounces for attention.

- **Durations:** `.12s–.22s`. Hovers `.12–.15s`; panel transitions `.18–.22s`.
- **Easing:** `ease` for color/opacity; `cubic-bezier(.4,0,.2,1)` for transform
  (drawer slide, Companion enter).
- **Hover** is a restrained color or border shift (`--gray-1` → `--ink`), or a
  1px lift on a CTA. Never a scale-up or color pop.
- **Entrances:** the Companion scales `.985 → 1` and fades; toasts rise `8px`
  and fade in. One small, well-timed move — not a cascade.
- Respect `prefers-reduced-motion` for anything beyond a fade.

---

## 7. Components — canonical patterns

- **Buttons are text.** Secondary actions are colored text (`--gray-1`) that
  darken to `--ink` on hover. A *real* button (filled ink) is reserved for the
  one primary action on a surface.
- **Chips / suggestions:** pill outline (`1px var(--line)`, `border-radius:100px`),
  sans 11.5px, border + text darken to ink on hover.
- **Inputs:** the composer and search use a **bottom rule**, not a box —
  `border-bottom: 1.5px solid var(--ink)`, serif text, *italic gray*
  placeholder. Form inputs (Settings) are the boxed variant: `1px var(--line)`,
  `8px` radius, sans.
- **Floating panels** (Companion, command palette `cmdk`, sidebar drawer): paper
  surface, hairline border, generous radius, soft large shadow, optional scrim
  behind.
- **Toasts & bulk bar:** inverted ink surfaces with on-ink text and translucent
  on-ink controls.
- **Pages** (Settings, Nudges): a centered editorial column (`max-width:660px`),
  serif headline + serif lede, serif section heads with a hairline underline —
  a "page" reads like the rest of the app, never like a dialog.

---

## 8. Voice in the UI

Microcopy is plain and human, lowercase-friendly, lightly editorial. Section
heads and ledes read like a magazine ("Morning brief"), placeholders are
quietly italic and conversational. No exclamation marks, no emoji in chrome, no
"Oops!" Keep it composed.

---

## Quick checklist

Before shipping a surface, confirm:

- [ ] Read-text is serif, operate-text is sans.
- [ ] Every color is a token; no raw hex; no new gray invented.
- [ ] No accent color except `--ok` / `--danger` / `--focus`, used for meaning.
- [ ] No icon a word could replace — unless it's a spatial/system gesture
      (expand/collapse, open in new window) where the glyph is the clearer label.
- [ ] Structure is hairlines + whitespace, not borders + fills.
- [ ] Filled-ink surfaces are reserved for the one loud thing.
- [ ] It works in dark theme via tokens alone.
- [ ] Reading text is held to a ~640–660px measure.
- [ ] Motion is ≤ .22s, no bounce, reduced-motion respected.

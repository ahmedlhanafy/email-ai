# Lumen — app icon concepts

Concepts are faithful to [`DESIGN.md`](../../DESIGN.md): near-monochrome ink
(`#111`) on warm paper (`#f4f4f2`), no gradient, no glow, no fill where a
hairline will do. Rounds 1–3 were generated with OpenAI `gpt-image-2`; rounds
4–5 used Codex's built-in image generation workflow.

Rounds 1–3 each have a corresponding `generateN.py`. Regenerate those with
`OPENAI_API_KEY=… python3 generate3.py`.

## Round 5 (`concept-v5-NN-*`) — literal mail directions

![Round 5 contact sheet](concept-v5-contact-sheet.png)

The inbox-tray direction was selected. Its refined generation is stored as
`concept-v5-final-inbox-tray-L.png`; the cleaned 1024px production master and
compiled macOS icon live at `build/icon.png` and `build/icon.icns`. The final
master centers an 824px rounded tile on a transparent 1024px canvas to match the
optical size of neighboring macOS Dock icons. A 10px `#c4c4c4` border gives the
warm-paper tile a subtle edge on light backgrounds. `build/icon-dark.png`
preserves the same geometry with a warm-black tile and off-white artwork; Lumen
swaps the live Dock icon from the macOS 26 `AppleIconAppearanceTheme`
preference, using Electron's interface theme only as an older-macOS fallback.

| File | Concept | Idea |
| ---- | ------- | ---- |
| `concept-v5-01-closed-envelope-L.png` | **Closed envelope** | A direct mail symbol branded with a serif L |
| `concept-v5-02-open-envelope-letter-L.png` | **Open envelope** | A Lumen letter visibly emerging from an envelope |
| `concept-v5-03-inbox-tray-L.png` | **Inbox tray** ✓ | A branded document sitting in a literal inbox |

## Round 4 (`concept-v4-NN-*`) — distinct new directions

![Round 4 contact sheet](concept-v4-contact-sheet.png)

| File | Concept | Idea |
| ---- | ------- | ---- |
| `concept-v4-01-lightwell.png` | **Lightwell** | An architectural opening whose negative space hints at an L |
| `concept-v4-02-correspondence-quotes.png` | **Correspondence quotes** | Interlocking conversation forms around a sheet of paper |
| `concept-v4-03-paper-cut.png` | **Paper cut** | A high-contrast route through an inbox, cut into a solid page |

## Round 3 (`concept-v3-NN-*`) — fresh motifs

| File | Concept | Idea |
| ---- | ------- | ---- |
| `concept-v3-01-drop-cap-page.png` | Drop-cap **page** | Serif **L** as editorial drop cap on a brief |
| `concept-v3-02-L-horizon-light.png` | **L** + horizon | L's foot becomes a horizon; sun disc rests on it |
| `concept-v3-03-wax-seal-L.png` | Press **seal** | L reversed out of a fine-press medallion |
| `concept-v3-04-stacked-lines-L.png` | Lines-as-**L** | L built from stacked inbox/reading bars |
| `concept-v3-05-bold-l-dot.png` | Bold **l** + dot | "Dot is the workhorse," made weighty *(not generated — see note)* |
| `concept-v3-06-ribbon-L.png` | **Ribbon** | Bookmark ribbon carrying a serif L |
| `concept-v3-07-ring-monogram-L.png` | **Ring** + L | Companion ring with L nested at center (§4.3) |
| `concept-v3-08-envelope-of-light.png` | Envelope of **light** | White letter (the "light") emerging from an ink envelope |
| `concept-v3-09-crescent-L.png` | **Crescent** | Sliver of light cradling a serif L |
| `concept-v3-10-dark-tile-L.png` | Dark **tile** L | Dark-mode: off-white L on warm-black tile |

> `concept-v3-05` was not produced: the first attempt was flagged by the image
> moderation system, and the retry hit the OpenAI account's billing hard limit.
> Re-run `generate3.py` (concept 05 only) once billing is topped up.

## Round 1 (`concept-NN-*`)

| File | Concept | Idea |
| ---- | ------- | ---- |
| `concept-01-serif-L.png` | Serif **L** monogram | Editorial wordmark icon |
| `concept-02-lowercase-l-dot.png` | Lowercase **l** + dot | The "dot is the workhorse" motif |
| `concept-03-companion-ring.png` | Companion **ring** | The assistant identity mark (§4.3) |
| `concept-04-brief-page.png` | **Brief** page | "Morning brief" as a glyph |
| `concept-05-light-rings.png` | Concentric **rings** | Light (lumen) without glow |
| `concept-06-hairline-envelope.png` | Hairline **envelope** | "Lines, not fills" |
| `concept-07-ink-tile-L.png` | Inverted **ink tile** L | The one loud filled surface |
| `concept-08-dawn-arc.png` | **Dawn** arc | Editorial sunrise, no color |
| `concept-09-lumen-wordmark.png` | **Lumen** wordmark | Book-cover typographic |
| `concept-10-the-dot.png` | The **dot** | Pure reduction |

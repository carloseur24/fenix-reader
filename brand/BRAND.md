# fenixReader brand contract

The locked identity for **fenixReader** (Fenixsoft VE). Everything here is a
rule, not a suggestion: if a change needs to break one, the identity changed
and this file changes first. Written for a developer or agent with no other
context.

Source artefacts: the supplied kit in
`fenixReader-brand-kit/` (isotipo, isologo, wordmark, PWA icons, web-optimised
exports). Assets already live in this repo under `public/brand/`.

Runtime values live in code, not in prose:

- App source of truth — [`../src/styles/tokens.css`](../src/styles/tokens.css)
- Reference copy of the kit — [`./tokens.css`](./tokens.css) (no font import;
  the app self-hosts IBM Plex through `@fontsource`)

---

## 1. Palette

| Token | Value | Role | Notes |
|---|---|---|---|
| `--fr-navy` | `#071836` | Primary ink; wordmark on light surfaces; body text | 15.9:1 on white |
| `--fr-navy-deep` | `#040B1A` | Night ground; inverse surface | Never body text on light |
| `--fr-gold` | `#D9B15F` | Fills, rules, indicators, active marks | **2.02:1 on white — never text on light** |
| `--fr-gold-dark` | `#C5953D` | Pressed / hover fill for gold controls | Still a fill, still not text on light |
| `--fr-white` | `#FFFFFF` | Light surface; inverse ink on navy | — |
| `--fr-surface` | `#F8FAFC` | Panel and sunk surface on light | — |
| `--fr-border` | `#E2E8F0` | Hairlines on light | Structure, never decoration |

Themes map these onto `--paper` / `--ink` / `--rule` / `--accent`. The accent
used for **text** is `--accent-text` (darkened gold), which clears 4.5:1 on
every theme. Gold itself is a surface colour.

**Gold rule:** gold may fill a shape, draw a rule, mark an active indicator or
dot. It may not be a glyph, a label, a heading or a link on a light surface. If
you need gold-coloured text, use `--accent-text`.

---

## 2. Type

| Face | Weights | Use |
|---|---|---|
| **IBM Plex Sans** | 400, 600 | All UI and chrome: labels, buttons, titles, navigation, the wordmark |
| **IBM Plex Mono** | 400, 500 | Numerals, counters, page numbers, small uppercase labels, code |
| **Book face** | user-chosen | **Reading surface only** — the chosen EPUB/PDF rendition text |

The book face is selected in the appearance panel from `FONTS`
(`--font-serif` in `src/styles/tokens.css`). It is **confined to the reading
surface**. Chrome must never borrow it, no matter how "editorial" a cover title
or a chapter label looks. The only legitimate `--font-serif` consumers are:

1. the book rendition (EPUB iframe stylesheet and PDF text layer), and
2. the appearance panel's live font previews, which must show each real face.

Everything else uses `var(--font-sans)`; figures and labels use
`var(--font-mono)`.

---

## 3. Wordmark and isotipo

The wordmark is **type, not an image** in app chrome:

- `fenix` at **400**, `Reader` at **600**, same family (IBM Plex Sans).
- Tracking **`-0.02em`** on the lockup.
- One word, tight optical spacing: **no gap** between `fenix` and `Reader`.
- Two approved tones only: navy `#071836` on light surfaces, white/near-white
  (`#E8EDF5`) on night. Nothing else.

The **origami fenix isotipo** is locked to the wordmark. Clear space around the
isotipo is **0.5× cap height** on every side; the gap between isotipo and text
is the same 0.5× cap height (implemented as `0.35em`, since Plex cap height is
~0.70em). Do not crop, rotate, recolour or redraw it.

### Variants and where each is allowed

| Variant | Composition | Allowed |
|---|---|---|
| **Horizontal** (default) | isotipo left, wordmark right, baseline-centred | App header, docs header, email signature, any wide space |
| **Stacked** | isotipo above, wordmark below, centred | Splash, PWA launch, square/editorial contexts |
| **Wordmark only** | `fenixReader` type | Tight horizontal chrome where the isotipo would crowd |
| **Isotipo only** | mark alone | PWA icon, maskable icon, avatar — **never** as the chrome wordmark |

Use `Wordmark.astro` / `Wordmark.tsx` in this app. Do not place the wordmark
PNG in chrome: text stays sharp at every size and enforces the weight pairing.

```
<Wordmark variant="horizontal" size="md" tone="auto" />
```

Props: `variant` (`horizontal` | `stacked`), `size` (`sm` | `md` | `lg`), `tone`
(`auto` | `light` | `dark`). `tone="auto"` follows the document's
`data-theme="night"` (light ink); sepia and paper are light surfaces. Both
components share `src/components/brand/brand-lockup.css` — change the lockup
there, once.

---

## 4. Spacing, scale and structure

Do not copy numbers into components. The scale is defined once in
[`../src/styles/tokens.css`](../src/styles/tokens.css):

- spacing `--space-1` … `--space-9` (4/8 px scale)
- type `--text-2xs` … `--text-3xl` (12 px floor)
- weights `--weight-regular` / `--weight-semibold`
- structure `--hairline`, `--hairline-strong`, `--measure`, `--gutter`
- `--radius: 0px`

Hairlines are the structural device. Group with a rule, a change of surface or
space — never with a card around prose.

---

## 5. Do not

- **No gold text on light.** `#D9B15F` on white is 2.02:1. Fills and rules only.
- **No border radius.** `--radius` is `0`. Pills, rounded cards and rounded
  inputs are off-brand.
- **No shadows on flat surfaces.** Depth comes from hairlines and surface
  changes. (The one permitted shadow is the mobile sheet's `--shadow-sheet`.)
- **No wordmark recolouring** outside navy-on-light and white-on-night. No
  gold wordmark, no gradients, no outlines.
- **No gradients** anywhere in the identity.
- **No book face in chrome.** Plex Sans and Plex Mono only, outside the reading
  surface.
- **No stretched, blurred, rotated or re-typeset wordmark.** Do not substitute
  another sans; the two-weight Plex pairing is the mark.

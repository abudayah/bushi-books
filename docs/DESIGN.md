# Bushi Books — Desktop Design System

> **Scope:** The Electron desktop app (`src/renderer/`). Tokens and primitives live in [`src/renderer/styles.css`](../src/renderer/styles.css); theme metadata lives in [`src/shared/themes.ts`](../src/shared/themes.ts). The Cloud Admin console (`cloud/`) uses AWS Cloudscape instead and is out of scope here.
>
> **Rule of thumb:** Always style with semantic CSS variables (`var(--color-ink)`, `var(--shadow-ink)`, …) or the matching Tailwind utilities (`bg-surface`, `text-ink`, `border-ink`, `bg-cream`, …). Never hard-code hex values in components, or themes and dark mode will break.

---

## 1. Visual Language: Playful 2D Storybook Cartoon

- **Flat fills:** No gradients on buttons, cards, inputs, or app backgrounds. Gradients are allowed only to make book objects look realistic (paper grain, spine shading, cover title scrims).
- **No glass or neon:** No `backdrop-filter` blur, glows, or soft blurry shadows on UI controls.
- **Ink outline + offset shadow:** Interactive controls, cards, and books use a crisp `2px solid var(--color-ink)` outline (books use `2.5px`) and a flat, vertically offset shadow in a translucent ink tint (`0 3px 0 var(--shadow-ink)`, where `--shadow-ink` is ~22% ink in light mode).
- **Tactile press:** Buttons lift on hover (`translateY(-1px)`) and push down on `:active` (`translateY(2px)`, shadow shrinks to `0 1px 0`).
- **Polka-dot canvas:** `.app-bg` = `var(--color-canvas)` + `radial-gradient(var(--dot-color) 1.5px, transparent 1.5px)` at `24px 24px`.

---

## 2. Themes & Color Modes

Two independent settings, applied as attributes on `<html>`:

| Setting | Attribute | Values | Default |
| --- | --- | --- | --- |
| **App theme** (accent palette) | `data-theme` | `monochrome` (Black & White), `classic`, `ocean`, `forest`, `sunset`, `lavender` | `monochrome` |
| **Color mode** | `data-color-mode` | `system`, `light`, `dark` (system resolves to light/dark) | `system` |

- The theme is chosen in **Settings → Appearance & Language**. Color mode is cycled from the top-bar Sun / Moon / Monitor button.
- Dark mode first overrides the shared surface and ink tokens (`:root[data-color-mode='dark']`), then each theme adds its own dark accent overrides (`:root[data-color-mode='dark'][data-theme='…']`), so every theme keeps its identity in the dark.
- Reading surfaces (`bg-cream`, the full-screen reader) follow the active color mode. There is no separate reader-only night toggle anymore.

### 2.1 Semantic tokens

Token names keep their historical names (`purple`, `gold`) but are **roles**, not literal colors: `--color-purple` is the *primary* color and `--color-gold` is the *accent* color in every theme.

| Token | Role | Classic (light) |
| --- | --- | --- |
| `--color-canvas` | App background | `#FAF5FF` |
| `--color-surface` | Cards, panels, inputs, modals | `#FFFFFF` |
| `--color-subtle` | Tinted pills, inactive tiles, shelf strips | `#F1E8FF` |
| `--color-cream` | Book pages & reading paper | `#FFF9EC` |
| `--color-ink` | Text, outlines | `#2D1B4E` |
| `--color-ink-muted` | Secondary labels, hints, dates | `#6B588E` |
| `--color-purple` / `--color-purple-dark` | Primary fill / pressed | `#8B5CF6` / `#6D28D9` |
| `--btn-primary-hover` | Primary hover fill | `#7C3AED` |
| `--color-gold` / `--color-gold-dark` | Accent fill / hover | `#FFD147` / `#F4B81A` |
| `--color-mint`, `--color-coral`, `--color-sky` | Success, destructive, playful badge | `#4ADE80`, `#FB7185`, `#38BDF8` |
| `--on-primary`, `--on-accent` | Text on primary / accent fills | `#FFFFFF`, ink |
| `--shadow-ink`, `--shadow-ink-hover`, `--shadow-ink-soft`, `--shadow-inset` | Offset & inset shadows | ink at 22% / 28% / 14% / 7% |
| `--danger-*`, `--good-*`, `--warn-*` | Status backgrounds & text | rose / green / amber |
| `--focus-ring`, `--placeholder-ink`, `--dot-color`, `--scrim`, `--frost` | Focus, placeholders, canvas dots, modal scrim, frosted chrome | — |

### 2.2 Theme palettes (light)

| Theme | Canvas | Subtle | Primary | Accent | Ink |
| --- | --- | --- | --- | --- | --- |
| **Black & White** (`monochrome`) | `#FAFAFA` | `#EFEFEF` | `#18181B` | `#A1A1AA` | `#09090B` |
| **Classic** | `#FAF5FF` | `#F1E8FF` | `#8B5CF6` | `#FFD147` | `#2D1B4E` |
| **Ocean** | `#F0F9FF` | `#E0F2FE` | `#0284C7` | `#5EEAD4` | `#0F3554` |
| **Forest** | `#F4FAF3` | `#E3F2E1` | `#15803D` | `#F5C969` | `#1E3A29` |
| **Sunset** | `#FFF7F2` | `#FFE4D6` | `#D94862` | `#FFCF5C` | `#4A1D2E` |
| **Lavender** | `#F5F0FF` | `#EDE4FF` | `#7C3AED` | `#F5B8E8` | `#362159` |

These match the swatches in `THEME_DEFINITIONS`. Update both places together when adding or changing a theme.

---

## 3. Typography

Fredoka and Noto Naskh Arabic are bundled via `@font-face`, so the app needs no font network requests.

| Use | Token | Stack |
| --- | --- | --- |
| UI (LTR) | `--font-ui` | `'Fredoka', 'Nunito', 'Quicksand', ui-rounded, 'SF Pro Rounded', system-ui, sans-serif` |
| UI (Arabic) | `--font-arabic-ui` | `'Noto Naskh Arabic', 'SF Arabic', 'Geeza Pro', 'Noto Sans Arabic', 'Fredoka', …` |
| English story text | `--font-story` (overridable per book via `--book-font`) | `'Iowan Old Style', 'Georgia', serif`, line-height `1.75` |
| Arabic story text | `--font-arabic` (overridable via `--book-font-arabic`) | `'Noto Naskh Arabic', 'SF Arabic', 'Geeza Pro', 'Noto Sans Arabic', 'Tahoma', sans-serif`, line-height `2.0` |

**Weights:** headings `700–900`, buttons `700`, body `500`.

---

## 4. Component Primitives (`@layer components`)

Primitives live in the Tailwind `components` layer so utilities (`px-3`, `pl-10`, …) can override them.

| Class | Spec |
| --- | --- |
| `.btn` | `2px` ink border, radius `16px`, weight `700`, padding `0.55rem 1.1rem`, shadow `0 3px 0 var(--shadow-ink)`; hover `-1px` / `0 4px 0`; active `+2px` / `0 1px 0`; disabled opacity `0.45`, no transform; focus-visible `3px` `--focus-ring` outline |
| `.btn-primary` | `--color-purple` fill, `--on-primary` text, hover `--btn-primary-hover` |
| `.btn-gold` | `--color-gold` fill, `--on-accent` text, hover `--color-gold-dark` |
| `.btn-ghost` | `--color-surface` fill, ink text, hover `--color-subtle` |
| `.btn-danger` | `--danger-bg` fill, `--danger-text` text, hover `--danger-bg-hover` |
| `.card` | Surface fill, `2px` ink border, radius `22px`, shadow `0 5px 0 var(--shadow-ink)` |
| `.field` | Surface fill, `2px` ink border, radius `14px`, padding `0.65rem 0.9rem`, inset `0 2px 0 var(--shadow-inset)`; focus = primary border + `3px` `--focus-ring` |
| `.chip` / `.chip-gold` | Pill (`999px`), `2px` ink border, `0.72rem` / `700`, subtle fill (or accent fill for `.chip-gold`) |
| `.shadow-ink-sm/md/lg` | `0 3px` / `0 4px` / `0 6px` offset shadow helpers |
| `.range-accent` | Range sliders tinted with the primary color |

---

## 5. Screen Patterns

### 5.1 Top bar (`App.tsx`)
- `64px`, surface background, `2px` ink bottom border, and draggable (`.drag-bar`) with `pl-24` for macOS traffic lights.
- **Start:** Logo (`38px` icon + "Bushi **Books**" with "Books" in primary) that always returns to the bookshelf. There are no Bookshelf / Create nav tabs.
- **End:** An accent "writing… %" pill while a book is generating, then the profile switcher, color-mode toggle, a monospace **Developer** badge (only when the server enables Developer Mode), and the icon-only Settings button.

### 5.2 Bookshelf (`LibraryScreen.tsx`, `BookCover.tsx`)
- Responsive grid `grid-cols-2 → sm:3 → md:4 → lg:5 → xl:6` with `gap-5`. A dashed **"Make a new book"** tile always comes first.
- Toolbar controls appear only when useful: the profile scope toggle when there are multiple profiles, search at 4 or more books (or while a query is active), and a favorites filter.
- **Hardcover:** `aspect-[3/4]`, `2.5px` ink outline, radius `6px 18px 18px 6px` (mirrored in RTL), and stacked page edges from layered offset shadows (`--color-cream` + `--page-edge-2`), plus spine and crease overlays.
- **Cover content:** full-bleed illustration with no AI text baked in, the title over a dark top scrim (white, up to 3 lines), an age pill at the bottom-start corner, and a "more" button that opens card details and actions (Read, PDF, favorite, delete).
- **Hover:** cards lift `translateY(-4px)`. Deleting a book requires the grown-up PIN.

### 5.3 Book wizard (`WizardScreen.tsx`, `components/wizard/`)
- A centered `max-w-3xl` column with a `WizardStepper` above a single `.card`. Five steps:
  1. **Your story:** title (optional; Bushi can invent one), idea with voice input and a "Surprise me" chip, language, genre, pages slider, and age slider.
  2. **Characters:** add or edit up to the max (name, type, appearance, personality), or let Bushi invent them.
  3. **Your world:** setting and plot presets, a custom setting, or "surprise".
  4. **Your book:** illustration frequency and page layout / panels.
  5. **Create:** a review summary with "invented by Bushi" markers, then Create.
- Choice tiles: `2px` ink border, selected = accent fill + offset shadow, unselected = subtle fill.

### 5.4 Reader & full-screen mode (`ReaderScreen.tsx`, `FullScreenReader.tsx`, `BookSheet.tsx`)
- An open two-page spread on the canvas: cream pages, center spine shadow, and 3D page flips (LTR for English, RTL for Arabic).
- Pages render through the 6 CSS Grid scene blueprints shared with PDF export (`src/main/pdf/template.ts`), including zero-image `typographic` / `ambient` / `reuse-scene` pages.
- Quiet chrome: back to bookshelf, `A−` / `A+`, read-aloud controls, full screen, PDF, and per-page feedback.
- Full-screen mode is a fixed overlay with a cream background (dark in dark mode), arrow-key and click navigation with RTL-aware arrows, and side-by-side illustration and text on wide viewports.

### 5.5 Settings (`DadSettings.tsx`, `screens/settings/`)
- The same card style, with tabs shown as `.btn` (active = primary, inactive = ghost):
  - **Appearance & Language:** theme picker with swatches and UI language (EN/AR).
  - **Safety & Limits:** access state (read-only / activated) and the server-synced page and daily limits (read-only display), plus Change PIN.
  - **Reading Preferences:** read-aloud voice, speed, and a voice preview.
  - **Updates & About:** version and update check / download / restart.
  - **Developer Mode:** only when the server grants it and the PIN is entered; shows runtime and diagnostics.
- There are no API-key or endpoint fields. AI access is managed by the cloud (see [ARCHITECTURE.md](ARCHITECTURE.md)).

---

## 6. Bilingual & RTL Rules

- Every UI string goes in **both** `src/renderer/i18n/en.ts` and `src/renderer/i18n/ar.ts`.
- Use logical properties and utilities (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `inset-inline-*`). Mirror asymmetric decorations (book radii, page-edge shadows, hover tilt) under `[dir='rtl']`.
- Story language is chosen per book and is independent of the UI language.

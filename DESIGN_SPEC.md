# Bushi Books — Exact 2D Cartoon Design Specification

> **Design Reference & Token Guide:** Follow these hex colors, borders, shadows, radii, spacing, fonts, and layout rules as the baseline visual language for the **Classic** theme. The app also supports additional light-canvas themes (**Ocean**, **Forest**, **Sunset**, **Lavender**) via CSS custom properties in `src/renderer/styles.css`, and Full-Screen Reading Mode provides a **Cozy Night** toggle. Avoid arbitrary un-themed dark backgrounds, gradients, blur/glass effects, or neon glows.

---

## 1. Visual Language: Playful 2D Storybook Cartoon
- **No gradients** on buttons, cards, or backgrounds (solid flat fills only).
- **No neon glows**, **no `backdrop-filter` blur**, **no soft blurry shadows** on UI controls.
- **Signature 2D Ink & Hard Shadow:** Every interactive control, card, and book uses crisp dark-plum ink borders (`2px solid #2D1B4E`) and flat hard-offset 2D shadows (`0 4px 0 #2D1B4E` or `3px 4px 0 #2D1B4E`).
- **Tactile Cartoon Press:** Buttons physically push down on `:active` (`transform: translateY(3px)` and shadow shrinks from `0 4px 0` to `0 1px 0`).

---

## 2. Exact Color Tokens (`src/renderer/styles.css`)

| Token | Hex | Usage |
|---|---|---|
| `--bg-canvas` | `#FAF5FF` | App background (light warm lavender-cream) |
| `--bg-surface` | `#FFFFFF` | Cards, panels, inputs, modals |
| `--bg-subtle` | `#F1E8FF` | Soft tinted pills, inactive tabs, shelf strips |
| `--bg-cream` | `#FFF9EC` | Book pages & warm reading paper |
| `--ink` | `#2D1B4E` | Primary text, all `2px` cartoon outlines & hard shadows |
| `--ink-muted` | `#6B588E` | Secondary labels, hints, dates |
| `--purple` | `#8B5CF6` | Primary cartoon button fill & active highlights |
| `--purple-dark` | `#6D28D9` | Primary button hover fill |
| `--gold` | `#FFD147` | Sunny yellow accent button ("Make a new book", "PDF", stars) |
| `--gold-dark` | `#F4B81A` | Yellow button hover fill |
| `--mint` | `#4ADE80` | Success / positive status |
| `--coral` | `#FB7185` | Destructive / delete buttons |
| `--sky` | `#38BDF8` | Optional playful badge accent |

- **Subtle Cartoon Background Texture:** Flat `#FAF5FF` with ultra-subtle polka dots (`radial-gradient(#E3D4FF 1.5px, transparent 1.5px)` at `24px 24px` spacing). No dark radial blobs.

---

## 3. Typography
- **UI Font:** `'Fredoka', 'Nunito', 'Quicksand', ui-rounded, 'SF Pro Rounded', system-ui, sans-serif` (friendly rounded cartoon feel; `ui-rounded` / `SF Pro Rounded` renders natively on macOS with zero network dependency!).
- **English Story Font:** `'Iowan Old Style', 'Georgia', serif`, `line-height: 1.75`.
- **Arabic Story Font:** `'Geeza Pro', 'Noto Naskh Arabic', 'Al Bayan', Tahoma, serif`, `line-height: 2.0`.
- **Weights:** Headings `700–800` (`#2D1B4E`), buttons `700`, body `500`.

---

## 4. Exact 2D Cartoon Component Primitives (`@layer components`)

### 4.1 Buttons (`.btn`)
- Base: `border: 2px solid #2D1B4E; border-radius: 16px; font-weight: 700; padding: 0.55rem 1.1rem; box-shadow: 0 4px 0 #2D1B4E; transition: transform 80ms ease, box-shadow 80ms ease, background-color 120ms ease;`
- Hover (not disabled): `transform: translateY(-1px); box-shadow: 0 5px 0 #2D1B4E;`
- Active (not disabled): `transform: translateY(3px); box-shadow: 0 1px 0 #2D1B4E;`
- Disabled: `opacity: 0.45; box-shadow: 0 2px 0 #2D1B4E; cursor: not-allowed; transform: none;`
- Variants:
  - `.btn-primary`: `background: #8B5CF6; color: #FFFFFF;` (hover `#7C3AED`)
  - `.btn-gold`: `background: #FFD147; color: #2D1B4E;` (hover `#F4B81A`)
  - `.btn-ghost`: `background: #FFFFFF; color: #2D1B4E;` (hover `#F1E8FF`)
  - `.btn-danger`: `background: #FFE4E6; color: #BE123C; border-color: #2D1B4E;` (hover `#FECDD3`)

### 4.2 Cards & Modals (`.card`)
- `background: #FFFFFF; border: 2px solid #2D1B4E; border-radius: 22px; box-shadow: 0 6px 0 #2D1B4E;`

### 4.3 Inputs & Selects (`.field`)
- `background: #FFFFFF; color: #2D1B4E; border: 2px solid #2D1B4E; border-radius: 14px; padding: 0.65rem 0.9rem; box-shadow: inset 0 2px 0 rgba(45, 27, 78, 0.08);`
- Focus: `border-color: #8B5CF6; box-shadow: 0 0 0 3px #DDD6FE;`
- Placeholder: `#9585B5`.
- Keep `.field` inside `@layer components` so Tailwind utilities like `pl-10` work!

### 4.4 Chips / Badges (`.chip`)
- `border: 2px solid #2D1B4E; border-radius: 999px; padding: 0.18rem 0.6rem; font-size: 0.72rem; font-weight: 700; background: #F1E8FF; color: #2D1B4E;`
- `.chip-gold`: `background: #FFD147; color: #2D1B4E;`

---

## 5. Exact Screen Layouts (Simple & Minimal)

### 5.1 Minimal Top Bar (`App.tsx`)
- Background: `#FFFFFF`, bottom border `2px solid #2D1B4E`, height `64px` (with macOS traffic-light padding `pl-24` on `darwin`).
- **Left:** Clickable **Bushi Books** logo (`38px` rounded-xl icon with `2px solid #2D1B4E` border + bold `"Bushi"` in `#2D1B4E` and `"Books"` in `#8B5CF6`). Clicking always returns to the Bookshelf.
- **No redundant `Bookshelf` / `Create` nav tabs.**
- **Right:** Profile switcher pill (`.btn .btn-ghost`, compact) + small icon-only Dad Settings button (`⚙`, `.btn .btn-ghost`, `title="Dad's settings"`).

### 5.2 Physical Cartoon Hardcover Bookshelf (`LibraryScreen.tsx`)
- **Minimal toolbar (only shown when needed):**
  - Show `Bushi / Everyone` toggle **only if `profiles.length > 1`**.
  - Show the search input **only if `books.length >= 4` or `search` is non-empty**.
- **Bookshelf Grid:** `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-8` with generous spacing.
- **First item on the shelf (always visible):** A matching portrait `aspect-[3/4]` **"+ Make a New Book"** hardcover silhouette (`border: 2.5px dashed #8B5CF6; background: #FFFFFF; border-radius: 8px 18px 18px 8px; box-shadow: 4px 5px 0 #DDD6FE;`) with a cute `+` icon and `"Make a new book"` label. Clicking opens the Wizard.
- **Each Book = Realistic 2D Cartoon Physical Hardcover (`aspect-[3/4]`):**
  - Rounded right corners, firmer left spine (`border-radius: 6px 18px 18px 6px`).
  - Thick `2.5px solid #2D1B4E` outline + **stacked cream page-edge effect** using layered box-shadow (`6px 6px 0 #FFF9EC, 6px 6px 0 2px #2D1B4E, 10px 10px 0 #E9D5FF, 10px 10px 0 2px #2D1B4E` — looks like a real illustrated physical hardcover!).
  - Left-side vertical spine crease line (`14px` from left, `2px solid rgba(45,27,78,0.28)` + soft light highlight strip).
  - **Hover lift:** `transform: translateY(-6px) rotate(-1deg);` (playful 2D tilt!).
  - **Everything on the cover:**
    - Full-bleed cover illustration (no AI text baked in).
    - Top banner strip (`bg-[#2D1B4E]/80` or crisp cream ribbon with `#2D1B4E` border): **Title** + **Author** (`By Bushi` / `بقلم Bushi`).
    - Bottom cover footer strip (clean cream/white pill bar with `2px solid #2D1B4E`): **Age · Pages · Format · Lang** (e.g. `Age 8 · 12p · Chapter · EN` or `العمر ٨ · ١٢ ص · فصول · عربي`).
    - Favorite `★` badge in top-right corner if favorited.
  - **Hover action tray (cleanly below or floating at bottom of cover on hover/focus):** Compact 2D cartoon icon buttons for **Read** (`.btn-primary`), **PDF** (`.btn-gold`), **★**, and **🗑** (`.btn-danger`). Clicking anywhere on the cover opens the book directly.

### 5.3 Calm, Focused Book Wizard (`WizardScreen.tsx`)
- Single centered `.card` (`max-w-2xl`), clean light surface `#FFFFFF`.
- Top header: Bushi icon (`56px`, `2px solid #2D1B4E`, `box-shadow: 0 3px 0 #2D1B4E`) + `"Let's make a book!"` (`#2D1B4E`).
- **Book Title** (large `.field`), **Story Idea (optional)** with ONE subtle `"✨ Surprise me"` cartoon chip button that cycles fun Muslim-kids-friendly ideas (no cluttered 4-chip row!).
- **Format** (`Chapter Book` / `Graphic Novel`) & **Language** (`English` / `العربية`) as chunky 2D cartoon toggle tiles (`border: 2px solid #2D1B4E`, selected = `#FFD147` fill + `0 4px 0 #2D1B4E`, unselected = `#F1E8FF` fill).
- **Genre** select + compact **Pages (4–25)** & **Age (1–12)** sliders side-by-side.
- Footer: `Written by <Name>` + `Back` (`.btn-ghost`) + `✨ Create my book` (`.btn-gold`).

### 5.4 Realistic Book Reader & True Full-Screen Mode (`ReaderScreen.tsx`, `FullScreenReader.tsx`)
- **Desk Background:** Warm `#FAF5FF` canvas so the physical open book pops with a crisp `2.5px solid #2D1B4E` cover outline and `0 10px 0 #2D1B4E` 2D shadow.
- **Auto-quiet chrome:** Top & bottom reader bars stay light, compact, and unobtrusive (`← Bookshelf`, `A−`, `A+`, `📄 Cream` / `🌙 Night`, `⛶ Full screen`, `⬇ PDF`).
- **True Full-Screen Mode:** Rendered via `createPortal(..., document.body)` at `fixed inset-0 z-50`.
  - Default theme: **Warm Cream Paper** (`#FFF9EC`, ink `#2D1B4E`) with crisp 2D cartoon buttons (`#FFFFFF` fill, `2px solid #2D1B4E`, `0 3px 0 #2D1B4E`).
  - Optional **Cozy Night** toggle (`#1F1336` background, `#FAF5FF` text, buttons `#352359` fill with `#FAF5FF` text and `2px solid #C4B5FD` border — 100% readable!).
  - On wide viewports (`lg:`), display illustration and story text **side-by-side** in Full-Screen Mode so text is big, airy, and requires **zero scrolling**!
  - Fix RTL arrows: Left = Next (`disabled={index >= sheets.length - 1}`), Right = Previous (`disabled={index === 0}`).

### 5.5 Dad Settings (`DadSettings.tsx`)
- Same cheerful light 2D cartoon card style (white card, `#2D1B4E` outlines, chunky 2D PIN pad keys that press down!).
- Five tabs: **Appearance** (open to kids for theme and UI language), plus PIN-locked **API & Endpoints** (with Region presets Singapore / US East / Beijing / Frankfurt), **Safety & Limits**, **Updates**, and **Under the Hood** (Runtime & Diagnostics).

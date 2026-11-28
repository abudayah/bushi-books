# Bushi Books — Product & Technical Specification

## 1. Overview
**Bushi Books** is a local-first Electron desktop application where children (ages 1–12) can create, read, and export original illustrated **Chapter Books** and **Graphic Novels** powered by Alibaba Cloud's Token Plan AI models.

- **Audience:** Kids (ages 1–12) with zero login required; Dad manages API keys, model catalog/routing, skills, steering commands, and limits behind a PIN-protected settings screen (default PIN: `1308`).
- **Aesthetic:** Magical **Dark Purple** theme (`#140B24` / `#1E1136` base, `#A855F7` lavender accents, `#F5C451` warm gold highlights) with a custom colourful app icon.
- **Cultural Values:** All stories and illustrations must be respectful to Muslim kids' culture (*adab*, kindness, honesty, family, gratitude, modest attire in illustrations, no inappropriate content, never depicting prophets).

## 2. Tech Stack & Architecture
- **Shell:** Electron (Main process + Preload IPC bridge + Renderer)
- **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS
- **Packaging:** `electron-builder` configured for macOS (`.dmg`) and Windows (`.exe`)
- **Storage:** Local-only in `app.getPath('userData')`:
  - `config.json` (Dad settings, PIN hash/salt, API key/endpoint, model catalog & routing, steering commands, MCP servers)
  - `profiles.json` (local child profiles: `id`, `name`, `age`, `avatar`, `createdAt`)
  - `skills/` (built-in + custom `SKILL.md` files)
  - `library/<bookId>/book.json` + `library/<bookId>/assets/cover.png`, `page-01.png`, ...
- **PDF Export:** Native Electron `BrowserWindow` + `webContents.printToPDF()` (100% offline, full Arabic RTL & English support, embedded local images).

## 3. Core Features

### 3.1 Local Profiles (No Sign-In)
- Create, edit, and switch between local profiles (Name + Age 1–12 + cute avatar).
- The active profile's **Name** is automatically used as the book's **Author** ("By <Name>").
- The active profile's **Age** pre-fills the book's target age (editable 1–12 per book).

### 3.2 Book Creation Wizard (Kid-Friendly)
- **No model picker for kids** — the app automatically routes to the best configured Alibaba models.
- Fields:
  - **Book Title** (required)
  - **Story Idea / Premise** (optional 1–2 sentences)
  - **Format:** `Chapter Book` or `Graphic Novel`
  - **Genre:** Adventure, Bedtime, Animal Friends, Fantasy & Wonder, Science & Discovery, Kindness & Family, Golden Age History
  - **Language:** `English` (`en`, LTR) or `Arabic` (`ar`, RTL — with optional *tashkeel*/diacritics for younger ages)
  - **Length:** 4 to **25 pages max** (enforced hard cap at 25)
  - **Target Age:** 1 to 12 (scales vocabulary, sentence length, and page density)
- **Generation Pipeline:**
  1. **Outline + Character & Style Bible** (ensures visual consistency across all pages)
  2. **Story & Page/Panel Script** (respecting active `SKILL.md` skills + Dad's steering commands + Muslim kids guardrails)
  3. **Colourful Cover Art** (vibrant illustrated cover + title & author typography)
  4. **Page Illustrations** (saved incrementally to disk after each page so progress is never lost; supports cancel and per-page / cover regeneration)

### 3.3 Smart Alibaba Model Routing & Editable Model Catalog
- Uses the user's **Alibaba Token Plan** API key & OpenAI-compatible base URL (with optional separate Image API endpoint/key override if needed).
- Pre-populated **Available Models Catalog** (fully editable/updatable in Dad Settings):
  - **Text / Reasoning:** `qwen4-max`, `qwen3.8-max`, `qwen3.8-flash`, `qwen3.7-plus`, `qwen3.7-max`, `qwen3.6-flash`, `auto`, `deepseek-v4.1-flash-1017`, `deepseek-v4.1-flash`, `deepseek-v4-pro-0813`, `deepseek-v4-pro`, `deepseek-v4-flash-0731`, `glm-5.3`, `glm-5.2`
  - **Image Generation:** `qwen-image-3.0-pro`, `wan2.7-image-pro`, `wan2.7-image`
  - **Audio / TTS (cataloged for future read-aloud):** `qwen-audio-3.0-tts-plus`, `qwen-audio-3.0-asr-flash`, `qwen-audio-3.0-realtime-plus`
  - **Video (cataloged):** `wan3.0-video`, `happyhorse-1.1-r2v`, `happyhorse-1.1-t2v`, `happyhorse-1.1-i2v`
- **Default Smart Routing (editable by Dad):**
  - Outline & Character Bible: `qwen3.8-flash` (fallback `qwen4-max`)
  - Story Writing: `qwen4-max` (fallback `qwen3.8-max`, `auto`)
  - Cover Illustration: `wan2.7-image-pro` (fallback `qwen-image-3.0-pro`)
  - Inner Page Illustrations: `wan2.7-image` (fallback `wan2.7-image-pro`, `qwen-image-3.0-pro`)

### 3.4 Private Library
- Beautiful dark-purple bookshelf displaying colourful covers, title, author, format badge, language badge, page count, and creation date.
- Filter by active profile or all profiles, search, delete, open in Book Reader, or export to PDF.

### 3.5 Realistic Book Reader & Full-Screen Reading Mode
- **Realistic Book View:** Open two-page spread with realistic center spine shadow, 3D page-turn animation, cover & title page ("Written by <Author>"), page numbers, and regenerate-illustration button per page.
- **LTR & RTL Support:** English books flip Left-to-Right; Arabic books flip Right-to-Left (spine on the right, clean Arabic fonts).
- **Full-Screen Reading Mode:**
  - Distraction-free full-screen overlay (`F` or Full-Screen button, `Esc` to exit).
  - Large, easy-to-read typography with `A-` / `A+` font-size controls and comfortable line height.
  - Theme toggle: **Dark Purple Cozy** (default) or **Warm Cream Paper**.
  - Keyboard arrows (`←` / `→`) and click/swipe page turns.

### 3.6 PDF Export
- One-click **Download PDF** via native Electron `printToPDF()`.
- Renders colourful cover, title page, all story pages/graphic-novel panels with embedded illustrations, page numbers, and proper English LTR or Arabic RTL layout.

### 3.7 Dad's PIN-Protected Settings (Default PIN: `1308`)
- Protected by a 4-digit PIN pad (default `1308`, changeable by Dad).
- Sections:
  1. **Alibaba API Config:** Token Plan API Key, Base URL, optional Image Endpoint override, Test Connection button.
  2. **Smart Model Routing & Catalog:** Add/remove/update models in the catalog and assign default/fallback models per task.
  3. **Skills & Steering Commands:**
     - Built-in default `SKILL.md` skills (toggleable): *Muslim Kids Values & Adab*, *Age-Adaptive Writer (1–12)*, *Chapter Book & Graphic Novel Pacer*, *Arabic & Tashkeel Helper*.
     - Add/edit custom steering commands, paste/upload new `SKILL.md` files, or download from a URL.
  4. **Remote MCP Servers (Optional):** Toggle/add remote HTTP MCP endpoints (optional presets `https://mcp.quran.ai` and `https://mcp.tafsir.net/mcp`, off by default).
  5. **Safety & Limits:** Max pages (up to 25), optional daily book generation limit, Change PIN.

## 4. App Icon & Mascot
- **Bushi** is a cheerful little girl with cute glasses who loves reading.
- Custom colourful **Bushi Books** icon (little girl with glasses happily reading a glowing open storybook surrounded by purple & gold sparkles on a dark-purple background) provided as `build/icon.png` (1024x1024) + `public/icon.png` / `icon.icns` / `icon.ico` ready for `electron-builder`.

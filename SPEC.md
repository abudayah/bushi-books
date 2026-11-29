# Bushi Books — Product & Technical Specification

## 1. Overview
**Bushi Books** is a local-first Electron desktop application where children (ages 1–12) can create, read, and export original illustrated **Chapter Books** and **Graphic Novels** powered by Alibaba Cloud's Token Plan AI models.

- **Audience:** Kids (ages 1–12) with zero login required; Dad manages API keys, limits, updates, and runtime diagnostics behind a PIN-protected settings screen (PIN created on first launch).
- **Aesthetic:** Playful 2D storybook cartoon UI with five light-canvas themes (**Classic**, **Ocean**, **Forest**, **Sunset**, **Lavender**), plus Warm Cream Paper / Cozy Night reading modes and a custom colourful app icon.
- **Cultural Values:** All stories and illustrations must be respectful to Muslim kids' culture (*adab*, kindness, honesty, family, gratitude, modest attire in illustrations, no inappropriate content, never depicting prophets).

## 2. Tech Stack & Architecture
- **Shell:** Electron (Main process + Preload IPC bridge + Renderer)
- **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS
- **Packaging:** `electron-builder` configured for macOS Apple Silicon (`.dmg` / `.zip`, `arm64` only) and Windows (`.exe`, `x64`)
- **Storage:** Local-only in `app.getPath('userData')` (plus read-only bundled skills in app resources):
  - `config.json` (Dad settings, PIN hash/salt, API key/endpoint, model catalog & routing, steering commands, MCP servers)
  - `profiles.json` (local child profiles: `id`, `name`, `age`, `avatar`, `createdAt`)
  - `library/<bookId>/book.json` + `library/<bookId>/assets/cover.png`, `page-01.png`, ...
- **Bundled Skills:** `skills/<id>/SKILL.md` in app resources (`process.resourcesPath/skills` when packaged, read-only and updated via releases).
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

### 3.3 Smart Alibaba Model Routing (In Code)
- Uses the user's **Alibaba Token Plan** API key & OpenAI-compatible base URL configured locally in Dad Settings (never committed to git).
- **Available Models Catalog & Routing live in code** (updated via GitHub Releases auto-update):
  - **Text / Reasoning:** `qwen4-max`, `qwen3.8-max`, `qwen3.8-flash`, `qwen3.7-plus`, `qwen3.7-max`, `qwen3.6-flash`, `auto`, `deepseek-v4.1-flash-1017`, `deepseek-v4.1-flash`, `deepseek-v4-pro-0813`, `deepseek-v4-pro`, `deepseek-v4-flash-0731`, `glm-5.3`, `glm-5.2`
  - **Image Generation:** `qwen-image-3.0-pro`, `wan2.7-image-pro`, `wan2.7-image`
  - **Audio / TTS (cataloged for future read-aloud):** `qwen-audio-3.0-tts-plus`, `qwen-audio-3.0-asr-flash`, `qwen-audio-3.0-realtime-plus`
  - **Video (cataloged):** `wan3.0-video`, `happyhorse-1.1-r2v`, `happyhorse-1.1-t2v`, `happyhorse-1.1-i2v`
- **Smart Routing (managed in code):**
  - Outline & Character Bible: `qwen3.8-flash` (fallback `qwen4-max`)
  - Story Writing: `qwen4-max` (fallback `qwen3.8-max`, `auto`)
  - Cover Illustration: `wan2.7-image-pro` (fallback `qwen-image-3.0-pro`)
  - Inner Page Illustrations: `wan2.7-image` (fallback `wan2.7-image-pro`, `qwen-image-3.0-pro`)
- **Skills (`SKILL.md`), Steering Commands, and Optional Remote MCPs** also live in code and ship automatically via GitHub Releases.

### 3.4 Private Library
- Playful storybook bookshelf displaying colourful covers, title, author, format badge, language badge, page count, and creation date.
- Filter by active profile or all profiles, search, delete, open in Book Reader, or export to PDF.

### 3.5 Realistic Book Reader & Full-Screen Reading Mode
- **Realistic Book View:** Open two-page spread with realistic center spine shadow, 3D page-turn animation, cover & title page ("Written by <Author>"), page numbers, and regenerate-illustration button per page.
- **LTR & RTL Support:** English books flip Left-to-Right; Arabic books flip Right-to-Left (spine on the right, clean Arabic fonts).
- **Full-Screen Reading Mode:**
  - Distraction-free full-screen overlay (`F` or Full-Screen button, `Esc` to exit).
  - Large, easy-to-read typography with `A-` / `A+` font-size controls and comfortable line height.
  - Theme toggle: **Warm Cream Paper** (default) or **Cozy Night**.
  - Keyboard arrows (`←` / `→`) and click/swipe page turns.

### 3.6 PDF Export
- One-click **Download PDF** via native Electron `printToPDF()`.
- Renders colourful cover, title page, all story pages/graphic-novel panels with embedded illustrations, page numbers, and proper English LTR or Arabic RTL layout.

### 3.7 Dad Settings (PIN-Protected)
- Grown-up tabs are protected by a 4-digit PIN pad (created on first launch, changeable by Dad).
- Five tabs (Appearance is open to kids; the remaining four require the PIN):
  1. **Appearance:** App theme (Classic, Ocean, Forest, Sunset, Lavender) and UI language (English / Arabic).
  2. **API & Endpoints:** Token Plan API Key, Base URL, optional Image Endpoint override, and Test Connection button.
  3. **Safety & Limits:** Max pages (hard max 25), optional daily book generation limit, and Change PIN.
  4. **Updates:** Shows current app version and "Check for Updates" button (backed by `electron-updater` + GitHub Releases `abudayah/bushi-books`; Windows auto-downloads, macOS Apple Silicon opens the release page, Intel Macs are unsupported).
  5. **Under the Hood:** Runtime info, bundled skills/catalog summary, and diagnostics.

## 4. App Icon & Mascot
- **Bushi** is a cheerful little girl with cute glasses who loves reading.
- Custom colourful **Bushi Books** icon (little girl with glasses happily reading a glowing open storybook surrounded by purple & gold sparkles on a dark-purple background) provided as `build/icon.png` (1024x1024) + `public/icon.png` / `icon.icns` / `icon.ico` ready for `electron-builder`.

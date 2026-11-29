# Bushi Books

**Bushi Books** is a local-first Electron desktop app where kids (ages 1–12) can create, read, and export original illustrated **Chapter Books** and **Graphic Novels** powered by Alibaba Cloud AI — featuring a cozy dark-purple theme, full English (LTR) & Arabic (RTL) support, a realistic page-flip book viewer, distraction-free full-screen Reading Mode, offline PDF export, and Dad's PIN-protected Settings.

## Features

- **Kid-Friendly & Local-First (No Sign-In):** Create local profiles with just a Name, Age (1–12), and cute avatar. The child's name automatically appears as the Book Author.
- **Chapter Books & Graphic Novels:** Choose a format, genre, language (English or Arabic), age (1–12), and length (up to 25 pages). Titles are optional, and Bushi can invent one for the child.
- **Speak Your Story:** Children can dictate an idea in English or Arabic, review and edit the transcript, or type instead. Voice clips are sent to Alibaba Cloud Token Plan for transcription and are not saved by Bushi.
- **Smart Automatic Model Routing:** Kids never see model dropdowns or API settings — the app automatically picks the best configured Alibaba models for outlining, writing, colourful cover art, and page illustrations.
- **Muslim Kids Cultural Respect:** Ships with four built-in `SKILL.md` skills (*Muslim Kids Values & Adab*, *Age-Adaptive Writer*, *Chapter Book & Graphic Novel Pacer*, *Arabic & Tashkeel*) in `skills/`, each injected into every generation prompt.
- **Realistic Book Reader & Full-Screen Reading Mode:** Two-page open spread with realistic page-flip animation (LTR for English, RTL for Arabic), plus a distraction-free Full-Screen Reading Mode with `A-`/`A+` font sizing and Dark Purple Cozy / Warm Cream Paper themes.
- **Offline PDF Export:** Save any book as a print-ready PDF with cover, title page, illustrations, and page numbers.
- **Slim Dad Settings (PIN `1308`):** Configure the local Alibaba Token Plan API key & endpoint (+ Test Connection), set daily/page caps (max 25), change PIN, and check for updates. Skills, steering commands, MCP configs, and smart model routing live in code and ship automatically via GitHub Releases.
- **Auto-Updates via GitHub Releases:** Checks `abudayah/bushi-books` releases on launch and notifies when a new version is available.

## Development

```bash
npm install
npm run dev
```

## Build & Verify

```bash
npm run typecheck
npm test
npm run build
```

## Packaging

```bash
npm run package:mac   # .dmg + .zip (arm64 & x64)
npm run package:win   # NSIS .exe (x64)
npm run icons         # regenerate icon.icns / icon.ico from build/icon.png (macOS)
```

## Where things live

| What | Where |
| --- | --- |
| Dad's config, PIN hash, limits | `userData/config.json` |
| Child profiles | `userData/profiles.json` |
| Books and illustrations | `userData/library/<bookId>/book.json` + `assets/` |
| Skills, steering commands, MCP servers, model catalog & routing | in code (`skills/`, `src/shared/catalog.ts`) |

Nothing is uploaded anywhere except the Alibaba API calls needed to transcribe an optional voice idea and to write and illustrate a book. Voice recordings are processed for transcription and are not stored by Bushi.

## Releasing Updates (Auto-Update)

1. Bump `"version"` in `package.json` (e.g., `1.0.1`).
2. Commit and push a matching git tag:
   ```bash
   git tag v1.0.1
   git push origin main --tags
   ```
3. GitHub Actions (`.github/workflows/release.yml`) automatically builds the macOS (`.dmg`/`.zip`) and Windows (`.exe`) installers and publishes a GitHub Release. Bushi Books will detect the update automatically on next launch.

### Windows Code Signing (SignPath Foundation)

`.github/workflows/release.yml` is pre-wired for **SignPath** (`signpath/github-action-submit-signing-request@v3`). Until SignPath secrets are added, Windows builds publish unsigned. Once approved by SignPath Foundation:

1. Create a SignPath project with slug `bushi-books` and signing policy `release-signing` linked to `abudayah/bushi-books`.
2. Add `SIGNPATH_API_TOKEN` and `SIGNPATH_ORGANIZATION_ID` to **GitHub → Settings → Secrets and variables → Actions**.
3. Push a new `v*` tag — CI will automatically sign the `.exe`, update `latest.yml` SHA-512, and publish the verified installer.

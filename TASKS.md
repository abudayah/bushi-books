# Bushi Books — Phase 1 Alpha Implementation Tasks

This document breaks down the active **Phase 1 (Closed-Loop Alpha)** engineering work into self-contained, independently verifiable tasks so any developer or AI coding agent can pick up a task, implement it cleanly, and verify it with automated tests.

---

## Progress Summary

**Overall Phase 1 Engineering:** Foundation Complete (`v1.0.21`) · **Alpha Tasks:** `0 / 12` Done

### Done (Baseline Foundation — `v1.0.21`)
- **Desktop App (Electron + React):** Local-first bookshelf, story wizard, reader & full-screen reader, PDF export, local child profiles, EN/AR translations & RTL support, and cross-platform packaging (macOS, Windows, ChromeOS).
- **Unified Access & Controls:** `Read-only` vs. `Activated` capability contract, activation groups, server-side capability enforcement, and Admin-controlled Developer Mode.
- **Cloud Foundation (Gen 2):** Amplify Gen 2 backend (`cloud/`), AI provider proxy (Alibaba + Gemini), model fallback routing, Admin console, offline event queue, and feedback queue.

### In Progress / Up Next (`A1`–`A12`)

| Track | Scope | Tasks | Status |
| :--- | :--- | :---: | :---: |
| **1. Amplify Gen 3 Migration** | Serverless PostgreSQL, Better Auth Admin, unified SSR/API routes | `A1`–`A3` | `Up Next` (start with `A1`) |
| **2. Telemetry & Feedback** | Crash capture, funnel events, USD cost/book SQL analytics, end-of-book & per-page feedback | `A4`–`A6` | `Planned` |
| **3. AI Routing & Scene Engine** | Bedrock/BFL/Recraft/Inworld adapters, `BookTheme` + 6 scene blueprints, 1-pass planner, fast first-spread | `A7`–`A10` | `Planned` |
| **4. Arabic QA & Bake-Off** | Deterministic *tashkeel* & script validator + CLI model bake-off harness | `A11`–`A12` | `Planned` |

---

## Contributor & AI Agent Guidelines

1. **Read before editing:** Always inspect the referenced files before making changes. Preserve existing TypeScript contracts and backward compatibility with locally saved books unless a task explicitly migrates them.
2. **Keep changes atomic:** Complete one task ID (`A1`–`A12`) per pull request or commit series. Check off `- [x]` on the task header and sub-items when verified.
3. **Server-authoritative boundaries:** Never expose provider API keys to the Electron renderer (`src/renderer/`) or public client bundles (never prefix server secrets with `NEXT_PUBLIC_` or `PUBLIC_`). Never rely solely on UI button hiding for capability enforcement.
4. **Preserve offline reading:** Books already saved on a device must always remain readable offline (`src/main/store/libraryStore.ts`).
5. **Bilingual & RTL parity:** Every new user-facing string must be added to both `src/renderer/i18n/en.ts` and `src/renderer/i18n/ar.ts`, using CSS logical properties (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`) so Arabic (`dir="rtl"`) mirrors cleanly.
6. **Verify before finishing:** Every task must pass:
   - Desktop app typecheck & tests: `npm run typecheck && npm run lint && npm test`
   - Cloud backend build & tests: `npm --prefix cloud run build && npm --prefix cloud test`

### Suggested AI Model Tiers
- **`Tier: Fast`** — Focused UI components, i18n copy, event emitters, deterministic validators, unit tests.
- **`Tier: Standard`** — Full-stack plumbing, SQL queries, IPC wiring, Admin dashboard views, CLI scripts.
- **`Tier: Strong`** — Infrastructure migration (Amplify Gen 3), PostgreSQL store design, multi-provider AI routing, polymorphic scene schema & generation pipeline.

---

## Track 1: AWS Amplify Gen 3 Backend Migration (`cloud/`)

Migrate `cloud/` early—while Alpha has zero external production migration debt—from Amplify Gen 2 (DynamoDB + Cognito + CDK Lambda/API Gateway) to **AWS Amplify Gen 3** (serverless scale-to-zero PostgreSQL, Better Auth, unified full-stack SSR/API hosting, and native AI agent CLI tooling), while keeping the Electron HTTP contract (`src/main/cloud/cloudClient.ts`) 100% compatible.

### [ ] A1 — Amplify Gen 3 Pre-Flight, Scaffold & Agent Skill Setup (`Tier: Strong`)
**Context:** AWS Amplify Gen 3 (`aws amplifygen3`) bundles full-stack SSR hosting, serverless PostgreSQL, Better Auth, and preview environments, and supports native AI agent workflows.
- **Files:** `cloud/`, `amplify.yml`, `cloud/amplify.yml`, `.gitignore`
- **Work:**
  - [ ] Verify Amplify Gen 3 regional availability (prefer closest European region to MENA, e.g., `eu-central-1` if enabled or `eu-west-1` Ireland) and verify server-route execution timeout limits for synchronous LLM/image/TTS proxy requests.
  - [ ] Install/configure the Amplify Gen 3 CLI workflow (`aws amplifygen3`) and register the official AWS Amplify agent skill if applicable, ensuring `.gitignore` excludes any local `.amplify*` or `.env*` secrets.
  - [ ] Scaffold the unified full-stack Gen 3 app in `cloud/` (e.g., Next.js App Router or Astro SSR) alongside the existing pure-TypeScript domain modules in `cloud/amplify/functions/api/core/` (`crypto.ts`, `defaults.ts`, `modelRegistry.ts`, `provider.ts`, `skillsCompiler.ts`, `types.ts`) before deleting Gen 2 files.
- **Acceptance Criteria:**
  - Local Gen 3 dev server boots cleanly (`aws amplifygen3 local run` or `npm --prefix cloud run dev`) with local PostgreSQL connectivity and zero leaked secrets.

### [ ] A2 — PostgreSQL Schema & `PostgresBushiStore` Implementation (`Tier: Strong`)
**Context:** Current backend persistence is abstracted behind the `BushiStore` interface (`cloud/amplify/functions/api/core/store.ts`) backed by single-table DynamoDB. Replacing DynamoDB with Gen 3's serverless PostgreSQL makes cost rollups, funnel analytics, and future atomic quota/ledger operations clean SQL queries.
- **Files:** `cloud/amplify/functions/api/core/store.ts` (move to `cloud/src/server/core/`), SQL migration files in `cloud/`
- **Work:**
  - [ ] Design clean relational PostgreSQL migrations for:
    - `server_configs` (versioned routing, capabilities, built-in skills, verified references, safety policy)
    - `activation_groups`, `activation_codes`, `installations`
    - `daily_quotas` (atomic SQL `INSERT ... ON CONFLICT DO UPDATE` so concurrent device requests cannot race)
    - `usage_logs` (indexed by `utc_date`, `book_id`, `installation_id`, `task`, `model`, plus `estimated_cost_usd` column ready for `A5`)
    - `telemetry_events` (`JSONB` payload indexed by `type` and `received_at`)
    - `feedback_records` and `skill_logs`
  - [ ] Implement `PostgresBushiStore` conforming to `BushiStore` (preserving `InMemoryBushiStore` for fast unit tests).
  - [ ] Add integration/contract tests running the same `BushiStore` test suite against both `InMemoryBushiStore` and PostgreSQL.
- **Acceptance Criteria:**
  - All existing `BushiStore` behaviors (group quotas, code rotation, pause redemptions, idempotent `bookId` counting, config versioning) pass identically.

### [ ] A3 — Unified Server API Routes, Better Auth Admin & Gen 2 Cutover (`Tier: Strong`)
**Context:** Port the HTTP endpoints from `cloud/amplify/functions/api/handler.ts` and the owner Admin console (`cloud/src/App.tsx`) onto the Gen 3 app, replacing Cognito JWT checks with **Better Auth** owner authentication.
- **Files:** `cloud/src/`, `src/main/cloud/cloudClient.ts`, `cloud/tests/*.test.ts`
- **Work:**
  - [ ] Expose identical client routes (`/health`, `/activate`, `/config`, `/generate`, `/skills/compile`, `/events`, `/feedback`) so `src/main/cloud/cloudClient.ts` requires **zero breaking protocol changes** (only base URL config).
  - [ ] Configure **Better Auth** restricted strictly to an allowlist of owner admin email(s) (`ADMIN_EMAIL_ALLOWLIST`), protecting all `/admin/*` API routes and the Admin UI.
  - [ ] Migrate server-only provider secrets (`ALIBABA_API_KEY`, `GEMINI_API_KEY`, etc.) to Gen 3 environment secrets (`process.env.*` in server routes only).
  - [ ] Port and pass all existing backend test suites (`activation-email`, `activation-groups`, `api`, `capability-enforcement`, `provider-routing`, `routing-fallback`), then remove obsolete Gen 2 CDK/Cognito/DynamoDB dependencies (`@aws-amplify/backend`, `aws-cdk-lib`, `@aws-sdk/client-dynamodb`).
- **Acceptance Criteria:**
  - `npm --prefix cloud test` and `npm --prefix cloud run build` pass cleanly; Electron app activates, fetches `/config`, generates a story via `/generate`, and submits `/events` and `/feedback` end-to-end against the Gen 3 backend.

---

## Track 2: Closed-Loop Telemetry, Cost Attribution & Voluntary Feedback

Instrument the app and Admin console so closed-loop Alpha testing automatically captures crashes, user flows, latency, and exact USD AI cost per book, alongside frictionless voluntary feedback.

### [ ] A4 — Client Flow Instrumentation & Automatic Crash Diagnostics (`Tier: Standard`)
**Context:** `EventQueue` (`src/main/cloud/eventQueue.ts`) and `cloud:enqueueEvent` already exist, but almost no screens emit events yet, and unhandled renderer/main-process crashes are not captured.
- **Files:** `src/main/index.ts`, `src/main/ipc.ts`, `src/main/cloud/eventQueue.ts`, `src/renderer/App.tsx`, `src/renderer/screens/ReaderScreen.tsx`, `src/renderer/screens/FullScreenReader.tsx`, `src/renderer/lib/useReadAloud.ts`, `src/renderer/components/VoiceInput.tsx`
- **Work:**
  - [ ] Add a React `ErrorBoundary` in `src/renderer/App.tsx` (with a friendly bilingual recovery UI) and main-process `uncaughtException` / `unhandledRejection` hooks in `src/main/index.ts` that record redacted stack summaries to `diagnosticsStore` and enqueue `app.crash` events.
  - [ ] Emit structured lifecycle & funnel events via `cloud:enqueueEvent`:
    - `app.session_start` (OS, version, UI language, theme, online state, local book count)
    - `wizard.started`, `wizard.completed`, `wizard.abandoned` (step index, selected age band, language, layout choice)
    - `generation.started`, `generation.completed`, `generation.failed`, `generation.cancelled` (`bookId`, durationMs, pageCount, language, error code)
    - `reader.opened`, `reader.spread_viewed`, `reader.completed` (`bookId`, max spread reached vs. total spreads, dwell timeMs, fullscreen used)
    - `tts.started`, `tts.completed`, `tts.error`, `stt.used`, `pdf.exported`
  - [ ] Ensure `EventQueue` flushes reliably on app startup, online recovery, and graceful quit (bounded timeout so quit never hangs).
- **Acceptance Criteria:**
  - Unit tests verify crash capture, secret redaction, and funnel event emission without blocking UI rendering or offline usage.

### [ ] A5 — Per-Call & Per-Book USD Cost Attribution + Admin Analytics View (`Tier: Standard`)
**Context:** `UsageLogRecord` records token counts and latency, but does not calculate dollar cost across text tokens, generated images, and TTS audio duration/characters, nor aggregate total cost per book.
- **Files:** `cloud/src/server/core/modelRegistry.ts`, `cloud/src/server/core/types.ts`, `cloud/src/server/core/provider.ts`, `cloud/src/App.tsx`
- **Work:**
  - [ ] Extend `MODEL_REGISTRY` (and Admin model config) with verified unit pricing metadata per model:
    - Text: input / cached-input / output / thinking USD per 1M tokens
    - Image: USD per generated image (by resolution/tier) + per reference image input
    - TTS / STT: USD per 1M audio tokens, per second of audio, or per 1M characters (matching how each provider actually bills—note Arabic diacritics increase character count on character-billed TTS)
  - [ ] Record `imageCount`, `audioSeconds` / `charCount`, and computed `estimatedCostUsd` on every `UsageLogRecord`.
  - [ ] Add SQL rollups in `/admin/summary` and a new **Analytics & Unit Costs** tab in the Admin UI (`cloud/src/App.tsx`) displaying:
    - **Average AI Cost per Completed Book** (broken down by Text vs. Image vs. TTS, and by language `en` vs. `ar` and age band)
    - **Latency P50 / P95** per task slot and provider error/failover rates
    - **Alpha Funnel Summary:** active installations, books started → completed, reader completion rate, and crash count.
- **Acceptance Criteria:**
  - Unit tests verify exact cost math for text, image, character-billed TTS, and duration/token-billed TTS, plus per-`bookId` SQL aggregation.

### [ ] A6 — End-of-Book Quick Rating & Per-Page Report / Redraw Flow (`Tier: Fast`)
**Context:** `FeedbackButton.tsx` supports generic global feedback, but testers reading with children need frictionless, contextual 1-tap feedback right where issues happen.
- **Files:** `src/renderer/screens/ReaderScreen.tsx`, `src/renderer/screens/FullScreenReader.tsx`, `src/renderer/components/FeedbackButton.tsx`, `src/main/store/feedbackQueue.ts`, `cloud/src/App.tsx`, `src/renderer/i18n/en.ts`, `src/renderer/i18n/ar.ts`
- **Work:**
  - [ ] **End-of-Book Micro-Prompt:** When a reader reaches the final spread of a generated book for the first time, show a non-intrusive card (*"Did your child enjoy this story?"*) with 3 quick emoji reactions (`loved`, `okay`, `disliked`) and optional 1-tap tags (`great_story`, `weird_image`, `arabic_tashkeel`, `voice_issue`, `too_long`, `too_short`) + optional note.
  - [ ] **Per-Page Report / Redraw Action:** Add a compact action in the reader toolbar/popover allowing the user to:
    1. **Flag this page** (`pageIndex`, issue tag, optional auto-attached page metadata) directly to `/feedback`, and
    2. **Redraw illustration** (when `capabilities.canRegenerateImages` is enabled) for that single page without regenerating the whole book.
  - [ ] Surface structured ratings, tags, `bookId`, and `pageIndex` filters in the Admin Feedback tab (`cloud/src/App.tsx`).
- **Acceptance Criteria:**
  - Works in both LTR (`en`) and RTL (`ar`), queues offline via `feedbackQueue.ts` if disconnected, and passes component/IPC tests.

---

## Track 3: Multi-Provider AI Routing, Polymorphic Scene Engine & Cost Optimization

Upgrade model routing and book generation so books feel editorial and varied rather than repetitive `Image + Text` slideshows—cutting image API spend by 40–75% while staying swappable across top AI providers.

### [ ] A7 — Expand Server Provider Adapters (Bedrock, BFL FLUX, Recraft, Inworld TTS) (`Tier: Strong`)
**Context:** Today `AiProvider` only supports `'alibaba' | 'gemini'`. Expanding server-side adapters lets the Admin switch or fail over between the best text, image, spot-illustration, and Arabic/English TTS models live without client updates.
- **Files:** `cloud/src/server/core/types.ts`, `cloud/src/server/core/modelRegistry.ts`, `cloud/src/server/core/provider.ts`, `cloud/src/App.tsx`
- **Work:**
  - [ ] Extend `AiProvider` and `provider.ts` with clean server-side adapters (activated only when their API key / IAM permission is configured):
    - **`bedrock` (AWS Bedrock):** Converse API support for strong prose/outline models (e.g., Claude Sonnet / Haiku via cross-Region inference profile).
    - **`bfl` (Black Forest Labs):** Synchronous `FLUX` image generation (`https://api.eu.bfl.ai/v1`) with character-reference image input support; immediately download/return image bytes or persist to S3 before BFL's 10-minute URL expiry.
    - **`recraft` (Recraft):** Fast synchronous spot illustrations / chapter sketches (`recraftv4` / flash tiers).
    - **`inworld` (Inworld TTS):** Multilingual EN/AR TTS adapter with optional word-level timestamps.
  - [ ] Add a `pageSpotImage` route slot (falling back to `pageImage` if unset) so small spot vignettes can route to economy/sketch models independently of full-bleed character scenes.
  - [ ] Ensure **all image prompts are always generated and sent in English** regardless of whether the book's reading language is `ar` or `en`.
- **Acceptance Criteria:**
  - Unit tests mock each provider's request/response/error normalization, failover behavior, andAdmin routing UI compatibility.

### [ ] A8 — BookTheme Engine & Polymorphic `SceneVisual` Data Model (`Tier: Strong`)
**Context:** Not every story beat needs a newly generated full-bleed image. Real children's books create rhythm by alternating rich illustrations with reused camera crops, playful typographic pages, spot sketches, and calm ambient spreads.
- **Files:** `src/shared/types.ts`, `src/shared/themes.ts`, `src/renderer/components/BookSheet.tsx`, `src/renderer/styles.css`, `src/main/pdf/template.ts`
- **Work:**
  - [ ] Introduce `AgeTier` (`'1-4' | '5-8' | '9+'`) and `BookTheme` with 5 cohesive starter presets (`sunlit-meadow`, `midnight-lantern`, `pop-art`, `paper-and-ink`, `oceanic`), each defining CSS custom properties (`--book-bg-canvas`, `--book-bg-dramatic`, `--book-bg-quiet`, `--book-ink`, `--book-accent`), font pairing tokens, subtle CSS texture, and 2–3 lightweight inline SVG ambient motifs.
  - [ ] Extend `BookPage` (maintaining 100% backward compatibility with existing saved `Book` JSON files and `starter-books/`) with an optional polymorphic `visual` union:
    - `generated-full`: full illustration (`16:9` / `4:3` / `3:4` / `1:1`)
    - `generated-spot`: isolated spot vignette / sketch routed to `pageSpotImage`
    - `reuse-scene`: zero-cost framing cut referencing an earlier page's image with deterministic CSS `object-position` / gentle scale (`left`, `center`, `right`, `zoom-in`)
    - `typographic`: zero-cost expressive display spread (`sound-effect`, `whisper`, `pull-quote`, `chapter-break`)
    - `ambient`: zero-cost themed color wash + SVG motif (`quiet`, `dramatic`, `warm`)
  - [ ] Implement the **6 deterministic CSS Grid blueprints** in `BookSheet.tsx` (and matching print fallbacks in `src/main/pdf/template.ts`), verified in both LTR (`en`) and RTL (`ar`).
- **Acceptance Criteria:**
  - Existing starter books and legacy saved books render unchanged; new unit/snapshot tests cover all 5 `BookTheme` presets and all 6 scene blueprints in both `en` and `ar`.

### [ ] A9 — Single-Pass Structured Story Planner & Age-Adaptive Image Budgets (`Tier: Strong`)
**Context:** Sending sequential per-page LLM requests multiplies input tokens and creates prose drift. Collapsing planning + prose + visual intent into a streamlined structured JSON call improves narrative cohesion and enforces strict image budgets by age.
- **Files:** `src/main/ai/prompts.ts`, `src/main/ai/generator.ts`, `src/shared/creative.ts`, `skills/age-adaptive-writer/SKILL.md`, `skills/format-pacer/SKILL.md`
- **Work:**
  - [ ] Update the story generation prompt & JSON schema in `prompts.ts` / `generator.ts` to produce the `StyleBible` (with English character reference anchors), `BookTheme` selection, and the full page/scene array in **1 structured JSON pass** (falling back to a lightweight repair call only if schema validation fails).
  - [ ] Enforce deterministic **Age-Adaptive Visual Budgets** in prompt instructions + post-parse validator:
    - **Ages 1–4:** ~75–85% `generated-full`, 15–25% `typographic` sound-effect / `ambient` spreads; 5–15 words/page.
    - **Ages 5–8:** ~50–60% `generated-full`, 15–25% `reuse-scene` dialogue/camera cuts, 20–25% `typographic` / `ambient`; 15–35 words/page.
    - **Ages 9+:** ~15–30% `generated-spot` / chapter-opener art, 70–85% rich editorial `typographic` / pull-quote / `ambient` spreads; 40–90 words/page.
  - [ ] Ensure `reuse-scene` always references a valid preceding `generated-full` page index (deterministically downgrading invalid references to `ambient` rather than crashing).
- **Acceptance Criteria:**
  - Unit tests verify single-pass generation, fallback repair, valid `reuse-scene` linking, and image-call reductions across all three age tiers.

### [ ] A10 — Progressive First-Spread Delivery ("Start Reading Fast") (`Tier: Standard`)
**Context:** Waiting for all 12–15 illustrations to finish before opening a book feels slow for young children.
- **Files:** `src/main/ai/generator.ts`, `src/shared/ipc.ts`, `src/renderer/screens/WizardScreen.tsx`, `src/renderer/screens/ReaderScreen.tsx`
- **Work:**
  - [ ] Prioritize generating **Cover + Pages 1–2** illustrations first in `generator.ts`, persisting progressive book updates to `libraryStore` as each subsequent illustration completes.
  - [ ] Allow the user to open the reader as soon as the story text, cover, and opening spread are ready, showing a calm themed shimmer/skeleton state on any late page still rendering in the background and live-updating `ReaderScreen` via IPC progress events.
- **Acceptance Criteria:**
  - Cancelling or going offline mid-background-render leaves already-completed pages intact and cleanly marks remaining unrendered slots as retryable.

---

## Track 4: Arabic *Tashkeel* QA, Guardrails & Model Bake-Off Harness

Ensure high-trust Arabic and English quality and build a repeatable CLI benchmark to pick the winning production model stack from real data.

### [ ] A11 — Deterministic Arabic *Tashkeel*, Script & Verbatim Reference Validator (`Tier: Fast`)
**Context:** Young Arabic readers and TTS pronunciation depend on accurate vowel diacritics (*tashkeel*), clean Arabic script (zero stray Latin/JSON leakage), and exact verbatim rendering of any enabled `VerifiedReferenceEntry` (*du'a* / *hadith*).
- **Files:** `src/shared/arabicValidator.ts` (new), `src/main/ai/generator.ts`, `src/main/ai/safety.ts`, `skills/arabic-tashkeel/SKILL.md`
- **Work:**
  - [ ] Create `src/shared/arabicValidator.ts` with pure, fast checks for `language === 'ar'` books:
    - Minimum diacritic-to-Arabic-letter ratio threshold according to `tashkeelLevel` (`full` vs. `light`).
    - Detection of unintended Latin words, raw markdown fences, or JSON key leakage inside narrative text.
    - Exact substring/normalized-harakat verification whenever a `VerifiedReferenceEntry` was injected into the story.
  - [ ] Wire validator into `generator.ts`: if a page fails Arabic script/*tashkeel* checks or `checkSafetyBlocklist`, invoke at most **1 targeted LLM repair pass** (and log a `quality.arabic_repair` telemetry metric so Admin can compare which models need fewer repairs).
- **Acceptance Criteria:**
  - Comprehensive unit tests in `tests/arabic-validator.test.ts` covering vocalized MSA, unvocalized text detection, Latin leakage, and verbatim reference checks.

### [ ] A12 — Reproducible CLI Model Bake-Off Harness (`scripts/bakeoff.mjs`) (`Tier: Standard`)
**Context:** Before locking default model routes for Alpha testers, we need a repeatable side-by-side benchmark across candidate text, image, spot-art, and EN/AR TTS models.
- **Files:** `scripts/bakeoff.mjs` (new), `package.json` (`npm run bakeoff`)
- **Work:**
  - [ ] Build a standalone CLI script (`node scripts/bakeoff.mjs`) that runs a standardized 4-part benchmark suite against the configured cloud `/generate` (or provider adapters) and writes an HTML + JSON comparison report to an ignored local output folder (`out/bakeoff-<timestamp>/`):
    1. **Character Consistency Test:** 3 consecutive scenes featuring the same child protagonist across candidate image models.
    2. **Spot / Chapter Sketch Test:** 5 minimalist ages-9+ spot illustrations across economy image models.
    3. **Bilingual TTS Test (EN + Vocalized AR):** Identical English and fully vocalized Arabic (*with tashkeel*) story passages, recording audio files, latency, billed characters vs. audio duration, and estimated USD cost.
    4. **Single-Pass Arabic & English Story JSON Test:** Schema validity rate, *tashkeel* density score (via `arabicValidator.ts`), latency, and USD cost across candidate LLMs.
- **Acceptance Criteria:**
  - Supports `--dry-run` (validates config and prints planned calls/estimated spend before calling paid APIs) and `--only=text|image|spot|tts`.

# Bushi Books v2 — Model-Routed Task Breakdown

Each task below is **small, self-contained, and independently verifiable** so you can route it to the cheapest capable model without wasting tokens on broad codebase exploration.

**Model Tiers:**
- **Tier 1 (Cheap / Fast — e.g. Flash / Flash-Lite / Qwen-Flash / Haiku):** Boilerplate, CRUD UI, JSON data packs, unit tests, docs, CSS/layout.
- **Tier 2 (Standard — e.g. Medium / Sonnet / Qwen-Max):** API routing, Electron IPC + main-process wiring, prompt injection & caching.
- **Tier 3 (Strong — use sparingly):** Security/auth review, live AWS deploy debugging, final release verification.

---

## Already Completed (Foundation)
- [x] [TEACHER_PILOT_MVP_PLAN.md](TEACHER_PILOT_MVP_PLAN.md) updated to v2 (`eu-central-1`, Family + Teacher modes, Amplify Gen 2, AI custom skills, Verified Kitab & Sunnah pack).
- [x] Isolated `cloud/` in `.gitignore` and `eslint.config.mjs`.
- [x] Scaffolded Amplify Gen 2 in `cloud/` (`package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `amplify.yml`, `amplify/auth/resource.ts`, `amplify/functions/api/resource.ts`, `amplify/backend.ts`).
- [x] Implemented backend core modules in `cloud/amplify/functions/api/core/`:
  - `types.ts` — shared schemas
  - `crypto.ts` — SHA-256 hashing, activation codes, bearer tokens, secret redaction
  - `defaults.ts` — default routing, built-in skills, starter Verified Kitab & Sunnah pack + matcher
  - `store.ts` — DynamoDB single-table store + `InMemoryBushiStore`
  - `provider.ts` — Alibaba chat/image/TTS proxy with allowlist & token extraction
  - `skillsCompiler.ts` — plain-text → structured JSON custom skill compiler

## Execution Progress
- [x] **T1** — Implement Lambda HTTP Router (`handler.ts`) *(Qoder — `cd cloud && npx tsc --noEmit` PASS)*
- [x] **T2** — Backend Unit Tests (`cloud/tests/api.test.ts`) *(Gemini Hydrogen — `cd cloud && npm test` 8/8 PASS)*
- [x] **T3** — 4-Tab Owner Admin UI (`cloud/src/`) *(Gemini Hydrogen — `cd cloud && npx tsc --noEmit && npm test && npm run build` PASS, incl. `agentskills.io` compiler & Tab 4 large/modal editor)*
- [x] **T4** — Deploy Sandbox & Smoke-Test in AWS `eu-central-1` *(Gemini 4 Neon High — live stack `CREATE_COMPLETE`, Cognito user created, `/health` 200, `/admin/summary` 401, `/activate` 404)*
- [x] **T5** — Electron Cloud Client, Activation & Cached Config *(Qoder — `npm test` 310/310 & `npm run typecheck` PASS)*
- [x] **T6** — Route Electron AI Calls Through Cloud Proxy *(Qoder — `npm run typecheck && npm test` 330/330 PASS)*
- [x] **T7** — Activation Screen & Unified Family / Teacher Mode UI *(Gemini Hydrogen — `npm run build && npm run lint && npm run typecheck` PASS)*
- [x] **T8** — Plain-Text Custom Skills UI + Kitab & Sunnah Story Toggles *(Qoder — `npm run typecheck && npm run lint && npm test && npm run build` 357/357 PASS, Chromium EN+AR/RTL verified)*
- [x] **T9** — Expand Verified Kitab & Sunnah Pack *(Gemini Hydrogen — 33 Duas + 32 Hadiths, `cd cloud && npx tsc --noEmit && npm test` 8/8 PASS — Owner reviewed & approved)*
- [x] **T10** — Arabic Teacher Guide PDF (`docs/teacher-guide-ar.pdf`) *(Gemini Hydrogen — 4-page A4 PDF verified, incl. Arabic skill-writing guide)*
- [ ] **T11** — Final Security, Offline & Pilot Acceptance Check *(Security audit, zero-secret scan & macOS `arm64` DMG/ZIP packaging PASS; remaining: owner Admin UI sign-in to issue 2 teacher codes)*

---

## Milestone 1: Cloud Backend + 4-Tab Owner Admin UI (`cloud/`)

### T1 — Implement Lambda HTTP Router (`handler.ts`)
- **Model Tier:** Tier 2 (Standard)
- **Files to create:** `cloud/amplify/functions/api/handler.ts`
- **Read only:** `cloud/amplify/functions/api/core/{types,crypto,defaults,store,provider,skillsCompiler}.ts`
- **Scope:**
  - Export `createHandler(deps)` (injectable `store` + `provider` for tests) and default Lambda `handler`.
  - Client routes (bearer token auth via `findInstallationByTokenHash`, rejecting revoked):
    - `GET /health`
    - `POST /activate` (redeem one-time code, create installation, return token + mode + initial quota)
    - `GET /config` (return `ServerConfig` + current quota, supporting `If-None-Match` ETag → `304`)
    - `POST /generate` (reserve UTC daily book slot by `bookId` idempotently, call `provider.execute`, log `UsageLogRecord`)
    - `POST /skills/compile` (reserve secondary op, compile plain-text skill, log `TeacherSkillLogRecord`)
    - `POST /events` (redact payload, deduplicate by `eventId`, update `lastActiveAt`/`appVersion`/`os`, also mirror skill events to `TeacherSkillLogRecord`)
  - Owner Admin routes (`/admin/*`, protected by Cognito JWT authorizer in API Gateway):
    - `GET /admin/summary` (installations, codes, usage aggregates, token totals, recent errors, skill logs)
    - `POST /admin/codes` (generate one-time code, return plaintext **once**)
    - `PUT /admin/installations/:id` (update mode, daily limits, revoke/unrevoke)
    - `GET /admin/config` & `PUT /admin/config` (bump `version`, update routing, built-in skills, verified references)
    - `GET /admin/export` (JSON export of usage, telemetry, and teacher skill logs)
- **Exit check:** `cd cloud && npx tsc --noEmit` passes.

### T2 — Backend Unit Tests (`cloud/tests/api.test.ts`)
- **Model Tier:** Tier 1 (Cheap / Fast)
- **Files to create:** `cloud/tests/api.test.ts`
- **Read only:** `cloud/amplify/functions/api/handler.ts`, `core/store.ts`, `core/defaults.ts`
- **Scope:** Using `InMemoryBushiStore` + mock `ProviderClient`, test:
  1. Activation succeeds once; second reuse of same code fails (`409`).
  2. Revoked installation is blocked (`403`).
  3. Daily 10-book UTC quota blocks 11th distinct `bookId` (`429`), while retrying/resuming an existing `bookId` succeeds.
  4. `GET /config` returns `304` on matching ETag and updates after `PUT /admin/config`.
  5. `POST /skills/compile` compiles plain text and writes a `TeacherSkillLogRecord`.
  6. `POST /events` deduplicates repeated `eventId` and redacts secrets (`sk-...`, `bb_inst_...`).
  7. `matchVerifiedReferences` matches `سيارة` / `food` / `bedtime` accurately.
- **Exit check:** `cd cloud && npm install && npm test` passes 100%.

### T3 — 4-Tab Owner Admin UI (`cloud/src/`)
- **Model Tier:** Tier 1 (Cheap / Fast)
- **Files to create:** `cloud/src/styles.css`, `cloud/src/api.ts`, `cloud/src/main.tsx`, `cloud/src/App.tsx`
- **Read only:** `cloud/amplify/functions/api/core/types.ts`
- **Scope:**
  - Wrap app in `@aws-amplify/ui-react` `<Authenticator hideSignUp>` (owner-only login).
  - Clean 4-tab layout (Tailwind CSS):
    1. **Installations & Limits:** Generate activation code modal (copy once), table of installations with mode toggle (`teacher`/`family`), inline daily limit edit, revoke button.
    2. **Usage, Tokens & Skill Logs:** Summary cards (books today, total tokens, failures), recent usage table, and **Teacher Custom Skills Log** table + Export JSON button.
    3. **Models & Routing:** Form editing `alibabaBaseUrl`, task model dropdowns (`outline`, `story`, `cover`, `pageImage`, `tts`, `skillCompile`), and Save button.
    4. **Built-in Skills & Kitab/Sunnah Pack:** Enable/disable & edit built-in skills, plus add/edit/toggle verified Duas & Hadiths (exact Arabic, English, source, tags).
- **Exit check:** `cd cloud && npm run build` passes cleanly.

### T4 — Deploy Sandbox & Smoke-Test in AWS `eu-central-1`
- **Model Tier:** Tier 3 (Strong) — or run commands yourself
- **Scope:**
  - Set Amplify secret `ALIBABA_API_KEY` in `eu-central-1`.
  - Run `AWS_REGION=eu-central-1 npx ampx sandbox` (or connect Amplify Hosting to git for `*.amplifyapp.com`).
  - Create owner Cognito user via AWS CLI `admin-create-user`.
  - Verify login on Admin UI, issue 1 test code, and curl `/health` + `/activate`.
- **Exit check:** Live HTTPS endpoint + working owner login in `eu-central-1`.

---

## Milestone 2: Electron Managed Client + Unified Modes (`src/`)

### T5 — Electron Cloud Client, Activation & Cached Config
- **Model Tier:** Tier 2 (Standard)
- **Files to create:** `src/main/cloud/cloudClient.ts`, `src/main/cloud/configCache.ts`, `src/main/cloud/eventQueue.ts`
- **Read only:** `src/main/security/secrets.ts`, `src/main/store/configStore.ts`, `src/shared/types.ts`
- **Scope:**
  - Store installation token in `safeStorage` (`encryptSecret`/`decryptSecret`), never exposed to renderer.
  - Fetch `GET /config` with ETag and cache in `userData/cloud-config.json` (offline fallback).
  - Bounded local offline telemetry queue (`userData/event-queue.json`) with `eventId`, exponential backoff, and secret/PII redaction.
- **Exit check:** Unit tests for cache fallback, queue retry/dedup, and redaction pass (`npm test`).

### T6 — Route Electron AI Calls Through Cloud Proxy
- **Model Tier:** Tier 2 (Standard)
- **Files to modify:** `src/main/ai/textClient.ts`, `src/main/ai/imageClient.ts`, `src/main/ai/ttsClient.ts`, `src/main/ipc.ts`
- **Read only:** `src/main/cloud/cloudClient.ts`, `src/main/ai/generator.ts`
- **Scope:**
  - When installation is cloud-activated, route outline, story, cover, page image, and TTS calls through `POST /generate` (passing `bookId` for resume idempotency).
  - Keep existing local Dad mode intact when running unactivated in local/dev mode.
  - Surface friendly quota messages (*"You have used 7 of 10 books today"*) to the renderer.
- **Exit check:** `npm run typecheck && npm test` pass.

### T7 — Activation Screen & Unified Family / Teacher Mode UI
- **Model Tier:** Tier 1 (Cheap / Fast)
- **Files to create/modify:** `src/renderer/screens/ActivationScreen.tsx`, `src/renderer/screens/TeacherHomeScreen.tsx`, `src/renderer/App.tsx`, `src/renderer/screens/DadSettings.tsx`, `src/renderer/i18n/{en,ar}.ts`
- **Read only:** `src/renderer/state/AppContext.tsx`, `src/renderer/screens/LibraryScreen.tsx`
- **Scope:**
  - First-launch activation code screen (Arabic + English) for managed installs.
  - Hide Dad API-key / Under-the-Hood tabs on managed installs.
  - Add clean mode switcher (**Teacher Mode** / **Family Mode** / **Kids Mode**) and **Classroom** badge filter in Library.
- **Exit check:** `npm run build && npm run lint` pass.

### T8 — Plain-Text Custom Skills UI + Kitab & Sunnah Story Toggles
- **Model Tier:** Tier 2 (Standard)
- **Files to create/modify:** `src/renderer/components/CustomSkillsModal.tsx`, `src/renderer/screens/WizardScreen.tsx`, `src/main/skills.ts`, `src/main/ai/prompts.ts`
- **Read only:** `src/main/skills.ts`, `src/main/ai/prompts.ts`
- **Scope:**
  - "Add Skill" plain-text box → calls `POST /skills/compile` → displays editable chips (`title`, `appliesTo`, `ageBands`, `languages`).
  - Preserve prefix caching: inject built-in skills first, custom skills last (cap ≤3 active custom skills).
  - Add toggles in Wizard: *Include authentic daily Adhkar/Duas* and *Include a Sahih Hadith/lesson* → match against cached `verifiedReferences` and inject verbatim-quote prompt block with source citation.
  - Emit skill create/edit/delete/select events to the telemetry queue.
- **Exit check:** Unit tests verify prompt ordering (cache-safe) and verbatim Dua/Hadith injection (`npm test`).

---

## Milestone 3 & 4: Polish, Docs & Pilot Launch

### T9 — Expand Verified Kitab & Sunnah Pack (30+ Duas & 30+ Sahih Hadiths)
- **Model Tier:** Tier 1 (Cheap / Fast) — **human review required for religious accuracy**
- **Files to modify:** `cloud/amplify/functions/api/core/defaults.ts` (or seed JSON)
- **Scope:** Expand the starter pack to ~30 daily kids' Adhkar (*حصن المسلم*) and ~30 short Sahih Hadiths (*الصحيحين* / *الأربعين النووية*) with accurate *tashkeel*, English meaning, source, and tags.

### T10 — Arabic Teacher Guide PDF (`docs/teacher-guide-ar.pdf`)
- **Model Tier:** Tier 1 (Cheap / Fast)
- **Files to create:** `docs/teacher-guide-ar.html`, `docs/teacher-guide-ar.pdf`
- **Scope:** 3–5 page visual Arabic-only guide covering activation, Teacher/Kids mode, story toggles & custom skills, full-screen presentation & TTS, daily 10-book limit, and owner contact.

### T11 — Final Security, Offline & Pilot Acceptance Check
- **Model Tier:** Tier 3 (Strong)
- **Scope:** Verify zero secrets in packaged `.dmg`/`.exe`, test offline reading & crash recovery, issue 2 teacher activation codes from `*.amplifyapp.com`, and run through the acceptance checklist in [TEACHER_PILOT_MVP_PLAN.md](TEACHER_PILOT_MVP_PLAN.md).

# Bushi Books — Phase 1 Alpha Implementation Tasks

This document breaks down the active **Phase 1 (Closed-Loop Alpha)** engineering work into self-contained, contract-specified tasks so any developer or AI coding agent (including fast/lightweight executor models) can implement and verify tasks in a single clean pass without wasting tokens rediscovering codebase internals.

---

## Progress Summary

**Overall Phase 1 Engineering:** Baseline Foundation Complete (`v1.0.21`) · **Alpha Tasks:** `9 / 13` Done

### Done (Baseline Foundation — `v1.0.21`)
- **Desktop App (Electron + React):** Local-first bookshelf, story wizard, reader & full-screen reader, PDF export, local child profiles, EN/AR translations & RTL support, and cross-platform packaging (macOS, Windows, ChromeOS).
- **Unified Access & Controls:** `Read-only` vs. `Activated` capability contract (`src/shared/access.ts`), activation groups, server-side capability enforcement, and Admin-controlled Developer Mode.
- **Cloud Foundation (Gen 2):** Amplify Gen 2 backend (`cloud/`), AI provider proxy (Alibaba + Gemini), model fallback routing, Admin console, offline event queue, and feedback queue.

### In Progress / Up Next (`A1`–`A13`)

| Track | Scope | Tasks | Status |
| :--- | :--- | :---: | :---: |
| **1. Amplify Gen 3 & Cloudscape Admin** | Serverless PostgreSQL, Better Auth, unified SSR/API routes, Cloudscape + RHF + Zod Admin UI | `A1`–`A4` | `Done` (`A1`–`A4` complete) |
| **2. Telemetry & Feedback** | Crash capture, funnel events, USD cost/book SQL analytics, end-of-book & per-page feedback | `A5`–`A7` | `Done` (`A5`–`A7` complete) |
| **3. AI Routing & Scene Engine** | Bedrock/BFL/Recraft/Inworld adapters, `BookTheme` + 6 scene blueprints, 1-pass planner, fast first-spread | `A8`–`A11` | `In Progress` (`A8`–`A9` Done; next: `A10`) |
| **4. Arabic QA & Bake-Off** | Deterministic *tashkeel* & script validator + CLI model bake-off harness | `A12`–`A13` | `Planned` |

---

## Contributor & AI Agent Token-Efficiency Rules

1. **Read large files by slice, not in full:** `src/main/ai/generator.ts` (~1,526 lines) and `cloud/amplify/functions/api/handler.ts` (~1,455 lines) are large. Use `grep -n` to locate target functions and read 120–200 line ranges rather than loading the entire file into context.
2. **Iterate with single-file tests, finalize once with the full suite:**
   - During edits, run **only the targeted test file** listed in each task's **Validation** block (e.g., `npx vitest run tests/arabic-validator.test.ts`).
   - Run the full gate (`npm run typecheck && npm run lint && npm test` and/or `npm --prefix cloud run build && npm --prefix cloud test`) **only once** at the end of the task.
3. **Keep changes atomic:** Complete one task ID (`A1`–`A13`) per PR/commit series. Check off `- [x]` on the task header, sub-items, and Progress Summary count when verified.
4. **Server-authoritative boundaries:** Never expose provider API keys to `src/renderer/` or public web bundles (never prefix secrets with `NEXT_PUBLIC_` or `PUBLIC_`). Enforce capabilities on both renderer UX and main/backend handlers.
5. **Preserve offline reading & legacy books:** Existing books on disk (`src/main/store/libraryStore.ts` and `starter-books/`) must always load and render without migration crashes.
6. **Bilingual & RTL parity (Desktop App):** Add every new Electron UI key to **both** `src/renderer/i18n/en.ts` and `src/renderer/i18n/ar.ts`. Use CSS logical properties (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`). *(Cloud Admin UI is English-only internal ops.)*

### Suggested AI Model Tiers
- **`Tier: Fast`** — Focused UI components, i18n copy, event emitters, deterministic validators, unit tests (`A7`, `A12`).
- **`Tier: Standard`** — Full-stack plumbing, Cloudscape Admin pages/forms, SQL rollups, IPC wiring, CLI scripts (`A4`, `A5`, `A6`, `A11`, `A13`).
- **`Tier: Strong`** — Infrastructure migration (Amplify Gen 3), PostgreSQL store, multi-provider AI routing, polymorphic scene schema & generation refactor (`A1`, `A2`, `A3`, `A8`, `A9`, `A10`).

---

## Reference Contracts & Codebase Gotchas (Read Before Coding)

### 1. Cloud Admin UI Standard: AWS Cloudscape + `react-hook-form-cloudscape` + `zod`
All pages, tables, modals, and forms in the `cloud/` Admin console **must** follow this exact stack:
- **Packages:** `@cloudscape-design/components`, `@cloudscape-design/global-styles`, `@cloudscape-design/collection-hooks`, `react-hook-form`, `react-hook-form-cloudscape`, `@hookform/resolvers`, and `zod`. (Remove Tailwind CSS and `@aws-amplify/ui-react` from `cloud/`.)
- **Use Cloudscape MCP First:** Before writing or modifying any Cloudscape component or layout, query the **Cloudscape MCP** server tools to verify exact component props, event `detail` shapes, layout patterns, and Cloudscape best practices (`AppLayout`, `SideNavigation`, `TopNavigation`, `ContentLayout`, `Header`, `SpaceBetween`, `Container`, `ColumnLayout`, `KeyValuePairs`, `Table` + `useCollection`, `Flashbar`, `Modal`, `SplitPanel`, `StatusIndicator`). Never write custom CSS spacing/layout wrappers around Cloudscape components.
- **Forms & Validation:** Every Admin form must define a `zod` schema + `useForm({ resolver: zodResolver(schema) })` and bind inputs via `react-hook-form-cloudscape` (`CFormField`, `CInput`, `CSelect`, `CMultiselect`, `CTextarea`, `CToggle`, `CAttributeEditor`, etc.) wrapped in Cloudscape `<Form>` so field-level `errorText` renders automatically.
- **Skip Accessibility Polish in Phase 1:** Do **not** spend tokens on WCAG audits, custom `ariaLabels` maps, or exhaustive `i18nStrings` objects beyond minimal TypeScript-required props.

### 2. Electron ↔ Cloud Wire Contract (`src/main/cloud/cloudClient.ts`)
Any backend change in `cloud/` **must** preserve these exact wire conventions so installed desktop clients do not break:
- **Client Auth Header:** `Authorization: Bearer bb_inst_<random>` (server SHA-256 hashes the raw bearer token via `hashToken()` in `crypto.ts` and looks up `store.findInstallationByTokenHash(tokenHash)`).
- **Error Envelope:** `{ error: { code: string, message: string }, quota?: QuotaInfo }`
  - `429` + `error.code === 'quota_exceeded'` (+ `quota` object) → maps to `CloudQuotaError` on client.
  - `403` + `error.code` in `'revoked' | 'group_revoked' | 'expired'` → marks local activation revoked (`CloudRevokedError`).
  - `403` + `error.code === 'capability_disabled'` → capability gate rejection.
- **Client Endpoints:** `GET /health`, `POST /activate`, `GET /config`, `POST /generate`, `POST /skills/compile`, `POST /events` (body: `{ events: CloudEvent[] }`), `POST /feedback`.
- **Owner Admin Endpoints:** `GET /admin/summary`, `GET /admin/feedback`, `GET /admin/config`, `PUT /admin/config`, `POST /admin/codes`, `PUT /admin/codes/:codeId`, `PUT /admin/groups/:id`, `POST /admin/groups/:id/rotate`, `PUT /admin/installations/:id`, `POST /admin/routing/test`, `GET /admin/export`.

### 3. `EventQueue` Blocked Payload Keys Trap (`src/main/cloud/eventQueue.ts` L66–L104)
`CloudEventQueue` normalizes payload property names (lowercase, stripping underscores/hyphens) and **silently drops** any key matching `BLOCKED_PAYLOAD_KEYS`:
- **Blocked (NEVER use in event payloads):** `age`, `text`, `story`, `storytext`, `content`, `messages`, `prompt`, `negativeprompt`, `rawtext`, `audio`, `audiodata`, `transcript`, `childname`, `profilename`, `profile`, `profiles`, `displayname`, `illustration`, `instruction`.
- **Safe alternatives to use instead:** `ageBand` (`'1-4' | '5-8' | '9+'` or `'toddler' | 'early' | 'middle' | 'older'`), `bookLanguage`, `pageCount`, `spreadIndex`, `totalSpreads`, `durationMs`, `layoutChoice`, `visualKind`, `errorCode`.

### 4. Existing Regeneration IPC (`src/shared/ipc.ts` L114)
Single-page illustration regeneration **already has an IPC contract**—reuse it rather than inventing a duplicate channel:
- `'library:regenerate': { req: { bookId: string; pageIndex: number | null; reason?: string }; res: Book }`

### 5. Backward-Compatible `BookPage` Rule (`src/shared/types.ts` L392–L416)
`BookPage.image` (`BookImage`) is non-optional across existing books, `BookSheet.tsx`, and PDF export (`src/main/pdf/template.ts`). Whenever a page uses a zero-image polymorphic visual (`reuse-scene`, `typographic`, `ambient`), always populate:
```ts
image: { file: null, thumbFile: null, prompt: '', source: 'none', model: null }
```

---

## Track 1: AWS Amplify Gen 3 Backend & Cloudscape Admin Migration (`cloud/`)

Migrate `cloud/` from Amplify Gen 2 (DynamoDB + Cognito + CDK + custom Tailwind SPA) to **AWS Amplify Gen 3** (serverless scale-to-zero PostgreSQL, Better Auth, unified full-stack SSR/API hosting) with an **AWS Cloudscape + `react-hook-form-cloudscape` + `zod`** Admin console.

### [x] A1 — Amplify Gen 3 Pre-Flight, Scaffold & Agent Skill Setup (`Tier: Strong`)
- **Files:** `cloud/package.json`, `amplify.yml`, `cloud/amplify.yml`, `.gitignore`, `cloud/src/`
- **Implementation Details:**
  - [x] Verify Amplify Gen 3 CLI (`aws amplifygen3`) regional availability (selected `eu-west-1` Ireland from the 9 launch regions since `eu-central-1` Frankfurt is not yet supported) and document the server-route execution timeout ceiling (Gen 3 server functions: **60s**, Next.js middleware: **10s**, vs. Gen 2 API Gateway's 30s).
  - [x] Relocate the pure-TypeScript backend core (`crypto.ts`, `defaults.ts`, `modelRegistry.ts`, `provider.ts`, `skillsCompiler.ts`, `types.ts`, and `InMemoryBushiStore` from `store.ts`) from `cloud/amplify/functions/api/core/` into `cloud/src/server/core/` and update imports in `cloud/tests/*.test.ts` so existing tests continue running during migration.
  - [x] Scaffold the unified Gen 3 full-stack app in `cloud/` (Next.js 16.4.6 App Router) with local dev configuration (`aws amplifygen3 local init --type fullstack --app bushi-books-cloud`) and update `.gitignore` for any Gen 3 local state/env files.
- **Validation:**
  - Targeted: `npm --prefix cloud test -- tests/provider-routing.test.ts`
  - Gate: `npm --prefix cloud run deploy:check && npm --prefix cloud test`

### [x] A2 — PostgreSQL Schema & `PostgresBushiStore` Implementation (`Tier: Strong`)
- **Files:** `cloud/src/server/core/store.ts`, `cloud/src/server/db/schema.sql` (or Drizzle/pg migrations), `cloud/src/server/db/postgresStore.ts`, `cloud/tests/postgres-store.test.ts` (new)
- **Implementation Details:**
  - [x] Implement relational PostgreSQL tables matching all 22 methods of `BushiStore` (`store.ts` L31–L83):
    - `server_configs (id INT PRIMARY KEY DEFAULT 1, version INT NOT NULL, config_json JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL)`
    - `activation_groups (activation_group_id TEXT PRIMARY KEY, label TEXT, revoked BOOLEAN, redemptions_paused BOOLEAN, daily_book_limit INT, daily_secondary_limit INT, developer_mode_enabled BOOLEAN, capabilities JSONB, legacy BOOLEAN, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ)`
    - `activation_codes (code_hash TEXT PRIMARY KEY, code_preview TEXT, label TEXT, mode TEXT, daily_book_limit INT, activation_group_id TEXT REFERENCES activation_groups, redemptions_paused BOOLEAN, redemption_count INT, last_redeemed_at TIMESTAMPTZ, rotated_at TIMESTAMPTZ, redeemed_at TIMESTAMPTZ, installation_id TEXT, revoked BOOLEAN, created_at TIMESTAMPTZ)`
    - `redemption_attempts (code_hash TEXT, window_key TEXT, attempt_count INT, PRIMARY KEY (code_hash, window_key))` — atomic `INSERT ... ON CONFLICT DO UPDATE SET attempt_count = redemption_attempts.attempt_count + 1 RETURNING attempt_count`
    - `installations (installation_id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, label TEXT, display_name TEXT, email TEXT, mode TEXT, activation_group_id TEXT, daily_book_limit INT, daily_secondary_limit INT, revoked BOOLEAN, developer_mode_enabled BOOLEAN, app_version TEXT, os TEXT, created_at TIMESTAMPTZ, last_active_at TIMESTAMPTZ)` (index on `token_hash`)
    - `daily_quotas (owner_id TEXT, utc_date TEXT, book_ids TEXT[] NOT NULL DEFAULT '{}', secondary_ops INT NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ, PRIMARY KEY (owner_id, utc_date))` — implement `reserveBookSlot` and `reserveSecondaryOp` atomically in a single SQL transaction/CTE so concurrent devices in the same `activationGroupId` cannot race past `limit`, while keeping repeated `bookId` retries idempotent (`alreadyCounted: true`).
    - `usage_logs (usage_id TEXT PRIMARY KEY, installation_id TEXT, activation_group_id TEXT, utc_date TEXT, task TEXT, book_id TEXT, provider TEXT, model TEXT, status TEXT, duration_ms INT, input_tokens INT, output_tokens INT, cached_tokens INT, image_count INT DEFAULT 0, audio_seconds NUMERIC(10,2) DEFAULT 0, char_count INT DEFAULT 0, estimated_cost_usd NUMERIC(12,6) DEFAULT 0, provider_request_id TEXT, route_attempts JSONB, error_code TEXT, error_message TEXT, created_at TIMESTAMPTZ)` (indexes on `utc_date`, `book_id`, `installation_id`)
    - `telemetry_events (installation_id TEXT, event_id TEXT, activation_group_id TEXT, type TEXT, timestamp TIMESTAMPTZ, app_version TEXT, os TEXT, payload JSONB, received_at TIMESTAMPTZ, PRIMARY KEY (installation_id, event_id))` — deduplicate via `ON CONFLICT (installation_id, event_id) DO NOTHING` returning `{ inserted, duplicates }`.
    - `feedback_records` and `teacher_skill_logs`.
  - [x] Keep `InMemoryBushiStore` updated with the same interface so unit tests run in <1s without requiring a live DB, and gate live PostgreSQL contract tests behind `TEST_DATABASE_URL` (skipping cleanly when unset, running automatically when local Gen 3 Postgres is up).
- **Validation:**
  - Targeted: `npm --prefix cloud test -- tests/activation-groups.test.ts tests/postgres-store.test.ts`
  - Gate: `npm --prefix cloud test`

### [x] A3 — Unified Server API Routes, Better Auth Protection & Gen 2 Cutover (`Tier: Strong`)
- **Files:** `cloud/src/server/` (API route handlers + Better Auth config), `cloud/amplify/` (delete after cutover), `cloud/package.json`, `cloud/tests/*.test.ts`
- **Implementation Details:**
  - [x] Extract framework-agnostic HTTP route dispatch from `cloud/amplify/functions/api/handler.ts` into `cloud/src/server/httpDispatcher.ts` (accepting standard Web `Request` → `Response`) so all 6 existing `cloud/tests/*.test.ts` files test the exact production handler directly without API Gateway event shims.
  - [x] Mount all client routes (`/health`, `/activate`, `/config`, `/generate`, `/skills/compile`, `/events`, `/feedback`) and `/admin/*` routes inside the Gen 3 SSR app.
  - [x] Configure **Better Auth** for the Admin session and `/admin/*` routes, enforcing `ADMIN_EMAIL_ALLOWLIST` (comma-separated owner emails; reject any authenticated user not on the allowlist with `403`).
  - [x] Read AI provider keys strictly from server `process.env` (`ALIBABA_API_KEY`, `GEMINI_API_KEY`, etc. — zero client exposure).
  - [x] Delete legacy Gen 2 `cloud/amplify/` folder and strip `@aws-amplify/backend*`, `aws-amplify`, `aws-cdk-lib`, `constructs`, and `@aws-sdk/*-dynamodb` from `cloud/package.json`.
- **Validation:**
  - Targeted: `npm --prefix cloud test -- tests/api.test.ts tests/capability-enforcement.test.ts`
  - Gate: `npm --prefix cloud test && npm test` (verify Electron `tests/cloud.test.ts` passes).

### [x] A4 — Rebuild Cloud Admin Console with Cloudscape, `react-hook-form-cloudscape` & `zod` (`Tier: Standard`)
- **Files:** `cloud/package.json`, `cloud/src/` (Admin layout, pages, forms, schemas), `cloud/tests/admin-schemas.test.ts` (new)
- **Implementation Details:**
  - [x] **Consult Cloudscape MCP first** for layout patterns, component APIs, and best practices. Skip accessibility polish (`ariaLabels`/`i18nStrings` beyond required TypeScript props). *(MCP server unavailable this session; verified APIs against the installed `@cloudscape-design/components` and `react-hook-form-cloudscape` TypeScript typings instead.)*
  - [x] Install `@cloudscape-design/components`, `@cloudscape-design/global-styles`, `@cloudscape-design/collection-hooks`, `react-hook-form`, `react-hook-form-cloudscape`, `@hookform/resolvers`, and `zod`; remove `@tailwindcss/vite`, `tailwindcss`, `@aws-amplify/ui-react`, and custom Tailwind classes in `cloud/src/styles.css` (import `@cloudscape-design/global-styles/index.css`).
  - [x] Structure the Admin shell using Cloudscape best practices:
    - `TopNavigation` (app title, signed-in owner email, sign-out, JSON export action) + `AppLayout` with `SideNavigation` across clean sections (**Overview**, **Activation Groups & Codes**, **Installations**, **AI Routing & Capabilities**, **Built-in Skills & References**, **Usage & Telemetry**, **Feedback**) + centralized `Flashbar` notifications.
  - [x] Use `Table` + `@cloudscape-design/collection-hooks` (`useCollection` for text filtering, sorting, and pagination) on **Activation Groups**, **Installations**, **Usage Logs**, **Telemetry Events**, and **Feedback**.
  - [x] Create shared `zod` schemas (`cloud/src/schemas/adminForms.ts`) + `zodResolver` + `react-hook-form-cloudscape` (`CFormField`, `CInput`, `CSelect`, `CMultiselect`, `CTextarea`, `CToggle`) for every interactive form:
    1. **Sign-In Form** (Better Auth email/password or magic link)
    2. **Create / Edit Activation Group & Issue Code Modal** (`label`, `dailyBookLimit`, `dailySecondaryLimit`, `redemptionsPaused`, `developerModeEnabled`, capability overrides)
    3. **Edit Installation Drawer / Modal** (`label`, `revoked`, `developerModeEnabled`)
    4. **AI Routing, Capabilities & Safety Policy Form** (primary provider/model per `RouteSlot`, ordered fallback list, `geminiThinkingBudget`, `allowedModels`, global `AiCapabilities` toggles, `maxPages`)
    5. **Built-in Skills & Verified References (`dua` / `hadith`) Modals** (preserving `dir="rtl"` input preview on the Arabic text field)
- **Validation:**
  - Targeted: `npm --prefix cloud test -- tests/admin-schemas.test.ts`
  - Gate: `npm --prefix cloud run build && npm --prefix cloud test`

### [ ] Amplify Gen 3 Environment Setup & Cleanup (`Tier: Quick`)
- **Before Pushing:**
  - [x] **Remove legacy Gen 2 `cloud/amplify.yml`:** `cloud/amplify.yml` is still tracked in git (`npx ampx pipeline-deploy` / `baseDirectory: dist`). Amplify Gen 3 ignores it, so remove it (`git rm cloud/amplify.yml`) along with any leftover `cloud/dist/` folder to avoid confusion.
  - [x] **Commit pending test update:** `cloud/tests/admin-schemas.test.ts` has uncommitted edits in the working tree.
- **During Amplify Gen 3 Environment Setup (Before Deploying / Live Testing):**
  - [ ] **Bedrock IAM on Gen 3 Deploy:** In `cloud/src/server/runtime.ts`, `BedrockProviderClient` supports both bearer tokens (`BEDROCK_API_KEY` / `AWS_BEARER_TOKEN_BEDROCK`) and SigV4 IAM credentials. If using IAM (SigV4) in Amplify Gen 3's default `scoped` session policy mode, connect the Bedrock integration before deploying so the runtime gets `bedrock:InvokeModel` permissions:
    ```bash
    aws amplifygen3 integration connect bedrock --name bushi_bedrock --app bushi-books-cloud --env preview --env production
    ```
  - [ ] **Environment Variables & Secrets:** Set `ADMIN_EMAIL_ALLOWLIST` and provider keys (`ALIBABA_API_KEY`, `GEMINI_API_KEY`, `BFL_API_KEY`, `RECRAFT_API_KEY`, `INWORLD_API_KEY`, etc.) via `aws amplifygen3 var set <KEY> --secret -e <env>` (never in `amplify.jsonc`). Note that when `ADMIN_EMAIL_ALLOWLIST` is empty, any authenticated user in `auth."user"` is accepted as admin.

---

## Track 2: Closed-Loop Telemetry, Cost Attribution & Voluntary Feedback

### [x] A5 — Client Flow Instrumentation & Automatic Crash Diagnostics (`Tier: Standard`)
- **Files:** `src/main/index.ts`, `src/main/ipc.ts`, `src/renderer/App.tsx`, `src/renderer/screens/WizardScreen.tsx`, `src/renderer/screens/ReaderScreen.tsx`, `src/renderer/screens/FullScreenReader.tsx`, `src/renderer/lib/useReadAloud.ts`, `src/renderer/components/VoiceInput.tsx`, `tests/telemetry-privacy.test.ts`
- **Implementation Details:**
  - [x] **Crash Hooks:**
    - In `src/main/index.ts`, register `process.on('uncaughtException')` and `process.on('unhandledRejection')` to record redacted error name + top 3 stack frames (via `redactString`) to `diagnosticsStore` and `cloud.enqueueEvent({ type: 'app.crash', payload: { process: 'main', errorName, errorSummary } })`.
    - Create `src/renderer/components/ErrorBoundary.tsx` wrapping `<App />` with a friendly EN/AR "Reload bookshelf" button that invokes `cloud:enqueueEvent` with `{ type: 'app.crash', payload: { process: 'renderer', errorName, screen } }`.
  - [x] **Funnel Events (MUST obey `BLOCKED_PAYLOAD_KEYS` rule #3 above — never use `age`, `text`, `prompt`, `story`, or `profile` as keys!):**
    - `app.session_start`: `{ uiLanguage, appTheme, colorMode, online, bookCount }`
    - `wizard.completed` / `wizard.abandoned`: `{ stepIndex, ageBand, bookLanguage, pageCount, layoutChoice }`
    - `generation.started` / `generation.completed` / `generation.failed` / `generation.cancelled`: `{ bookId, bookLanguage, ageBand, pageCount, durationMs, imageCount, errorCode }`
    - `reader.opened` / `reader.completed`: `{ bookId, bookLanguage, maxSpreadIndex, totalSpreads, dwellMs, usedFullscreen, usedReadAloud }`
    - `tts.played` / `tts.error` / `stt.used` / `pdf.exported`: `{ bookId, bookLanguage, pageIndex, durationMs, errorCode }`
  - [x] On Electron `before-quit` (`src/main/index.ts`), trigger `Promise.race([cloud.flushEvents(), sleep(1500)])` so queued events flush without hanging app exit.
- **Validation:**
  - Targeted: `npx vitest run tests/telemetry-privacy.test.ts` (assert zero keys in emitted payloads get dropped by `BLOCKED_PAYLOAD_KEYS`).
  - Gate: `npm run typecheck && npm run lint && npm test`

### [x] A6 — Per-Call & Per-Book USD Cost Attribution + Cloudscape Analytics Page (`Tier: Standard`)
- **Files:** `cloud/src/server/core/modelRegistry.ts`, `cloud/src/server/core/types.ts`, `cloud/src/server/core/provider.ts`, `cloud/src/server/core/cost.ts` (new), `cloud/src/` (Admin Analytics page), `cloud/tests/cost-attribution.test.ts` (new)
- **Implementation Details:**
  - [x] Create `cloud/src/server/core/cost.ts` with `ModelPricing` definitions attached to `MODEL_REGISTRY` (plus an optional `customPricing` map on `ServerConfig` editable via a `zod`-validated Cloudscape form):
    ```ts
    export interface ModelPricing {
      inputPerMillionUsd?: number;
      cachedInputPerMillionUsd?: number;
      outputPerMillionUsd?: number;
      thinkingPerMillionUsd?: number;
      perImageUsd?: number;
      perRefImageUsd?: number;
      audioTokensPerMillionUsd?: number; // e.g. duration/token-billed TTS
      charsPerMillionUsd?: number;       // e.g. character-billed TTS (counts UTF-16/codepoints incl. Arabic tashkeel)
    }
    ```
  - [x] Compute `estimatedCostUsd` (rounded to 6 decimals) on every `/generate` and `/skills/compile` call—including failed/retried `routeAttempts` that consumed billable tokens—and persist `imageCount`, `audioSeconds`, `charCount`, and `estimatedCostUsd` on `UsageLogRecord`.
  - [x] Extend `GET /admin/summary` with SQL aggregations (and matching logic in `InMemoryBushiStore`):
    - `costSummary`: total USD (7d / 30d / all-time), **average USD per unique `bookId`**, breakdown by `task` (`text` vs. `image` vs. `tts` vs. `stt`) and by `model`.
    - `latencySummary`: P50 and P95 `durationMs` per `task` + error/failover rate.
    - `funnelSummary`: counts of `app.session_start`, `generation.started`, `generation.completed`, `reader.completed`, and `app.crash`.
  - [x] Build the **Analytics & Unit Costs** view in `cloud/src/` using Cloudscape MCP best practices (`ContentLayout`, `Container` + `KeyValuePairs` KPI summary, and `Table` + `useCollection` for per-model cost/latency breakdown; skip a11y polish).
- **Validation:**
  - Targeted: `npm --prefix cloud test -- tests/cost-attribution.test.ts`
  - Gate: `npm --prefix cloud run build && npm --prefix cloud test`

### [x] A7 — End-of-Book Quick Rating & Per-Page Report / Redraw Flow (`Tier: Fast`)
- **Files:** `src/shared/types.ts`, `src/shared/ipc.ts`, `src/main/store/feedbackQueue.ts`, `src/renderer/screens/ReaderScreen.tsx`, `src/renderer/screens/FullScreenReader.tsx`, `src/renderer/i18n/en.ts`, `src/renderer/i18n/ar.ts`, `cloud/src/` (Admin Feedback table), `tests/reader-feedback.test.ts` (new)
- **Implementation Details:**
  - [x] Extend `feedback:submit` / `PendingFeedback` / `FeedbackRecord` with optional backwards-compatible fields:
    ```ts
    rating?: 'loved' | 'okay' | 'disliked';
    tags?: Array<'great_story' | 'weird_image' | 'arabic_tashkeel' | 'voice_issue' | 'too_long' | 'too_short' | 'other'>;
    pageIndex?: number;
    ```
    (Expand `/feedback` validation in `cloud/` to accept `type: 'suggestion' | 'issue' | 'rating'`).
  - [x] **End-of-Book Card:** When the user reaches the final spread (`spread === totalSpreads - 1`) of a non-starter book and `localStorage.getItem('bushi-books:rated:' + book.id)` is unset, show a dismissible inline banner with 3 reaction buttons (`loved` 😍, `okay` 🙂, `disliked` 😕), optional 1-tap tag pills, and optional note. Persist `'1'` to `localStorage` on submit or dismiss so it never nags twice.
  - [x] **Per-Page Flag & Redraw Popover:** In `ReaderScreen` and `FullScreenReader` top bar, add a compact flag/sparkles menu for the visible spread page(s):
    - **Report page issue:** submits `feedback:submit` with `type: 'issue'`, `bookId`, `pageIndex`, and selected issue tag.
    - **Redraw illustration:** calls existing `api.invoke('library:regenerate', { bookId: book.id, pageIndex, reason })` when `accessState === 'activated' && capabilities.canRegenerateImages` (or triggers `requestAi('regenerateImage')` prompt when read-only).
  - [x] Update the Cloudscape Feedback `Table` in `cloud/src/` (`StatusIndicator` / `Badge` for `rating` and `tags`, `PropertyFilter` or `Select` filter by rating/tag, and `SplitPanel` / `Modal` for screenshot preview).
- **Validation:**
  - Targeted: `npx vitest run tests/reader-feedback.test.ts tests/i18n-and-themes.test.ts`
  - Gate: `npm run typecheck && npm test && npm --prefix cloud test`

---

## Track 3: Multi-Provider AI Routing, Polymorphic Scene Engine & Cost Optimization

### [x] A8 — Expand Server Provider Adapters (Bedrock, BFL FLUX, Recraft, Inworld TTS) (`Tier: Strong`)
- **Files:** `cloud/src/server/core/types.ts`, `cloud/src/server/core/modelRegistry.ts`, `cloud/src/server/core/provider.ts`, `cloud/src/` (Admin Routing form + Zod schema), `cloud/tests/provider-adapters.test.ts` (new)
- **Implementation Details:**
  - [x] Expand `AiProvider` in `cloud/src/server/core/types.ts`:
    `export type AiProvider = 'alibaba' | 'gemini' | 'bedrock' | 'bfl' | 'recraft' | 'inworld';`
  - [x] Add `pageSpotImage` to `RouteSlot` (`'outline' | 'story' | 'cover' | 'pageImage' | 'pageSpotImage' | 'tts' | 'stt' | 'skillCompile'`) and `'spot_image'` to `AiTaskType` / `CloudTask` (defaulting to `pageImageProvider` / `pageImageModel` if unconfigured in legacy `ServerConfig`).
  - [x] Implement clean `fetch`-based (or AWS SigV4 for Bedrock) adapters in `provider.ts`, enabled dynamically based on configured credentials:
    - **`bedrock`:** AWS Bedrock Converse REST API (`BEDROCK_REGION` defaulting to `eu-central-1` with cross-region inference profile IDs like `global.anthropic.claude-*` and `global.amazon.ergo-1.0` — \$1/\$3 per 1M tokens, \$0.03 cached, 400+ tok/s).
    - **`bfl`:** Black Forest Labs API (`BFL_API_KEY`, default base `https://api.eu.bfl.ai/v1`) supporting synchronous/polled `flux-2-klein-*` generation + optional `input_image` character reference; **immediately fetch the signed result image and return `data:image/...;base64,...`** so BFL's 10-minute URL expiry never breaks client books.
    - **`recraft`:** Recraft image API (`RECRAFT_API_KEY`) for fast spot vignettes (`recraftv4` / flash).
    - **`inworld`:** Inworld TTS API (`INWORLD_API_KEY`) returning base64 audio (`mp3`/`wav`) + optional word timestamps.
  - [x] Update the Cloudscape AI Routing form & `zod` schema in `cloud/src/` (using `StatusIndicator` for each provider's credential status, `CSelect` for `pageSpotImage`, and Cloudscape `Button` route-test actions).
- **Validation:**
  - Targeted: `npm --prefix cloud test -- tests/provider-adapters.test.ts tests/routing-fallback.test.ts`
  - Gate: `npm --prefix cloud run build && npm --prefix cloud test`

### [x] A9 — BookTheme Engine & Polymorphic `SceneVisual` Data Model (`Tier: Strong`)
- **Files:** `src/shared/types.ts`, `src/shared/bookThemes.ts` (new), `src/renderer/components/BookSheet.tsx`, `src/renderer/styles.css`, `src/main/pdf/template.ts`, `tests/scene-blueprints.test.ts` (new)
- **Implementation Details:**
  - [x] Add exact polymorphic scene & theme types in `src/shared/types.ts` (keeping all existing `Book` and `BookPage` fields intact):
    ```ts
    export type AgeTier = '1-4' | '5-8' | '9+';
    export type BookThemePresetId = 'sunlit-meadow' | 'midnight-lantern' | 'pop-art' | 'paper-and-ink' | 'oceanic';

    export interface BookThemeConfig {
      presetId: BookThemePresetId;
      ageTier: AgeTier;
      artStylePrompt: string;
    }

    export type SceneVisual =
      | { kind: 'generated-full'; prompt: string; aspectRatio?: ImageAspect }
      | { kind: 'generated-spot'; prompt: string }
      | { kind: 'reuse-scene'; sourcePageIndex: number; focus: 'left' | 'center' | 'right' | 'zoom-in' }
      | { kind: 'typographic'; emphasis: 'sound-effect' | 'whisper' | 'pull-quote' | 'chapter-break'; highlightText?: string }
      | { kind: 'ambient'; mood: 'quiet' | 'dramatic' | 'warm'; motif?: 'stars' | 'leaves' | 'waves' | 'clouds' | 'dots' };
    ```
    Add optional `bookTheme?: BookThemeConfig` on `Book` and optional `visual?: SceneVisual`, `visualIntensity?: 'quiet' | 'normal' | 'dramatic'` on `BookPage`.
  - [x] Create `src/shared/bookThemes.ts` defining CSS variable tokens (`--book-bg-canvas`, `--book-bg-dramatic`, `--book-bg-quiet`, `--book-ink`, `--book-accent`), font stacks, texture class, and inline SVG motif helpers for all 5 `BookThemePresetId` presets, plus `ageToTier(age: number): AgeTier` (`<=4` → `'1-4'`, `5..8` → `'5-8'`, `>=9` → `'9+'`).
  - [x] Update `BookSheet.tsx` and `src/main/pdf/template.ts` to render the **6 deterministic CSS Grid blueprints**:
    1. **Full-Bleed Cinematic** (`generated-full` + `dramatic`)
    2. **Balanced Storybook** (`generated-full` + `normal`/`quiet`, or legacy pages where `page.visual` is `undefined` and `page.image.file` exists)
    3. **Camera Pan / Dialogue Cut** (`reuse-scene` — resolves `book.pages[sourcePageIndex]?.image.file` with CSS `object-position` & scale; gracefully falls back to **Ambient Pause** if the source image is missing)
    4. **Typographic Punch** (`typographic` — oversized expressive `highlightText` + narrative text on `--book-bg-dramatic` or `--book-bg-canvas`)
    5. **Editorial Chapter / Spot** (`generated-spot` — generous editorial text with isolated vignette art)
    6. **Ambient Pause** (`ambient` — soft color wash + 1–2 inline SVG theme ornaments + centered text)
- **Validation:**
  - Targeted: `npx vitest run tests/scene-blueprints.test.ts tests/theme-and-cards.test.ts`
  - Gate: `npm run typecheck && npm run lint && npm test`

### [ ] A10 — Single-Pass Structured Story Planner & Age-Adaptive Image Budgets (`Tier: Strong`)
- **Files:** `src/main/ai/prompts.ts`, `src/main/ai/generator.ts`, `src/shared/creative.ts`, `skills/age-adaptive-writer/SKILL.md`, `skills/format-pacer/SKILL.md`, `tests/single-pass-planner.test.ts` (new)
- **Implementation Details:**
  - [ ] Add a single-pass structured JSON story planner (`singlePassStoryMessages` + `validateAndNormalizeSinglePassPlan`) in `src/main/ai/prompts.ts` that returns `{ title, bookTheme, styleBible, pages: Array<{ title, text, panels?, visualIntensity, visual }> }` in **one `story` LLM call** instead of separate `outline` + batched `story` calls.
  - [ ] Enforce **Age-Adaptive Image & Word Budgets** both in prompt instructions and in a deterministic post-parse normalizer (`normalizeVisualBudget` in `src/shared/creative.ts`):
    - **Tier `'1-4'`:** max `ceil(pageCount * 0.85)` generated images (`generated-full`), remaining pages `typographic` (`sound-effect`) or `ambient`; target 5–15 words/page.
    - **Tier `'5-8'`:** max `ceil(pageCount * 0.55)` `generated-full` + up to 2 `generated-spot`, remaining split across `reuse-scene` (must point to an earlier `generated-full` index `< i`) and `typographic` / `ambient`; target 15–35 words/page.
    - **Tier `'9+'`:** max `ceil(pageCount * 0.30)` images (preferring `generated-spot` via `spot_image` task + 1 opening `generated-full`), remaining 70%+ rich `typographic` (`chapter-break`, `pull-quote`) and `ambient`; target 40–90 words/page.
  - [ ] Guarantee all `styleBible.characters[].visualAnchor` and `visual.prompt` strings are written in **English** even when `request.language === 'ar'`.
  - [ ] Populate `page.image = { file: null, thumbFile: null, prompt: '', source: 'none', model: null }` on all `reuse-scene`, `typographic`, and `ambient` pages so zero image API calls are fired for them.
- **Validation:**
  - Targeted: `npx vitest run tests/single-pass-planner.test.ts tests/gemini-storyteller.test.ts tests/creative-studio.test.ts` *(not run in this environment: the requested `/Users/abudayah/www/bushi-books` checkout is not available here.)*
  - Gate: `npm run typecheck && npm run lint && npm test` *(not run for the same environment limitation; run locally before checking A10.)*

### [ ] A11 — Progressive First-Spread Delivery ("Start Reading Fast") (`Tier: Standard`)
- **Files:** `src/main/ai/generator.ts`, `src/renderer/screens/ProgressScreen.tsx`, `src/renderer/screens/ReaderScreen.tsx`, `src/renderer/components/BookSheet.tsx`, `tests/progressive-generation.test.ts` (new)
- **Implementation Details:**
  - [ ] In `generator.ts`, after the single-pass story JSON succeeds:
    1. Immediately save the initial `Book` (`status: 'generating'`, all text + `typographic`/`ambient` pages already complete!) to `libraryStore`.
    2. Generate the **Cover** and any `generated-full`/`generated-spot` images appearing on **Pages 0–1** (first reading spread) **first**, saving to `libraryStore` and emitting `generation:progress` with `firstSpreadReady: true`.
    3. Continue generating remaining illustrated pages (`index >= 2`) in the background, saving and emitting progress as each page finishes until `status: 'complete'`.
  - [ ] On `ProgressScreen.tsx`, show a **"Start Reading Now"** button as soon as `firstSpreadReady` is true.
  - [ ] In `ReaderScreen.tsx`, subscribe to `generation:progress` for the open `bookId` so newly completed page illustrations hot-swap in live without resetting the current `spread` or interrupting Read Aloud; render a calm themed shimmer placeholder on any `generated-*` page whose `image.file` is still `null` while `book.status === 'generating'`.
- **Validation:**
  - Targeted: `npx vitest run tests/progressive-generation.test.ts`
  - Gate: `npm run typecheck && npm run lint && npm test`

---

## Track 4: Arabic *Tashkeel* QA, Guardrails & Model Bake-Off Harness

### [ ] A12 — Deterministic Arabic *Tashkeel*, Script & Verbatim Reference Validator (`Tier: Fast`)
- **Files:** `src/shared/arabicValidator.ts` (new), `src/main/ai/generator.ts`, `tests/arabic-validator.test.ts` (new)
- **Implementation Details:**
  - [ ] Implement pure, zero-dependency validation functions in `src/shared/arabicValidator.ts`:
    - `measureTashkeelDensity(text: string): { arabicLetters: number; diacritics: number; ratio: number }` counting Unicode Arabic base letters (`\u0621-\u064A`) vs. harakat (`\u064B-\u0652`, `\u0670`).
    - `validateArabicPageText(text: string, options: { tashkeelLevel: TashkeelLevel; expectedReferences?: VerifiedReferenceEntry[] }): { valid: boolean; issues: string[] }`:
      - Minimum `ratio >= 0.45` when `tashkeelLevel === 'full'` (or `'auto'` for ages `<= 8`), and `ratio >= 0.12` when `tashkeelLevel === 'light'` (ignoring pages with `< 4` Arabic words).
      - Rejects stray Latin words (`/[A-Za-z]{3,}/`), raw markdown code fences (`` ``` ``), or leaked JSON keys (`"visualIntensity"`, `"sceneType"`).
      - When `expectedReferences` were injected for the book and quoted, verifies exact base-letter + harakat match against `entry.arabic`.
  - [ ] In `generator.ts`, run `validateArabicPageText` on `language === 'ar'` story output. If invalid, perform **at most 1 targeted `story` JSON repair call** passing only the failing page indices and exact `issues[]`, and enqueue `cloud:enqueueEvent` (`type: 'quality.arabic_repair'`, `{ bookId, failedPageCount, repairedOk }`).
- **Validation:**
  - Targeted: `npx vitest run tests/arabic-validator.test.ts`
  - Gate: `npm run typecheck && npm run lint && npm test`

### [ ] A13 — Reproducible CLI Model Bake-Off Harness (`scripts/bakeoff.mjs`) (`Tier: Standard`)
- **Files:** `scripts/bakeoff.mjs` (new), `package.json`, `tests/bakeoff-cli.test.ts` (new)
- **Implementation Details:**
  - [ ] Add `"bakeoff": "node scripts/bakeoff.mjs"` to `package.json`.
  - [ ] Support CLI flags: `--dry-run` (zero network calls; validates env/config and prints planned request count + estimated USD cost using `cost.ts`), `--only=text|image|spot|tts`, `--url=<cloudBaseUrl>`, and `--token=<adminOrInstallToken>`.
  - [ ] Execute 4 standardized benchmark suites and write `summary.json` + a self-contained visual/audio comparison `report.html` into `out/bakeoff-<ISO-timestamp>/` (already gitignored via `out/`):
    1. **Text (`text`):** 1-pass 10-page `ar` (`tashkeelLevel: 'full'`) and `en` story JSON across configured candidate text models (including `global.amazon.ergo-1.0` for English JSON speed, `skill_compile`/`safety`, and empirical Arabic *tashkeel* density) — scoring JSON schema pass rate, `measureTashkeelDensity().ratio`, latency, and USD cost.
    2. **Character Consistency (`image`):** 3 sequential scenes of the same child protagonist (using identical English `visualAnchor` + reference image where supported) across candidate full-image models.
    3. **Spot Vignettes (`spot`):** 5 isolated ages-9+ chapter sketches across candidate economy/spot models.
    4. **Bilingual TTS (`tts`):** Identical vocalized Arabic (*with tashkeel*) and English 120-word passages across candidate TTS models — recording audio players in `report.html`, latency, character count vs. audio duration seconds, and USD cost.
- **Validation:**
  - Targeted: `node scripts/bakeoff.mjs --dry-run && npx vitest run tests/bakeoff-cli.test.ts`
  - Gate: `npm run typecheck && npm run lint && npm test`

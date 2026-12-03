# Bushi Books — Architecture

**Bushi Books** is an **AI-native children's storybook app**: a local-first Electron desktop client (macOS, Windows, ChromeOS/Linux) backed by a server-authoritative **AWS Amplify Gen 3** cloud (AI gateway + Cloudscape Admin console).

This document is the canonical description of how the system fits together and the AI engineering terms used across the codebase. For the desktop UI design system (themes, tokens, components), see [DESIGN.md](DESIGN.md).

---

## 1. High-Level Design

```mermaid
flowchart LR
  subgraph Family["Family / Classroom Device"]
    direction TB
    Kid["Kids & Parents"]
    subgraph Desktop["Electron Desktop App (src/)"]
      direction TB
      R["Renderer — React 19 + Tailwind (src/renderer)"]
      P["Preload IPC bridge (src/preload)"]
      M["Main process (src/main)"]
      R <--> P <--> M
    end
    Disk[("userData: config.json, profiles.json, library/<bookId>/, event & feedback queues")]
    Kid --> R
    M <--> Disk
  end

  subgraph AWS["AWS Amplify Gen 3 — bushi-books (eu-west-1)"]
    direction TB
    API["Client API: /health /activate /config /generate /skills/compile /events /feedback"]
    GW["AI Gateway & Model Router (provider.ts, modelRegistry.ts, cost.ts)"]
    Admin["Cloudscape Admin console + /admin/* API (Better Auth)"]
    DB[("Serverless PostgreSQL (groups, codes, installations, quotas, usage, telemetry, feedback, ai_generations)")]
    API --> GW
    API <--> DB
    Admin <--> DB
  end

  subgraph Providers["Third-Party AI Providers"]
    direction TB
    Alibaba["Alibaba Model Studio (Qwen / Wan)"]
    Gemini["Google Gemini"]
    Bedrock["AWS Bedrock"]
    BFL["BFL FLUX"]
    Recraft["Recraft"]
    Inworld["Inworld TTS"]
  end

  GH["GitHub Releases (installers + auto-update)"]
  Owner["Owner / Ops"]
  MCP["bushi-admin MCP (scripts/bushi-admin-mcp.mjs, read-only)"]

  M -- "HTTPS, Bearer bb_inst_… (SSE for /generate)" --> API
  GW --> Alibaba & Gemini & Bedrock & BFL & Recraft & Inworld
  M -- "electron-updater" --> GH
  Owner --> Admin
  MCP -- "GET /admin/*" --> Admin
```

**Key properties**

- **Local-first:** Books, profiles, and settings live only on the device; reading, the starter books, and PDF export work fully offline.
- **Server-authoritative AI:** Provider API keys exist only in the cloud server environment. Desktop installations authenticate with a hashed per-install bearer token issued at activation and are gated by activation-group capabilities and atomic daily quotas.
- **Two entitlement states:** `read-only` vs. `activated` (`src/shared/access.ts`). Capabilities are granted by the server only and fail closed.
- **Bounded pipeline, not an agent:** Book generation is a fixed sequence of steps with at most one repair call (see §3).

---

## 2. System Terminology

| Layer | Canonical Term | Code Location | What It Does |
| :--- | :--- | :--- | :--- |
| **Product** | **AI-native app** | `src/`, `cloud/` | Local-first Electron desktop app for families + cloud backend and internal Admin console. |
| **Book creation flow** | **Generation pipeline** *(AI workflow)* | `src/main/ai/generator.ts`, `src/main/ai/prompts.ts` | Fixed-step pipeline: single-pass story planner → visual budget normalizer → Arabic validator + bounded 1-pass repair → progressive cover & spread image generation. |
| **Cloud proxy & routing** | **AI gateway / model router** | `cloud/src/server/core/provider.ts`, `modelRegistry.ts`, `cost.ts` | Server-authoritative proxy across Alibaba, Gemini, AWS Bedrock, BFL FLUX, Recraft, and Inworld TTS with ordered failover chains, capability enforcement, activation-group quotas, and per-call USD cost attribution (provider-reported or estimated). |
| **Quality & budget checks** | **Deterministic guardrails / validators** | `src/shared/arabicValidator.ts`, `src/shared/creative.ts`, `src/main/ai/safety.ts` | Pure-TypeScript validators enforcing age-adaptive image/word budgets (`normalizeVisualBudget`), Arabic *tashkeel* density, script hygiene, and verbatim religious-reference matching. |
| **Pedagogy & style directives** | **Skills** *(prompt skills)* | `skills/*/SKILL.md`, `cloud/src/server/core/skillsCompiler.ts` | Bundled writing/pacing/values skills plus parent/teacher custom skills compiled server-side via `POST /skills/compile`. |
| **Model benchmarking** | **Eval harness** *(bake-off harness)* | `scripts/bakeoff.mjs`, `scripts/BAKEOFF.md` | Reproducible CLI benchmark (`npm run bakeoff`) comparing text, image, and TTS models on latency, USD cost, schema validity, and Arabic *tashkeel* density. |

---

## 3. End-to-End Generation Pipeline

```mermaid
flowchart LR
  W["Story Wizard (Renderer)"] --> IPC["Electron Main (generator.ts)"]
  IPC --> Plan["1-Pass Story Planner (prompts.ts)"]
  Plan --> GW["Cloud AI Gateway (/generate)"]
  GW --> Norm["Visual Budget Normalizer (creative.ts)"]
  Norm --> Val["Arabic Tashkeel & Reference Validator (arabicValidator.ts)"]
  Val -- "invalid (max 1 repair)" --> GW
  Val -- "valid" --> Save["Save Draft Book (libraryStore.ts)"]
  Save --> First["Cover + Pages 0–1 (firstSpreadReady)"]
  First --> Bg["Background Illustrated Pages (index >= 2)"]
```

1. **Single-Pass Story Plan:** One `story` LLM call produces `{ title, bookTheme, styleBible, pages[] }`, with English visual prompts even for Arabic books.
2. **Deterministic Normalization:** `normalizeVisualBudget()` caps generated image counts by age tier (`1-4`, `5-8`, `9+`) and assigns zero-image polymorphic visuals (`reuse-scene`, `typographic`, `ambient`) rendered via the 6 CSS Grid blueprints in `src/renderer/components/BookSheet.tsx` and `src/main/pdf/template.ts`.
3. **Deterministic Arabic Guardrail:** For `language === 'ar'`, `validateArabicPageText()` checks *tashkeel* density, rejects stray Latin/JSON/markdown leaks, and verifies verbatim quoted references, running at most **1 targeted repair call** on failing pages.
4. **Progressive Delivery:** Text and non-image pages save immediately; the cover and first reading spread (`pages[0..1]`) generate first (`firstSpreadReady: true`), while remaining illustrated pages hot-swap into the reader as they finish.

### `/generate` request lifecycle

```mermaid
sequenceDiagram
  participant Main as Desktop Main (cloudClient.ts)
  participant CF as CloudFront
  participant API as /generate (httpDispatcher.ts)
  participant DB as PostgreSQL
  participant P as AI Provider chain

  Main->>CF: POST /generate (Bearer token, idempotencyKey, Accept: text/event-stream)
  CF->>API: forward
  API->>DB: verify installation, capability, daily quota
  API->>DB: claim ai_generations lease (installation_id, idempotency_key)
  API-->>Main: SSE heartbeat every 5s
  API->>P: primary model, then ordered fallbacks
  P-->>API: result + usage
  API->>DB: usage_logs (tokens, cost) + mark generation completed
  API-->>Main: SSE result event
  Note over Main,API: On disconnect, Main recovers via GET /generate?idempotencyKey=… without re-billing
```

- CloudFront silently cuts origin reads at ~30s; SSE heartbeats keep the stream alive up to Amplify Gen 3's 60s compute ceiling.
- `ai_generations` gives durable idempotency (~65s leases), so retries never double-bill a provider call.

---

## 4. Desktop App (`src/`)

| Area | Location | Responsibility |
| :--- | :--- | :--- |
| **Renderer** | `src/renderer/` | React screens: Library (bookshelf), Wizard, Progress, Reader + Full-Screen Reader, Activation, PIN-protected Dad Settings. EN/AR i18n with full RTL (`i18n/en.ts`, `i18n/ar.ts`). |
| **Preload** | `src/preload/index.ts` | Typed, minimal IPC bridge (`src/shared/ipc.ts`); no Node access in the renderer. |
| **Main — IPC** | `src/main/ipc.ts` | Routes renderer requests and enforces capabilities again on the main side. |
| **Main — AI clients** | `src/main/ai/` | `textClient`, `imageClient`, `ttsClient`, `voiceClient` call the cloud gateway when activated; a legacy direct-provider path (locally configured keys) remains for development only. |
| **Main — Cloud** | `src/main/cloud/` | `cloudClient.ts` (activation, config, generate, feedback), `configCache.ts` (offline config), `eventQueue.ts` (privacy-scrubbed telemetry with offline retry). |
| **Main — Storage** | `src/main/store/` | Atomic JSON stores for config, profiles, library, custom skills, diagnostics, and the feedback queue. |
| **Main — Security** | `src/main/security/` | PIN hashing, `safeStorage`-encrypted secrets, and the grown-up session. |
| **Main — PDF & Updates** | `src/main/pdf/`, `src/main/updater.ts` | Offline `printToPDF()` export; `electron-updater` against GitHub Releases. |
| **Shared** | `src/shared/` | Types, access model, routing/catalog, themes, validators, and limits shared by main and renderer. |

**Local data (`app.getPath('userData')`):** `config.json`, `profiles.json`, `library/<bookId>/book.json` + `assets/`, plus the pending telemetry and feedback queues. Bundled read-only resources: `skills/` and `starter-books/`.

---

## 5. Cloud Backend & Admin (`cloud/`)

- **Platform:** AWS Amplify Gen 3 app `bushi-books` in `eu-west-1` (`https://bushi-books.amplify.app`): Next.js App Router, serverless PostgreSQL via `@aws-amplifygen3/db-js`, and SQL migrations in repo-root `migrations/`.
- **Routing:** Next.js route files under `cloud/src/app/*/route.ts` delegate to a single framework-agnostic `httpDispatcher.ts` (Web `Request` → `Response`), which is also what the tests exercise.
- **Admin Console:** AWS Cloudscape + `react-hook-form-cloudscape` + `zod` (`cloud/src/components/`). It covers overview, activation groups/codes, installations, routing, skills, usage, analytics, and feedback. `/admin/*` requires a Better Auth session restricted by `ADMIN_EMAIL_ALLOWLIST`.
- **Data model (PostgreSQL):** `server_configs`, `activation_groups`, `activation_codes`, `redemption_attempts`, `installations`, `daily_quotas`, `usage_logs`, `telemetry_events`, `feedback_records`, `teacher_skill_logs`, `ai_generations`.
- **Closed-loop telemetry & feedback:** Privacy-safe funnel and crash events (scrubbed of `BLOCKED_PAYLOAD_KEYS`) plus end-of-book ratings and per-page issue reports roll up into cost, latency, and funnel analytics on `GET /admin/summary`.

---

## 6. Build, Release & Deploy

```mermaid
flowchart LR
  Dev["Developer"] -- "npm version + push vX.Y.Z tag" --> CI["GitHub Actions release.yml"]
  CI --> Mac["macOS arm64 .dmg/.zip"]
  CI --> Win["Windows x64 .exe"]
  CI --> Lin["ChromeOS/Linux .deb/.AppImage (x64, arm64)"]
  Mac & Win & Lin --> Rel["GitHub Release + SHA256SUMS + attestations"]
  Rel -- "auto-update" --> App["Installed desktop apps"]
  Dev -- "aws amplifygen3 deploy --env production" --> Amp["Amplify Gen 3 production (eu-west-1)"]
```

- Desktop installers are published **only** from version tags. See README → *Releasing Updates*.
- The cloud deploys directly to `production` from the repository root (only git-tracked files are uploaded). See `AGENTS.md` §5.

---

## 7. What Not to Call Bushi Books

- **Not a foundation model:** Bushi Books routes to third-party models and does not train or host model weights.
- **Not an autonomous agent:** The generation flow is a bounded, deterministic pipeline, not an open-ended tool-calling loop.
- **Keep "harness" scoped to evaluation:** Use **eval harness** (or *bake-off harness*) for `scripts/bakeoff.mjs`. Use **generation pipeline** and **AI gateway / model router** for the production runtime.

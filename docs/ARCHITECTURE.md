# Bushi Books — Architecture & AI Terminology

**Bushi Books** is an **AI-native children's storybook app** (local-first Electron desktop client + AWS Amplify Gen 3 cloud backend and Cloudscape Admin console).

This document defines the canonical architecture and AI engineering terms used across the codebase so documentation, code comments, and discussions stay accurate.

---

## 1. System Terminology

| Layer | Canonical Term | Code Location | What It Does |
| :--- | :--- | :--- | :--- |
| **Product** | **AI-native app** | `src/`, `cloud/` | Local-first Electron desktop app for families + cloud backend and internal Admin console. |
| **Book creation flow** | **Generation pipeline** *(AI workflow)* | `src/main/ai/generator.ts`, `src/main/ai/prompts.ts` | Deterministic, fixed-step pipeline (not an autonomous open-ended agent): 1-pass structured story planner → visual budget normalizer → Arabic validator + bounded 1-pass repair → progressive cover & spread image generation. |
| **Cloud proxy & routing** | **AI gateway / model router** | `cloud/src/server/core/provider.ts`, `cloud/src/server/core/modelRegistry.ts`, `cloud/src/server/core/cost.ts` | Server-authoritative proxy across Alibaba, Gemini, AWS Bedrock, BFL FLUX, Recraft, and Inworld TTS with ordered failover chains, activation-group quotas, capability enforcement, and per-call USD cost attribution. |
| **Quality & budget checks** | **Deterministic guardrails / validators** | `src/shared/arabicValidator.ts`, `src/shared/creative.ts` | Pure-TypeScript validators that enforce age-adaptive image/word budgets (`normalizeVisualBudget`), Arabic *tashkeel* density, script hygiene, and verbatim religious reference matching (triggering at most 1 bounded repair call when needed). |
| **Pedagogy & style directives** | **Skills** *(prompt skills)* | `skills/*/SKILL.md`, `cloud/src/server/core/skillsCompiler.ts` | Bundled writing/pacing skills (e.g., `age-adaptive-writer`, `format-pacer`) plus parent/teacher custom skills compiled server-side via `POST /skills/compile`. |
| **Model benchmarking** | **Eval harness** *(bake-off harness)* | `scripts/bakeoff.mjs` | Reproducible CLI benchmark suite (`npm run bakeoff`) comparing candidate text, full-image, spot-image, and bilingual TTS models on latency, USD cost, schema validity, and Arabic *tashkeel* density. |

---

## 2. End-to-End Generation Pipeline

```mermaid
flowchart LR
  W["Story Wizard (Renderer)"] --> IPC["Electron Main (generator.ts)"]
  IPC --> Plan["1-Pass Story Planner (prompts.ts)"]
  Plan --> GW["Cloud AI Gateway (/generate)"]
  GW --> Norm["Visual Budget Normalizer (creative.ts)"]
  Norm --> Val["Arabic Tashkeel & Reference Validator (arabicValidator.ts)"]
  Val -- "invalid (max 1 retry)" --> GW
  Val -- "valid" --> Save["Save Draft Book (libraryStore.ts)"]
  Save --> First["Cover + Pages 0–1 (firstSpreadReady)"]
  First --> Bg["Background Illustrated Pages (index >= 2)"]
```

1. **Single-Pass Story Plan:** One `story` LLM call produces `{ title, bookTheme, styleBible, pages[] }` with English visual prompts even for Arabic books.
2. **Deterministic Normalization:** `normalizeVisualBudget()` caps generated image counts by age tier (`1-4`, `5-8`, `9+`) and assigns zero-image polymorphic visuals (`reuse-scene`, `typographic`, `ambient`) rendered via the 6 CSS Grid blueprints in `src/renderer/components/BookSheet.tsx` and `src/main/pdf/template.ts`.
3. **Deterministic Arabic Guardrail:** For `language === 'ar'`, `validateArabicPageText()` checks *tashkeel* density (`measureTashkeelDensity`), rejects stray Latin/JSON/markdown leaks, and verifies verbatim quoted references—running at most **1 targeted repair call** on failing pages.
4. **Progressive Delivery:** Text and non-image pages save immediately; the cover and first reading spread (`pages[0..1]`) generate first (`firstSpreadReady: true`), while remaining illustrated pages hot-swap into the reader as they finish.

---

## 3. Cloud Backend & Admin (`cloud/`)

- **Platform:** AWS Amplify Gen 3 (Next.js App Router, serverless PostgreSQL via `@aws-amplifygen3/db-js`, Better Auth session for `/admin/*`).
- **Admin Console:** AWS Cloudscape Design System + `react-hook-form-cloudscape` + `zod` (`cloud/src/components/`).
- **Server-Authoritative Boundaries:** Provider API keys live strictly in server environment variables; installed desktop clients authenticate with hashed bearer tokens (`Authorization: Bearer bb_inst_...`) and are enforced against activation-group capabilities and atomic PostgreSQL daily quotas (`cloud/src/server/db/postgresStore.ts`).
- **Closed-Loop Telemetry & Feedback:** Privacy-safe funnel and crash events (`src/main/cloud/eventQueue.ts`, stripping `BLOCKED_PAYLOAD_KEYS`) plus voluntary end-of-book ratings and per-page issue reports roll up into SQL cost/latency/funnel analytics on `GET /admin/summary`.

---

## 4. What Not to Call Bushi Books

- **Not a foundation model:** Bushi Books routes to third-party models and does not train or host model weights.
- **Not an autonomous agent:** The generation flow is a bounded, deterministic pipeline—not an open-ended tool-calling loop.
- **Keep "harness" scoped to evaluation:** Use **eval harness** (or *bake-off harness*) for `scripts/bakeoff.mjs`; use **generation pipeline** and **AI gateway / model router** for the production runtime.

# Bushi Books v2 — Family & Teacher Pilot MVP Plan

**Status:** Ready for implementation  
**Initial Target:** Two trusted teachers (with Family Mode + Teacher Mode unified in one app)  
**Cloud Region:** AWS Frankfurt (`eu-central-1`) — AWS Amplify Gen 2  
**Purpose:** Evolve Bushi Books into a durable, server-managed app with **Family Mode** and **Teacher Mode**, AI-compiled custom skills, verified Kitab & Sunnah story toggles, and a minimal owner-only Amplify Admin console—without building a heavy school platform.

---

## 1. Product goal

Ship **one unified Bushi Books desktop app** that serves both homes and classrooms cleanly:

- **Family Mode:** Parents manage kid profiles, values/Adhkar toggles, and custom family skills; children create and read illustrated stories.
- **Teacher Mode:** Teachers prepare illustrated stories around a learning goal, save them in a classroom-ready library, and present them full-screen or with read-aloud audio—while still keeping Kids Mode available for students.

Teachers and parents never touch API keys, model IDs, raw prompt files, or developer settings. All "Under the Hood" configuration (models, routing, provider secrets, limits, built-in skills, and curated Adhkar/Hadith packs) moves to a lightweight serverless backend managed through a tiny **owner-only AWS Amplify Admin app**.

---

## 2. MVP boundaries

### Included

- **One unified Electron binary** supporting **Family Mode**, **Teacher Mode**, and the existing **Kids creation experience** (no separate pilot vs. normal builds to maintain).
- **One-time activation codes** issued by the owner (each bound to one installation, tagged as `teacher` or `family`, revocable anytime).
- **Lightweight AWS Amplify Gen 2 backend + tiny Owner Admin UI** (`*.amplifyapp.com`, no custom domain required) deployed in **Frankfurt (`eu-central-1`)**.
- **Server-managed "Under the Hood" (`GET /config`):** model routing, Alibaba API key/endpoints, built-in skills, curated Kitab & Sunnah pack, and per-installation quotas—cached locally in Electron `userData` for durability and offline fallback.
- **AI-compiled custom skills:** Teachers and parents type plain text; a fast server-side LLM call automatically generates a title, scope (`outline` / `story` / `cover`), age bands, language, and concise instruction.
- **Approved research logging of custom skills:** Teacher-created and edited custom skills (raw text, compiled structure, versions, and usage) are emitted to server logs/storage so the owner can study and learn from real classroom needs (teacher consent obtained).
- **Simple story toggles & verified Kitab & Sunnah pack:** Toggles for daily Adhkar/Duas (e.g., دعاء ركوب السيارة، دعاء السفر، دعاء الطعام) and gentle Sahih Hadiths, backed by a curated, verbatim-verified server pack.
- **Server-enforced daily generation limit** (default **10 new books per UTC day** per teacher, adjustable live per installation in the Admin UI).
- **Automatic usage, token/cost, skill, and redacted error telemetry** with local offline retry queue.
- **Reuse existing local library, full-screen reader, read-aloud/TTS, and offline PDF export.**
- **Short Arabic-only PDF teacher guide** (3–5 pages) bundled with the release.

### Explicitly out of scope

Do not build any of the following for this MVP:

- School, district, or multi-school management.
- Class rosters, student accounts, student logins, or cloud book sync across devices.
- Billing, subscriptions, payments, or self-service registration.
- A teacher-facing or parent-facing web portal (the Amplify web UI is **owner-only**).
- A raw `SKILL.md` or system-prompt editor for teachers/parents.
- Live ungraded external MCP calls (e.g., raw Shamela) in the client-side generation critical path.
- A new story reader, audio player, or TTS engine when the current ones can be reused.
- Custom domain setup or multi-region active-active infrastructure.

---

## 3. Main user experience

### 3.1 First launch & activation (One binary)

1. User opens Bushi Books.
2. On a fresh managed install, the app asks for an **activation code** supplied by the owner.
3. The app redeems the code via `POST /activate`, stores the revocable installation credential in Electron `safeStorage` (main process only), and pulls the initial server config (`GET /config`).
4. Activation configures the installation's default workspace (**Teacher Mode** or **Family Mode**) and whether local Dad/API settings are hidden (always hidden for managed installs).
5. The user enters a simple display name (e.g., teacher name or family name) and lands directly in the app.

*Note:* Owner/developer local mode can remain available via a dev/owner activation path without maintaining a second Electron build.

### 3.2 Family Mode vs. Teacher Mode

Both modes share 90% of the same UI and generation engine:

- **Teacher Mode Home:** Two primary actions—**Create a classroom story** and **My classroom books**—plus a one-click switch to **Kids Mode** for students.
- **Family Mode Home:** Familiar kid profile switcher, **Create a story**, **Library**, and a parent-gated **Family Controls** screen (toggles, custom skills, limits view—no API keys or developer settings).

#### Story creation controls (Teacher & Parent friendly)

Keep controls simple with sensible defaults so a story can be created in seconds:

| Control | MVP behaviour |
| --- | --- |
| Learning skill / Custom skills | Pick built-in teaching focuses and/or up to **3** saved custom skills |
| Learning goal | Short optional description of what children should learn or practise |
| Story toggles (Values & Adhkar) | Simple switches: *Include daily Adhkar/Duas*, *Include a Sahih Hadith/lesson*, *Arabic Tashkeel level* |
| Reading level / Age | Target age (1–12) mapping to existing age bands |
| Language & Format | Existing English/Arabic (`en`/`ar`) and `Chapter Book` / `Graphic Novel` |
| Length | Existing page limits (4–25 pages) |
| Characters & Premise | Optional character names, roles, and 1–2 sentence idea |

Generated classroom books are saved in the existing local library with a clear **Classroom** badge so they are easy to filter and present offline.

### 3.3 AI-compiled custom skills (Teachers & Parents)

Teachers and parents should never write YAML or prompt engineering rules:

1. User clicks **Add Skill** and types plain text (e.g., *"Remind kids to say Bismillah before eating and Alhamdulillah after, gently without being preachy"* or *"Practice Arabic letter ب words for 5-year-olds"*).
2. The app calls `POST /skills/compile` on the backend. A single fast, low-cost model call (e.g., `qwen3.8-flash` with structured JSON output) returns:
   - `title`: short, friendly title (Arabic or English matching user input)
   - `appliesTo`: one or more of `outline`, `story`, `cover`
   - `ageBands`: subset of `1-3`, `4-6`, `7-9`, `10-12` (or `all`)
   - `languages`: `ar`, `en`, or both
   - `instruction`: tightened, token-efficient rule (**capped at ≤150 tokens**)
   - `safetyCheck`: flags potential student PII or conflicts with core Muslim kids guardrails
3. The UI shows the compiled title and tags as simple **editable chips** (e.g., `Story` · `Ages 4–6` · `Arabic`) with a lightweight icon/color badge—never raw prompt syntax.
4. Users can edit, toggle on/off, reuse, or delete their custom skills anytime.

**Prompt-cache & token-efficiency guardrails:**
- Preserve deterministic prefix caching (as in `src/main/skills.ts`): always inject **built-in core guardrails and built-in skills first** in deterministic order, and append **user custom skills last**.
- Cap active custom skills per book generation to **max 3** to protect story coherence and token cost.
- Only inject a custom skill into cover generation when `appliesTo` includes `cover`.

**Approved teacher skill logging:**
- Every create, edit, delete, and selection of a custom skill emits a versioned snapshot (original user text, AI-compiled fields, user chip edits, and usage counts) to the backend so the owner can study how teachers shape learning goals and promote the best patterns into built-in skills.
- Remind teachers in the UI not to include student names or personal student data in skill text.

### 3.4 General toggles & verified Kitab & Sunnah (الكتاب والسنة)

Parents and teachers can flip simple switches without writing custom skills:

- **Include authentic daily Adhkar & Duas** (e.g., دعاء ركوب السيارة/الدابة، دعاء السفر، دعاء الطعام، دعاء النوم، دعاء دخول المنزل...)
- **Include a gentle Sahih Hadith / Prophetic lesson**
- **Arabic Tashkeel level** (auto by age / full / light)

**Why curated server pack first (Tier 1) instead of live Shamela MCP:**
- **Religious accuracy (الأمانة العلمية):** Raw Shamela (المكتبة الشاملة) mixes Sahih, Da'if, and Mawdu' narrations plus commentary. Letting an LLM search it live risks quoting weak narrations or altering wording.
- **Speed & durability:** Zero external MCP latency, zero third-party outage risk, tiny token cost, and works with cached offline fallback.

**Tier 1 Implementation (MVP):**
- Maintain a versioned **Verified Kitab & Sunnah JSON pack** on the server (editable in the Amplify Admin UI, delivered via `GET /config`, cached locally).
- Start with ~30–50 daily kids' Adhkar/Duas (*حصن المسلم*) and ~30–50 short, kid-friendly **Sahih Hadiths** (الصحيحين / الأربعين النووية), each entry containing:
  - `id`, `category` (`dua` | `hadith`), `tags` (`travel`, `car`, `food`, `bedtime`, `kindness`, `honesty`, `parents`, ...)
  - `arabic` (exact verified text with *tashkeel*)
  - `english` (accurate kid-friendly translation)
  - `source` (e.g., *رواه البخاري*، *رواه مسلم*، *حصن المسلم*)
  - `ageBands`
- When a toggle is ON, the backend matches the story's premise/genre/tags to 1–2 relevant entries and instructs the model to **quote the exact verbatim text without changing a single word** and include the short source citation.

**Tier 2 (Optional future enhancement, post-pilot):**
- If teachers later request rare topics outside the curated pack, add an optional **server-side** lookup against a **graded** Hadith API/MCP (e.g., Dorar / الموسوعة الحديثية) hard-filtered to `صحيح` / `حسن` only—never raw ungraded MCP calls from the Electron client.

---

## 4. Classroom presentation

Reuse the existing full-screen reader and read-aloud/TTS capability:

- Distraction-free full-screen view with large, readable text and illustrations (LTR & RTL).
- Simple previous/next controls and keyboard navigation.
- Visible play/pause read-aloud/TTS control when available.
- Clear exit back to the classroom library.
- Reopen and present any saved book **100% offline**.

---

## 5. Server architecture & AWS Amplify Gen 2 Admin App

Deploy **one AWS Amplify Gen 2 project** in **Frankfurt (`eu-central-1`)**—close to Jordan/Middle East with Tier-1 AWS service parity, strong DE-CIX peering, and EU geographic separation.

### 5.1 Why one Amplify Gen 2 project
- **Zero domain setup:** Instant HTTPS on `*.amplifyapp.com` for the owner-only Admin UI.
- **Single deployable stack:** Cognito (owner-only admin login) + DynamoDB (installations, quotas, telemetry, skills, config) + Lambda HTTP endpoints (AI proxy, config, activation, skill compiler) + Amplify Hosting.
- **Secrets stay server-side:** Alibaba Token Plan API key stored in AWS Secrets Manager / SSM Parameter Store—never shipped in Electron or committed to git.

### 5.2 Owner-only Admin UI ("Under the Hood" moved to server)

Keep the Amplify Admin app strictly **owner-only** and minimal—**4 tabs, 1 page**:

1. **Installations & Limits:** Generate/revoke activation codes, choose mode (`teacher` / `family`), override daily book/image/TTS limits per installation, see last active timestamp & app version.
2. **Usage & Tokens:** Per-installation books generated (today & total), success vs. failure counts, token usage & estimated cost by model, presentation/TTS counts, and teacher custom skill log viewer + JSON/CSV export.
3. **Models & Routing:** Update Alibaba endpoint/key reference and live task routing (`outline`, `story`, `cover`, `pages`, `tts`, `skillCompile`) without shipping a new Electron build.
4. **Built-in Skills & Curated Pack:** Edit built-in `SKILL.md` rules and add/edit entries in the Verified Kitab & Sunnah pack; publishing bumps `configVersion`.

### 5.3 Minimal Backend API surface

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `POST /activate` | One-time code | Redeem code, bind installation, return revocable token + mode |
| `GET /config` | Installation token | Return versioned (ETag) model hints, built-in skills, curated Adhkar/Hadith pack, and current quota |
| `POST /generate` | Installation token | Authorize, enforce daily quota, inject server-side routing/secrets, proxy to Alibaba, log token usage |
| `POST /skills/compile` | Installation token | Compile plain-text custom skill into structured JSON + log skill snapshot |
| `POST /events` | Installation token | Receive batched, deduplicated telemetry, skill activity, and redacted error events |
| `Admin APIs` | Cognito (Owner) | Power the 4-tab Amplify Admin UI + export |

### 5.4 Security & durability rules
- Store only SHA-256 hashes of activation codes and installation tokens in DynamoDB.
- Electron stores its installation token via `safeStorage` in the main process only (never exposed to renderer).
- Backend enforces a fixed allowlist of task types and model names; clients never supply arbitrary upstream URLs or models.
- Electron caches `GET /config` locally in `userData` so offline reading and graceful degradation always work.

---

## 6. Daily generation limits

Enforced authoritatively on the server:

- Default **10 new book generations per UTC calendar day** per teacher installation (configurable per installation in Admin UI).
- Both Teacher Mode and Kids Mode on an activated installation share that installation's quota.
- Slot is reserved on new-book start; **retrying or resuming the same partially generated book (`bookId`) does not consume another slot**.
- Simple, configurable server-side rate limits on secondary cost operations (image regeneration, TTS, `POST /skills/compile`).
- Server returns remaining count and reset time for friendly UI display (e.g., *"You have used 7 of 10 books today"*).

---

## 7. Automatic telemetry, skill learning logs & privacy

Send events asynchronously via a bounded local offline queue in `userData` with unique `eventId` deduplication and backoff. Telemetry must never block story creation or reading.

### Events recorded
- App opened, activation/config sync, and mode selected (`family` / `teacher` / `kids`).
- Book generation started, completed, failed, or resumed (format, language, age band, page count, active toggles).
- AI task metadata: task type, model, provider request ID, duration, input/output tokens, estimated cost (only when pricing is known).
- Presentation started/ended and read-aloud/TTS started/ended.
- **Custom skills (approved by pilot teachers):** skill created, edited, deleted, compiled output, raw teacher text, chip edits, and which skills were selected for books.
- Quota rejections and redacted app/generation errors.

### Data never collected
- Full generated story text, illustrations, or PDFs.
- Voice recordings.
- Child names, child profile details, or student PII.
- API keys, activation codes, tokens, or raw provider headers.
- Unredacted filesystem paths.

---

## 8. Debugging & offline reliability

- Structured, redacted local diagnostics always enabled; friendly error messages + retry button in UI (never raw stack traces).
- Saved books remain readable, presentable, and exportable to PDF **100% offline**.
- Incremental page-by-page disk saves preserved so crashes/restarts never lose finished pages.
- If offline, clearly explain that new book generation needs internet while keeping the local library and reader fully usable.

---

## 9. Arabic teacher guide

Bundle a practical, visual **3–5 page Arabic-only PDF** (`docs/teacher-guide-ar.pdf`) covering:

1. Opening Bushi Books and entering the activation code.
2. Switching between Teacher Mode and Kids Mode.
3. Creating a classroom story, using Adhkar/Hadith toggles, and adding a plain-text custom skill.
4. Saving, finding, and presenting classroom books full-screen with read-aloud audio.
5. Understanding the daily 10-book allowance and basic troubleshooting / owner contact.

---

## 10. Implementation sequence

Build in small, verifiable vertical slices without breaking the existing app:

### Milestone 1: AWS Amplify Gen 2 backend & secure proxy (`eu-central-1`)
- [ ] Initialize the Amplify Gen 2 project in `eu-central-1` (Cognito owner auth, DynamoDB tables, Lambda HTTP endpoints, Secrets Manager for Alibaba key).
- [ ] Implement `POST /activate`, `GET /config` (with ETag), `POST /generate` (Alibaba proxy + token logging + 10-book UTC daily quota + resume idempotency), and `POST /events`.
- [ ] Build the minimal 4-tab Owner Admin UI on Amplify Hosting (`*.amplifyapp.com`).
- [ ] Wire Electron main process to activation (`safeStorage`), cached `GET /config`, and server-proxied generation; hide local Dad/API UI on managed installs.

**Exit check:** A fresh install activates with a one-time code, generates a book with zero secrets in the Electron bundle, enforces the 11th-book limit on the server, and shows token usage in the Amplify Admin UI.

### Milestone 2: Unified Family/Teacher Modes, AI custom skills & Kitab/Sunnah toggles
- [ ] Unify **Family Mode** and **Teacher Mode** (plus Kids Mode) in one Electron binary.
- [ ] Add Teacher Mode home, classroom book badge, and simplified creation form.
- [ ] Implement `POST /skills/compile` and the plain-text custom skill UI with editable chips, prompt-cache-safe ordering, and server-side skill logging.
- [ ] Seed the **Verified Kitab & Sunnah pack** (daily Adhkar/Duas + short Sahih Hadiths) in the server config and wire the story toggles with verbatim-quote instructions.

**Exit check:** A non-technical teacher creates a story with a plain-text custom skill and the Adhkar toggle ON; the story quotes the exact verified Dua, and the owner can see the teacher's skill and usage in the Admin UI.

### Milestone 3: Presentation polish, telemetry queue & offline resilience
- [ ] Polish full-screen presentation and expose existing read-aloud/TTS controls cleanly.
- [ ] Add local offline event queue with retry, deduplication, and secret/PII redaction.
- [ ] Verify offline reading, cached config fallback, app restart mid-generation recovery, and live model/skill updates from the Amplify Admin UI.

**Exit check:** Updating a model route or built-in skill in the Amplify Admin UI takes effect in Electron without an app update; saved books present cleanly with Wi-Fi turned off.

### Milestone 4: Package & launch two-teacher pilot
- [ ] Write and bundle the Arabic-only PDF teacher guide (`docs/teacher-guide-ar.pdf`).
- [ ] Issue two teacher activation codes from the Amplify Admin UI.
- [ ] Test fresh installs on target OSes, quota boundaries, revocation, secret absence, and error recovery.
- [ ] Distribute to the two teachers and review usage, token spend, and custom skills in the Admin UI.

**Exit check:** Both teachers independently activate, create, save, and present stories; the owner has full live visibility and control from `*.amplifyapp.com`.

---

## 11. Implementation guardrails

1. Reuse existing generation, skill filtering (`src/main/skills.ts`), local storage, reader, TTS, and PDF code before replacing anything.
2. Keep one Electron build—never fork into separate pilot and family codebases.
3. Keep the Amplify Admin UI strictly owner-only and minimal (4 tabs, no extra dashboards).
4. Never commit API keys, AWS account secrets, activation codes, or real student data to git.
5. Never alter or invent Hadith/Dua wording—always inject verified verbatim entries from the curated pack.
6. Add tests for activation, quota/resume idempotency, `skills/compile` schema & cache-safe ordering, event deduplication, and secret redaction.

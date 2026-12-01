# Bushi Books — Unified MVP Product & Architecture Plan

**Status:** Product direction agreed; implementation tasks pending  
**Target:** One unified Bushi Books experience for families and classrooms  
**Current delivery:** Local-first Electron application with server-managed AI capabilities  
**Cloud:** AWS Amplify Gen 2, Frankfurt (`eu-central-1`)  
**Owner-facing operations:** Private Admin console

---

## 1. Product direction

Bushi Books should feel like a children's digital bookshelf and storytelling application, not an application with separate Parent, Teacher, and Kids workspaces.

The MVP has **one application and two access levels**:

1. **Read-only:** Anyone can open Bushi Books, browse pre-built stories, read available books, and change basic appearance preferences. No AI-powered actions are available.
2. **Activated:** An installation with a valid activation can use the AI capabilities enabled by the backend, including story generation, illustration generation/regeneration, and AI read-aloud.

Parent and teacher are not separate MVP roles. The interface uses neutral language and does not ask people to identify themselves as a parent or teacher.

The future adult-facing role is called **Guide** in English and **المُرْشِد** in Arabic. This is a future product concept, not an MVP mode. **Admin** refers to the Bushi Books operator who manages activations, AI configuration, limits, and developer access through the private backend admin console.

### Product principles

- One application shell, one home experience, one library experience.
- Let people explore the starter library before asking them to activate.
- Require activation only when a user requests an AI-powered capability.
- Keep the child's reading experience simple; keep operational controls on the backend.
- The backend is authoritative for capabilities, model routing, secrets, quotas, and safety limits.
- Preserve offline access to books already stored on the device.
- Do not introduce accounts, subscriptions, cloud book synchronization, classroom rosters, or remote family controls in this MVP.

---

## 2. Product terminology

Use these terms consistently in product plans, UI copy, telemetry, and future architecture:

| Concept | English | Arabic | MVP usage |
| --- | --- | --- | --- |
| Young reader | Child | الطفل | Existing local child profiles may remain as local reading/author profiles. Not an account. |
| Supervising adult | Guide | المُرْشِد | Reserved for the future parent/teacher account and oversight role. Do not create a Guide Mode now. |
| Platform operator | Admin | المسؤول / مسؤول النظام | Owner/operator of the private backend administration experience. |
| No AI entitlement | Read-only | للقراءة فقط | The default state before activation, and the fallback after revocation/expiry. |
| Valid entitlement | Activated | مُفعّل | Allows only the capabilities granted by the server. |

Use **المُرْشِد** rather than **المشرف** for the future Guide role. It better conveys a supportive adult who guides a child, rather than an administrative supervisor.

Avoid user-facing labels such as Teacher Mode, Family Mode, Kids Mode, classroom workspace, or parent workspace in the MVP. Existing server records and local preferences may contain legacy values; handle those through compatibility logic rather than keeping those concepts in the new UI.

---

## 3. Access model and capability matrix

Access is an entitlement state, not a persona or workspace choice.

| Capability | Read-only | Activated |
| --- | --- | --- |
| Open the application | Yes | Yes |
| Browse built-in / pre-built stories | Yes | Yes |
| Read available books | Yes | Yes |
| Read locally saved books | Yes | Yes |
| Change application language | Yes | Yes |
| Change application theme | Yes | Yes |
| Change reading font size and reader appearance | Yes | Yes |
| Create a story with AI | Activation required | If enabled by server |
| Generate or regenerate AI illustrations | Activation required | If enabled by server |
| Play AI read-aloud / TTS | Activation required | If enabled by server |
| Preview an AI storyteller voice | Activation required | If enabled by server |
| Export an existing book to PDF | Yes; local operation | Yes |
| Change model, endpoint, provider credentials, or safety policy | No | No |
| View detailed developer diagnostics | No | Only when enabled by Admin |

**AI capability gates must be enforced twice:** the renderer should present a clear activation prompt, and the main process/backend must reject unauthorized operations. Hiding or disabling a button is not a security boundary.

The backend should return an explicit capability set with the current configuration, rather than requiring the renderer to infer permissions from a legacy `teacher` or `family` mode.

Suggested capability names (final naming may follow the existing shared type conventions):

- `canGenerateStories`
- `canGenerateImages`
- `canRegenerateImages`
- `canUseReadAloud`
- `canPreviewVoices`
- `developerModeEnabled`

PDF export, browsing, reading, theme, and language are local capabilities and should not consume AI quota.

### Read-only and revoked behavior

- A fresh install opens directly into the unified experience; it does not require activation.
- A user who requests a protected action is prompted to activate.
- An expired, revoked, or invalid activation returns the app to read-only access.
- Existing local books remain accessible after expiry or revocation.
- The app must not delete local books or profiles as a consequence of activation state.
- When offline, cached configuration may support display and local reading, but an AI operation must not be treated as successful or bypass the backend. AI operations require a reachable authorized service.

---

## 4. Unified application experience

### 4.1 Home and navigation

Replace the Teacher-specific home screen and mode picker with one neutral landing experience.

Recommended home structure:

1. **Welcome:** "Welcome to Bushi Books" when no activated display name exists; "Welcome back, {displayName}" when one is available.
2. **Explore Stories:** Browse the pre-built story collection.
3. **Create a Story:** A visible primary action. In read-only mode, selecting it opens the activation flow rather than the story wizard.
4. **My Books / Library:** Open books saved locally on this device.

The home screen may adapt its greeting based on the activated display name, but it must not branch into teacher and family dashboards.

Remove these MVP concepts from navigation and screens:

- Welcome back, Teacher.
- Create a classroom story.
- My classroom books.
- Switch to Kids Mode.
- Family Mode / Teacher Mode selection and switcher.
- Separate family and classroom dashboards.

The existing local child profiles can remain for selecting a story author, age, or local library scope. They are local profiles only; they do not represent login identities, cloud accounts, or remotely managed students.

### 4.2 Library and starter collection

- Make bundled/pre-built books browseable without activation.
- Keep reading of bundled and locally saved books available without activation.
- Keep the existing local library and offline persistence model.
- Remove classroom-only filtering and classroom-specific presentation from the MVP navigation.
- Keep search, favorites, profiles, and PDF export where they remain useful to a single unified library.
- Preserve adult protection for destructive operations where the existing local PIN flow is still needed; do not expose infrastructure or AI configuration through that flow.

### 4.3 Activation prompts

Do not interrupt first launch with an activation screen.

When a read-only user selects an AI-powered action (Create Story, AI illustration regeneration, Read Aloud, or AI voice preview):

1. Show a friendly explanation that the feature requires activation.
2. Offer **Activate Bushi Books** and a clear way to return to reading.
3. Open the activation form.
4. After successful activation, return the user to the requested action when practical. At minimum, return to the relevant screen with a clear next step.

If an activation is revoked or expires, show the reason without blocking the local library. A new valid code can restore the activated state.

### 4.4 Activation screen

The activation form contains only:

- **Display name** — required.
- **Activation code** — required.
- Activate button.
- Language switch, if needed for accessibility.

Remove the editable Cloud Server URL and its advanced disclosure entirely. The API base URL is an application deployment/build configuration, not a user preference.

The display name is a friendly installation label used for greeting and operational visibility. It is **not** an account, password, proof of identity, or child profile. Validate and length-limit it, trim whitespace, and avoid requesting children's names or other student personal information.

Remove the Family Mode escape route and the production local developer bypass. Developer/test activation must be provided through a controlled development or owner path that is not exposed as a production user action.

---

## 5. Settings and reading preferences

Keep settings short and user-oriented. No model/provider configuration should be visible to normal users.

### 5.1 MVP settings

| Section | MVP behavior |
| --- | --- |
| Appearance & Language | Keep. User may change application theme and interface language in both access states. |
| Safety & Limits | Keep. Show the active safety/usage policy and current allowance/usage. Values are controlled by the backend and are not editable by the user. |
| Reading Preferences | Keep Storyteller Voice and Reading Speed. Prefer controls in the reader, with optional defaults in settings. |
| Updates & About | Keep current update flow and app version. |
| Developer Mode | Show only when explicitly enabled for the activation by Admin. |
| API & Endpoints | Remove from the user interface. |
| Under the Hood / Runtime & Diagnostics | Remove from normal settings. Detailed diagnostics belong in gated Developer Mode and the backend Admin console. |

The Safety & Limits screen must not expose local provider credentials, endpoint URLs, model IDs, arbitrary prompt/skill editing, or backend policy mutation. It is a transparency screen, not an administration screen.

Keep basic, redacted error logging enabled for every installation. Removing the Under the Hood screen must not remove operational observability.

### 5.2 Storyteller Voice and Reading Speed

Keep both controls because they improve the reading experience without creating separate personas.

- Make voice selection accessible from the reader's playback controls.
- Make reading speed accessible while a story is playing and in Full Screen Reading Mode.
- Reuse the speed presets already supported by the application/provider; do not invent unsupported playback rates.
- Persist the user's last selected voice and speed as local reading preferences.
- Apply a voice/speed change to the next audio segment or restart playback at a predictable boundary. Avoid corrupting the current playback queue.
- Require activation for AI voice preview and TTS generation.
- Do not make voice/speed controls available as API/provider configuration.

The current `ApiTab` contains TTS configuration alongside provider settings. Separate user-friendly reading preferences from provider/model/endpoint settings before removing that tab.

---

## 6. Backend authority and API direction

The existing Amplify backend and Electron cloud client are the foundation. This effort should extend them; it should not create a second backend or expose API configuration to the renderer.

### Backend owns

- Provider API keys and upstream endpoints.
- Model catalog and task-to-model routing.
- AI capability entitlements.
- Generation, image, and TTS quotas.
- Maximum page count and other safety limits.
- Built-in skills and curated content packs.
- Activation codes, activation groups, installation credentials, and revocation.
- Developer Mode entitlement.
- Usage and redacted operational telemetry.

### Electron owns

- Local books, covers, illustrations, and local reading state.
- Local child/author profiles, if retained.
- Theme and interface language.
- Reader appearance and local voice/speed preferences.
- Secure storage of the per-installation credential through Electron `safeStorage` in the main process only.
- Offline reading and the bounded telemetry retry queue.

### API changes

Keep existing API operations where they already fit. The important changes are to the request contracts and server-side enforcement:

| API | Required behavior |
| --- | --- |
| `POST /activate` | Accept activation code, required display name, and installation metadata. Register a new installation under the code's activation group and issue a unique per-installation credential. |
| `GET /config` | Return versioned config, capabilities, policy/limits, voice catalog/options, quota state, and Developer Mode entitlement. Preserve ETag/cached-config behavior. |
| `POST /generate` | Authorize every AI task (outline, story, cover/page image, image regeneration, TTS or existing equivalent task types), enforce capability and quota before proxying. |
| `POST /events` | Continue accepting bounded, deduplicated, redacted telemetry. |
| Admin APIs | Create/rotate/revoke activation codes and groups, manage entitlements, change limits/routing, and enable Developer Mode. |

Keep `/skills/compile` only if the current product still needs it for the pilot. Custom Skills should not be a prominent part of this unified MVP. If deferred, remove its user-facing workflow and do not spend MVP work polishing the skill compiler or teacher-specific skill logs. Do not remove backend functionality until checking for dependencies and existing deployments.

The client must not choose arbitrary models, providers, or upstream URLs. The server validates a fixed allowlist of task types and executes provider calls using secrets that never ship in the Electron package.

---

## 7. Multi-device activation for the MVP

Allow an activation code to be used on **unlimited devices** for the initial MVP. This is device access, not account login or cloud synchronization.

### Recommended model

- An activation code belongs to an `activationGroupId`.
- A code can register multiple installations until the code/group is revoked or rotated by Admin.
- Every device receives a unique installation ID and unique revocable credential.
- Each installation has its own display name and last-active/app-version metadata.
- All installations linked to one activation group share the entitlement and aggregate usage allowance.
- Admin can inspect and revoke one installation or the entire activation group.
- No device-count limit is enforced in the initial MVP.

Use a group-level allowance rather than multiplying the daily allowance by the number of devices. This protects cost while allowing the same family/classroom activation to be used on multiple devices.

Unlimited devices does not imply:

- Cloud-synced books.
- Shared profiles or reading progress.
- Remote screen control.
- Parent/teacher dashboards.
- Student accounts or classroom rosters.

Each installation keeps its own local library. Use rate limits, activation-code redemption throttling, credential rotation/revocation, and group-level quotas to prevent abuse without imposing an arbitrary device cap.

### Compatibility

Existing pilot installations and codes may use the current teacher/family mode fields and single-use activation assumptions. Do not invalidate already activated pilot installations solely because the UI is changing.

- Map existing valid installations to the new generic activated entitlement.
- Ignore legacy mode values in the new renderer.
- Preserve existing credentials unless security requires rotation.
- Provide a safe migration/compatibility path for existing codes and installation records.
- Test revocation, reactivation, and multiple devices before changing the owner Admin workflow.

---

## 8. Developer Mode

Rename Debug Mode to **Developer Mode** in user-facing copy and technical configuration.

- Developer Mode is disabled by default.
- Admin controls `developerModeEnabled` per activation group or installation.
- The Electron client receives this entitlement through server-managed config.
- When disabled, the Developer Mode entry is not shown.
- When enabled, it exposes selected technical diagnostics and export tools, not API secrets or arbitrary endpoint/model configuration.
- The backend still redacts tokens, activation codes, provider secrets, child names, and sensitive local paths.
- Basic error and health telemetry remains enabled regardless of Developer Mode.

Do not implement email-based enablement in the MVP. The private Admin console is the control plane. Email-based approval can be evaluated later if it becomes operationally useful.

---

## 9. Privacy, safety, and telemetry

Continue the existing privacy boundaries. Server-managed AI does not mean that all user content should be uploaded for analytics.

### Allowed operational telemetry

- App opened, activation/config sync, app version, OS, and installation ID.
- Activation-group reference and redacted display label where operationally necessary.
- Generation/TTS/illustration task type, model identifier, duration, status, token counts, estimated cost when known.
- Usage/quota counters and quota rejections.
- Redacted errors and retry outcomes.
- Developer Mode enablement state.

### Do not collect for telemetry

- Full generated story text.
- Full prompts or arbitrary user story ideas.
- Illustrations, PDFs, or book files.
- Voice recordings or transcripts.
- Child names, dates of birth, profile details, or student PII.
- API keys, activation codes, installation bearer tokens, or raw provider headers.
- Unredacted filesystem paths.

Safety rules and usage limits must be enforced by the backend. The UI may display them but cannot relax them. Cached policy supports display/offline reading; it must never override server-side enforcement for a new AI request.

---

## 10. Future product direction — Guide accounts

The Guide concept is intentionally deferred. When introduced, it should become an account/workspace relationship rather than another application mode.

### Future terminology

- **Child (الطفل):** The young reader and owner of a child profile.
- **Guide (المُرْشِد):** A parent or teacher who supervises one or more child/student profiles.
- **Admin (المسؤول):** Bushi Books operator managing the service.

### Future family/classroom capabilities

- A Guide creates a family or classroom workspace.
- The Guide creates child/student profiles and assigns simple PINs or profile access.
- Children use their own profiles across supported devices.
- Guides can see books and reading activity according to clear permissions.
- Children can submit books for sharing.
- Shared books follow an approval workflow: **Private → Request to Share → Guide Approval → Family/Classroom Library**.
- The Guide can manage limits, permissions, and device access.
- Subscription/billing and remote management are introduced only when there is a real need.

### Explicitly out of scope for this MVP

- Parent/Teacher/Guide accounts or sign-in.
- Subscription or payment integration.
- Student accounts, class rosters, school/district structures.
- Remote device management.
- Cloud library synchronization or cross-device reading progress.
- Child-to-child sharing and Guide approval workflows.
- iPad/native mobile application.
- Email-based Developer Mode approval.

Keep identifiers and activation-group boundaries clean enough to support this future model, but do not prematurely implement its database, UI, or permissions system.

---

## 11. MVP acceptance criteria

The unified MVP is ready when all of the following are true:

1. A fresh install opens directly into the same neutral experience without a Parent/Teacher/Kids mode picker.
2. A user can browse pre-built stories and read bundled/local books without activation.
3. Theme and interface language can be changed without activation.
4. Create Story, AI image generation/regeneration, Read Aloud, and AI voice preview prompt for activation when the installation is not activated.
5. Activation requires both a display name and a valid activation code.
6. The activation form does not expose a Cloud Server URL, provider endpoint, or local developer bypass.
7. A valid activation unlocks only capabilities returned by the backend.
8. Unauthorized AI operations are rejected in the main process/backend even when a caller bypasses the renderer.
9. Existing local books remain available after activation revocation or expiry.
10. One activation code can activate multiple devices; each receives a distinct installation credential.
11. Usage limits are shared at the activation-group level and enforced server-side.
12. Voice and reading-speed preferences can be changed while reading and in full-screen reading mode.
13. Safety & Limits remains visible but policy values are controlled by the backend.
14. API & Endpoints and Under the Hood are absent from normal settings.
15. Developer Mode appears only when enabled by Admin for the relevant activation.
16. Basic redacted diagnostics and telemetry work with Developer Mode disabled.
17. Arabic and English layouts, including RTL, remain correct.
18. Offline reading and local PDF export continue to work.
19. Existing pilot activations and local data survive the migration.
20. Typecheck, lint, tests, production build, and packaged smoke tests pass.

---

## 12. Implementation order

Build this in small vertical slices:

1. Audit current activation, workspace-mode, cloud entitlement, quota, settings, and TTS behavior. Record compatibility requirements before changing types.
2. Introduce the generic access/capability contract and migrate legacy mode state.
3. Build the unified landing screen and public starter-library flow.
4. Replace activation with the minimal required display-name + code flow.
5. Implement reusable activation-group codes and unique per-device credentials.
6. Enforce every AI capability and quota server-side and in the Electron main process.
7. Simplify settings and move voice/speed preferences into the reader.
8. Add Admin-controlled Developer Mode.
9. Verify migration, multi-device quotas, revocation, privacy, Arabic/RTL, offline reading, and release packaging.

Avoid combining a broad UI rewrite, activation data migration, and provider/backend changes in one large task. Each slice must have explicit tests and a reversible migration strategy.

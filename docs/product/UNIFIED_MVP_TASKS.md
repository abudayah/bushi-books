# Bushi Books — Unified MVP Implementation Tasks

This task breakdown implements [the Unified MVP Product & Architecture Plan](UNIFIED_MVP_PLAN.md).

The new direction replaces Family Mode, Teacher Mode, and Kids Mode with one application and two access levels: **Read-only** and **Activated**. The future adult role is **Guide (المُرْشِد)**; **Admin (المسؤول)** remains the Bushi Books operator in the private backend console.

## Delivery rules

- Keep tasks small enough to review independently.
- Read the current implementation before editing; paths listed below are starting points, not permission to assume the code still matches the old plan.
- Prefer existing services and contracts over parallel abstractions.
- Do not change production activation or quota semantics without compatibility tests.
- Never rely on renderer-only feature hiding for authorization.
- Do not collect story contents, child profile details, transcripts, or voice recordings in telemetry.
- Do not introduce accounts, billing, cloud library sync, rosters, or remote parent/teacher controls in this milestone.

### Model tiers

- **Tier 1 — UI/docs/simple tests:** Copy, layout, translations, simple component changes, deterministic tests.
- **Tier 2 — application architecture:** Shared types, Electron IPC, local migration, cloud client, reader/TTS integration.
- **Tier 3 — security/backend/release:** Activation groups, credential lifecycle, quotas, server authorization, live migration and security review.

---

## Existing foundation to preserve

The repository already contains a substantial backend and managed-client foundation. Verify current branch behavior before reimplementing any of it.

- [x] Amplify Gen 2 project scaffold and owner-only Admin application in `cloud/`.
- [x] Backend core modules for configuration, provider routing, activation, storage, and usage.
- [x] Electron cloud client, cached configuration, installation credential storage, and event queue.
- [x] AI provider proxy for activated installations.
- [x] Existing activation screen and activation status flow.
- [x] Existing local library, pre-built books, reader, full-screen reader, and PDF export.
- [x] Existing Storyteller Voice / TTS implementation and speed/tone presets.
- [x] English and Arabic translations and RTL support.
- [ ] New unified access model, reusable activation groups, simplified settings, and product cleanup — this task list covers the remaining work.

**Important:** The previous T7 implementation created Family/Teacher/Kids mode navigation. That implementation is no longer the desired product outcome. Reuse any working activation/backend pieces, but replace the mode-oriented product behavior as described below.

---

## Milestone 0 — Audit and compatibility baseline

### T0 — Audit existing access, activation, and settings contracts

**Tier:** 2  
**Goal:** Establish the current behavior and identify compatibility constraints before changing the data model.

**Inspect:**
- `src/renderer/App.tsx`
- `src/renderer/state/AppContext.tsx`
- `src/renderer/screens/ModeSelectScreen.tsx`
- `src/renderer/screens/TeacherHomeScreen.tsx`
- `src/renderer/screens/ActivationScreen.tsx`
- `src/renderer/screens/DadSettings.tsx`
- `src/renderer/screens/settings/ApiTab.tsx`
- `src/renderer/screens/settings/LimitsTab.tsx`
- `src/renderer/screens/settings/RuntimeTab.tsx`
- `src/renderer/screens/ReaderScreen.tsx`
- `src/renderer/screens/FullScreenReader.tsx`
- `src/main/ipc.ts`
- `src/main/cloud/`
- `src/main/ai/` (including "Tell Bushi" voice transcription / Gemini STT integration)
- `src/shared/types.ts`
- `cloud/amplify/functions/api/handler.ts`
- `cloud/amplify/functions/api/core/{types,store,defaults,provider}.ts`
- `cloud/src/App.tsx`

**Work:**
1. Trace startup routing for fresh, family, teacher, kids, activated, revoked, and local-dev installations.
2. List every renderer action that can invoke an AI/provider operation, including retries, regeneration, previews, TTS, and **"Tell Bushi" voice transcription (STT)**.
3. Confirm where each operation is authorized today: renderer, IPC/main process, backend, or more than one—specifically verifying whether voice transcription currently calls Google Gemini directly from the client or through the backend.
4. Trace activation-code storage and determine whether codes are currently one-time, installation-bound, expiring, or revocable.
5. Trace quota keys and determine whether current usage is per installation, activation code, or another identifier.
6. Identify all legacy `workspaceMode`, `modeChosen`, `teacher`, `family`, `kids`, local API key, local Dad PIN, and local developer-bypass dependencies.
7. Confirm where TTS voice and speed preferences are stored and how they reach the playback client.
8. Document existing tests and add missing baseline tests before refactoring.

**Deliverables:**
- Short compatibility note in the PR description or task notes.
- Inventory of all protected AI operations (including STT) and their backend task types.
- Explicit migration decision for existing activations, local settings, and the local PIN.

**Acceptance:**
- No production behavior changes in this task.
- Baseline `npm run typecheck`, `npm run lint`, `npm test`, and relevant cloud tests are recorded.
- No activation, STT, or quota assumptions remain unverified.

---

## Milestone 1 — One application, one access model

### T1 — Introduce generic access state and capability contract

**Tier:** 2  
**Likely files:**
- `src/shared/types.ts`
- `src/renderer/state/AppContext.tsx`
- `src/main/cloud/cloudClient.ts` and related cloud config/cache modules
- `cloud/amplify/functions/api/core/types.ts`
- `cloud/amplify/functions/api/core/defaults.ts`
- Existing config/activation tests

**Work:**
1. Define a generic access state such as `read-only` / `activated`; represent revoked/expired as read-only with a reason rather than a separate workspace.
2. Track network/connectivity status separately from activation state so an activated installation that is offline is never misclassified as `read-only` / unactivated in the UI.
3. Add an explicit server-provided capabilities object. Include story generation, voice transcription (`canTranscribeVoice`), image generation/regeneration, read-aloud, voice preview, and Developer Mode.
4. Ensure capability state is derived from validated server config and activation status; do not infer it from teacher/family mode.
5. Keep UI language, app theme, local book access, and local profile state independent of activation.
6. Remove new-code dependencies on `workspaceMode`, `modeChosen`, and classroom-only flags. Preserve a compatibility adapter while old persisted preferences may exist.
7. Migrate legacy teacher/family/kids preferences to the same unified home. Do not let an old local mode choice block startup.
8. Keep cached config versioning and ETag behavior. A stale cached capability must not authorize a new billable AI operation.
9. Keep installation credentials in Electron main-process secure storage only.

**Tests:**
- Fresh install defaults to read-only.
- Existing teacher/family installations resolve to the same activated state when their credential is valid.
- Revoked/expired installations resolve to read-only and retain local data.
- Offline activated installation retains `activated` state while failing closed on AI actions.
- Missing or stale capability config fails closed for AI actions.
- Theme/language preferences survive access-state migration.

**Acceptance:**
- One generic capability contract is available to renderer and main process.
- Existing activations are not invalidated.
- Typecheck and tests pass.

### T2 — Replace Teacher/Family/Kids navigation with bookshelf-first unified home

**Tier:** 1–2  
**Likely files:**
- `src/renderer/App.tsx`
- `src/renderer/screens/LibraryScreen.tsx` (evolving into the unified bookshelf home)
- `src/renderer/screens/TeacherHomeScreen.tsx`
- `src/renderer/screens/ModeSelectScreen.tsx`
- `src/renderer/i18n/en.ts`
- `src/renderer/i18n/ar.ts`

**Work:**
1. Remove the first-launch Parent/Teacher mode picker.
2. Remove Teacher Mode and Family Mode home routing, the Kids Mode switch, and the settings mode switcher.
3. Make the **Bookshelf itself** the single neutral home screen for all installations (avoiding an extra landing-page click before seeing stories).
4. Add a compact welcome header: "Welcome to Bushi Books" before an activation display name exists and "Welcome back, {displayName}" after activation.
5. Keep `+ Make a new book` as a primary card/action on the bookshelf, alongside a simple collection filter (**All**, **Starter Stories**, **My Books**), search, and favorites.
6. Keep `+ Make a new book` visible in read-only mode, but route it through the activation prompt before opening the wizard.
7. Remove teacher-only copy, classroom cards, classroom-only library filters, and mode-specific empty states.
8. Preserve useful local child profiles for author/age selection and local library filtering; do not present them as login accounts.
9. Keep bundled/pre-built stories and saved local books immediately reachable on the bookshelf home.
10. Ensure header navigation always returns to the same unified bookshelf home.

**Tests:**
- Fresh install reaches unified bookshelf home with no mode picker.
- Teacher/family legacy preferences do not change the landing screen.
- Read-only user can filter, open, and read a bundled book.
- `+ Make a new book` opens activation, not the wizard, when read-only.
- Arabic copy and RTL layout are verified.

**Acceptance:**
- No user-visible Parent Mode, Teacher Mode, Family Mode, Kids Mode, or classroom home remains.
- Existing books, search, favorites, local profiles, and reading remain functional.

### T3 — Implement the minimal activation prompt, form, and offline notice

**Tier:** 1–2  
**Likely files:**
- `src/renderer/screens/ActivationScreen.tsx`
- New reusable activation-required / offline-notice modal component
- `src/renderer/App.tsx`
- `src/renderer/i18n/en.ts`
- `src/renderer/i18n/ar.ts`

**Work:**
1. Do not show activation on first launch.
2. Build a small reusable prompt explaining that the requested AI feature requires activation (for read-only/revoked users), and a distinct *"Offline — connect to the internet to use AI features"* notice when an already-activated user triggers an AI action offline.
3. The activation prompt must offer Activate and a clear way back to the book/bookshelf.
4. Activation form fields are exactly: required Display name and required Activation code.
5. Trim and validate both values; enforce a reasonable display-name length and safe character handling.
6. Remove the editable Cloud Server URL, URL toggle, and advanced server disclosure.
7. Remove Family Mode escape links and the production local developer bypass.
8. Display name is an installation label/greeting, not an account identity or child name.
9. After activation, return to the action the user originally requested where practical.
10. Show clear errors for invalid, paused, revoked, expired, network-unavailable, or already-active states without exposing raw backend details.
11. Keep the language switch available so an unactivated user can read the form.
12. A revoked user must still be able to browse local books and retry activation with a valid code.

**Tests:**
- Empty display name is rejected.
- Empty activation code is rejected.
- Cloud Server URL is not rendered or submitted.
- Invalid or paused code does not partially activate the app.
- Offline activated user sees an offline notice, not an activation prompt.
- User can cancel and return to reading.
- Successful activation refreshes capabilities and display name.
- Local developer bypass is absent from production UI.

**Acceptance:**
- Activation is only encountered when a protected action is requested while unactivated/revoked.
- The form contains no endpoint or persona selection.

---

## Milestone 2 — Reusable multi-device activation and server enforcement

### T4 — Add activation groups, reusable codes, pause lever, and Admin hierarchy

**Tier:** 3  
**Likely files:**
- `cloud/amplify/functions/api/core/types.ts`
- `cloud/amplify/functions/api/core/store.ts`
- `cloud/amplify/functions/api/core/crypto.ts`
- `cloud/amplify/functions/api/handler.ts`
- `src/main/cloud/cloudClient.ts`
- Cloud backend tests and migration utilities
- Owner Admin UI in `cloud/src/App.tsx`

**Work:**
1. Introduce an `activationGroupId` or equivalent stable entitlement owner.
2. Change an activation code from a one-time installation binding to a reusable code that registers multiple installations in the same group.
3. Each successful redemption must create a new installation ID and unique bearer credential.
4. Store only a hash of the activation code and installation credential; never persist plaintext codes after creation.
5. Keep per-installation display name, app version, OS, created/last-active timestamps, and revocation state.
6. Add group-level status, entitlement, quota, `redemptionsPaused` flag, and revocation state.
7. Support unlimited device registrations for the MVP. Do not add a fixed device cap.
8. Add a one-click Admin **Pause / Resume new redemptions** toggle on each activation group so Admin can block new devices from joining a leaked/shared code without revoking existing active devices.
9. Allow Admin to revoke one installation or the whole activation group, and rotate/reissue a code if it is compromised.
10. Update the Owner Admin UI (`cloud/src/App.tsx`) from a flat installation list to a **1-to-many Group → Installations hierarchy** showing group quotas, code status (active/paused/revoked), and expandable linked devices.
11. Rate-limit code redemption and fail safely on brute-force or malformed requests.
12. Aggregate usage at the activation-group level so unlimited installations do not multiply daily allowances.
13. Keep compatibility for active pilot installations and existing teacher/family activation records.
14. Define whether existing issued codes can be migrated safely or must be reissued; do not silently invalidate pilot users.

**Tests:**
- One code can activate at least two distinct installations.
- Each installation receives a different credential.
- Pausing redemptions blocks new devices while keeping existing installations active.
- One installation can be revoked without revoking the others.
- Group revocation blocks every linked installation.
- Rotating a code blocks further use of the old code without unexpectedly invalidating valid installations.
- Quota usage is shared across installations.
- Existing pilot installation credentials continue to work through migration.

**Acceptance:**
- Unlimited device activation is supported without shared device credentials.
- Admin can manage groups, pause redemptions, and revoke devices/groups from the 1-to-many Admin UI.
- No local book data is changed by server revocation.

### T5 — Enforce all AI capabilities (including voice transcription) and limits server-side

**Tier:** 3  
**Likely files:**
- `cloud/amplify/functions/api/handler.ts`
- `cloud/amplify/functions/api/core/{types,provider,store,defaults}.ts`
- `cloud/src/App.tsx` (Models & Routing tab, if STT routing is exposed)
- `src/main/ipc.ts`
- `src/main/ai/`
- `src/main/cloud/`
- Shared types and API tests

**Work:**
1. Inventory every provider operation: outline, story, **"Tell Bushi" voice transcription (STT)**, cover image, page image, image regeneration, TTS generation, voice preview, and retries/resume.
2. Map each operation to an explicit capability and an allowlisted server task type.
3. Proxy "Tell Bushi" voice transcription through the backend (or gate/remove it if not proxied in MVP) so no Google Gemini or other provider API key ships in the Electron client or bypasses server quotas.
4. Before calling a provider, validate installation credential, group state, capability, task type, and applicable quota.
5. Reject unauthorized operations in the backend even if the renderer or a caller bypasses the UI.
6. Add corresponding main-process checks so unauthorized requests do not unnecessarily reach the backend.
7. Validate `bookId`/idempotency semantics so retrying or resuming an existing generation does not consume a second book slot.
8. Enforce image, TTS, and STT operation limits separately where configured.
9. Keep model IDs, provider secrets, provider endpoints, and arbitrary upstream URL selection server-side.
10. Make quota errors clear and structured so the UI can show usage and reset information.
11. Fail closed when authorization cannot be checked; do not fall back to local provider credentials for managed/read-only installations.
12. Confirm offline mode continues to permit local reading/PDF export while rejecting new AI operations.

**Tests:**
- Unactivated client cannot generate story, transcribe voice, generate image, or use TTS.
- Revoked installation is rejected for all AI task types.
- A capability disabled in server config is rejected even if the renderer displays a stale button.
- Unsupported task type/model/provider is rejected.
- Group-level quota works across two devices.
- Same-book retry/resume remains idempotent.
- Provider secrets (including Gemini/Alibaba keys) never appear in renderer payloads, telemetry, or packaged client config.

**Acceptance:**
- Server is authoritative for every AI operation, including voice transcription.
- No unauthorized provider request can be made by bypassing renderer controls.

---

## Milestone 3 — Settings and reading experience

### T6 — Simplify user settings, scope local PIN, and remove infrastructure configuration

**Tier:** 1–2  
**Likely files:**
- `src/renderer/screens/DadSettings.tsx`
- `src/renderer/screens/settings/ApiTab.tsx`
- `src/renderer/screens/settings/LimitsTab.tsx`
- `src/renderer/screens/settings/RuntimeTab.tsx`
- `src/renderer/screens/settings/AppearanceTab.tsx`
- `src/renderer/screens/settings/UpdatesTab.tsx`
- `src/renderer/i18n/en.ts`
- `src/renderer/i18n/ar.ts`

**Work:**
1. Replace the current mode switcher and managed/unmanaged tab split with a short unified settings layout.
2. Keep Appearance & Language available in read-only and activated states.
3. Keep Safety & Limits, but convert server policy values to read-only display.
4. Show current usage, remaining allowance, maximum page count, and a brief safety-policy summary where returned by the backend.
5. Remove user editing of daily quota, page caps, model selection, provider, endpoint, API key, image endpoint, and TTS provider/model.
6. Remove API & Endpoints from navigation.
7. Remove Under the Hood / Runtime & Diagnostics from normal settings.
8. Keep Updates & About and the existing update behavior.
9. Remove the Family/Teacher mode selector and managed installation configuration tab from the normal user UI.
10. Apply the T0 decision for the local Dad/Grown-up PIN: either scope it strictly to destructive actions (e.g., deleting books) or retire it from Settings until Guide accounts arrive. Do not delete stored secrets or PIN data until a safe migration is proven.
11. Move user-friendly voice/speed preferences out of `ApiTab` before removing provider configuration.
12. Keep basic redacted error logging enabled even when no diagnostics page is visible.

**Tests:**
- Read-only user can change theme and language.
- Safety & Limits values cannot be modified by renderer input.
- No API key, endpoint, model, or provider field is displayed.
- Existing appearance preferences survive migration.
- Updates still work on macOS and Windows.
- Removed tabs cannot be opened by stale persisted tab IDs.

**Acceptance:**
- Normal settings contain Appearance & Language, Safety & Limits, Reading Preferences, and Updates & About.
- No infrastructure configuration is exposed.

### T7 — Put Storyteller Voice & Reading Speed in a compact reader popover + fix Full Screen header

**Tier:** 2  
**Likely files:**
- `src/renderer/screens/ReaderScreen.tsx`
- `src/renderer/screens/FullScreenReader.tsx`
- `src/renderer/lib/useReadAloud.ts`
- `src/main/ai/ttsClient.ts`
- `src/shared/types.ts`
- Local preference store and English/Arabic translations

**Work:**
1. Separate user-facing voice/speed preferences from provider credentials, model selection, and TTS endpoints.
2. Keep Storyteller Voice and the existing supported Reading Speed presets.
3. Attach Voice and Reading Speed controls to a **compact popover next to `Read aloud`** (or a mini floating playback bar when audio is active) so they do not add permanent pills to the already-dense reader top bar.
4. Make both controls accessible in Full Screen Reading Mode.
5. **macOS Full Screen fix:** Add safe-area left padding (or center the book title) in `FullScreenReader.tsx` so the macOS window traffic lights no longer overlap the book title.
6. Persist selected voice and speed locally so the reader remembers them.
7. Keep voice preview behind activation; do not call TTS for a read-only installation.
8. When preferences change during playback, apply changes safely at the next segment boundary or restart the current segment deterministically.
9. Avoid duplicate audio requests, stale playback queues, or orphaned audio URLs.
10. Keep the playback control state clear for idle, loading, playing, stopped, unavailable, offline, and activation-required states.
11. Provide Arabic/English labels and verify RTL positioning.
12. Keep the current default voice/speed when no local preference exists.
13. Do not add new provider settings to the reader.

**Tests:**
- Voice and speed preferences persist after restart.
- Read-only user is prompted before TTS/voice preview.
- Changing voice/speed during playback does not start overlapping audio.
- Full-screen and standard readers use the same preferences.
- Full-screen header title does not collide with macOS window controls.
- Arabic labels and controls render correctly.

**Acceptance:**
- A user can adjust voice and speed without leaving the book or cluttering the top toolbar.
- Playback remains stable and all TTS generation remains activation-gated.

---

## Milestone 4 — Developer access and operational visibility

### T8 — Replace Debug Mode with Admin-controlled Developer Mode

**Tier:** 2–3  
**Likely files:**
- `cloud/amplify/functions/api/core/types.ts`
- `cloud/amplify/functions/api/core/defaults.ts`
- Admin Group → Installations controls in `cloud/src/App.tsx`
- `src/renderer/screens/DadSettings.tsx`
- `src/renderer/screens/settings/RuntimeTab.tsx`
- `src/renderer/App.tsx`
- English/Arabic translations

**Work:**
1. Rename the user-facing concept to Developer Mode.
2. Add a server-owned `developerModeEnabled` entitlement at the activation-group or installation level.
3. Add a clear Admin control in the Group → Installations view for enabling/disabling it for one activation or group.
4. Return the entitlement through versioned server config.
5. Hide the Developer Mode entry when disabled.
6. When enabled, show only approved diagnostics: redacted request metadata, task status, timing, model identifier, and diagnostic export.
7. Never expose provider keys, activation codes, bearer credentials, raw headers, student/child names, full prompts, or story contents.
8. Keep basic error telemetry active with Developer Mode disabled.
9. Do not add email-based approval in this milestone.
10. Preserve a local development workflow outside the production UI; packaged production builds must not expose a bypass.

**Tests:**
- Developer Mode defaults off.
- Admin enablement appears after config refresh.
- Admin disablement hides the entry after config refresh.
- Disabled users cannot access the diagnostics route by direct renderer navigation.
- Redaction tests cover secrets, activation codes, email addresses, and local paths.

**Acceptance:**
- Admin controls the entitlement remotely.
- Developer Mode does not become a route for editing endpoints or provider secrets.

### T9 — Telemetry, migration, and privacy verification

**Tier:** 2–3  
**Likely files:**
- `src/main/cloud/eventQueue.ts`
- `src/main/cloud/cloudClient.ts`
- `src/main/ipc.ts`
- `cloud/amplify/functions/api/handler.ts`
- `cloud/amplify/functions/api/core/types.ts`
- Existing tests and privacy documentation

**Work:**
1. Update event schemas to use installation and activation-group identifiers instead of user-facing workspace mode.
2. Stop emitting new `teacher`, `family`, and `kids` mode events.
3. Keep event IDs, bounded queue size, retries, exponential backoff, and deduplication.
4. Ensure telemetry never blocks generation, reading, or app startup.
5. Verify redaction runs before local persistence and before network transmission.
6. Keep events limited to app/activation/config lifecycle, task type/status (including STT), model, timing, token/cost metadata, quota decisions, and redacted errors.
7. Explicitly exclude book text, prompts, illustrations, PDFs, transcripts, voice recordings, child profile details, and student PII.
8. Verify display name is treated as an installation label, not a student/child identity.
9. Add migration tests for legacy local workspace mode, old API settings, local PIN, and existing installation records.
10. Ensure revoked/expired installations can still emit only the permitted minimal revocation/health events if policy allows; do not retry protected AI requests.
11. Document what is collected in a short privacy/help entry if the app already has an appropriate location for it.

**Tests:**
- Legacy event payloads are safely normalized or ignored.
- New events contain no workspace mode.
- Secrets and sensitive paths are redacted before queue persistence.
- Offline queue retries and deduplicates.
- Prohibited content fields (including voice recordings/transcripts) are not present in emitted event schemas.

**Acceptance:**
- Telemetry remains useful for cost and reliability without collecting children's content or identity.

---

## Milestone 5 — Release readiness

### T10 — Unified MVP acceptance, security review, and packaging

**Tier:** 3  
**Scope:** End-to-end QA across a fresh install, existing pilot install, two devices, and read-only/revoked/offline states.

**Scenarios:**
1. Fresh installation opens directly into the unified bookshelf home.
2. Browse a bundled story without activating.
3. Read a bundled and locally generated book without activation.
4. Change language/theme in read-only mode.
5. Select `+ Make a new book` and verify the activation prompt.
6. Attempt every AI IPC operation (including voice transcription) directly without activation and confirm rejection.
7. Activate with a required display name and valid code.
8. Activate a second device with the same code and confirm unique installation credentials.
9. Pause redemptions on the code in Admin; confirm a third device is blocked while the first two remain active.
10. Confirm group-level usage and quotas across both active devices.
11. Revoke one installation; confirm the other remains active.
12. Revoke the group; confirm all linked devices return to read-only while local books remain accessible.
13. Verify image generation, voice transcription, retry/resume, TTS, and voice preview limits.
14. Change voice and reading speed via the reader popover during standard and full-screen reading; verify macOS full-screen title has no traffic-light overlap.
15. Verify Safety & Limits reflects server config and cannot edit it.
16. Toggle Developer Mode from the Admin Group → Installations view and confirm the client reflects the entitlement.
17. Test offline reading, PDF export, cached configuration display, and confirm offline activated users see an offline notice (not an activation prompt) for AI operations.
18. Verify Arabic/RTL on bookshelf home, activation, settings, reader, and full-screen reader.
19. Scan packaged assets and logs for provider secrets (including Gemini/Alibaba keys), activation codes, or credentials.

**Commands / checks:**
- `npm run typecheck`
- `npm run lint`
- `npm test`
- Cloud backend tests and typecheck
- Electron production build
- macOS arm64 and Windows packaging where available
- Live backend smoke tests using non-production/test activation groups

**Acceptance:**
- All plan acceptance criteria pass.
- Existing pilot users and local libraries remain intact.
- No AI operation bypasses backend entitlements.
- No secrets are shipped in the renderer/package.
- Release notes describe the unified experience and activation behavior accurately.

---

## Implementation status

T0–T9 are implemented in this repository. T10 is partially complete: every local check passes, but the
deployed-backend and packaged-device scenarios still need an operator with AWS credentials.

| Task | State | Notes |
| --- | --- | --- |
| T0 | Done | Baseline recorded: typecheck clean, lint 0 errors, 374 tests. STT was ungated and called providers directly; codes were single-use; quota was per installation. |
| T1 | Done | `src/shared/access.ts` is the single capability contract. `CloudStatus` carries `accessState`, `capabilities`, `online`, `displayName`, `activationGroupId`. Legacy `bushi-mode` is cleared at startup. |
| T2 | Done | Mode picker, Teacher home and Welcome gate deleted. `LibraryScreen` is the bookshelf home with All / Starter Stories / My Books, favorites and search. |
| T3 | Done | `ActivationScreen` takes only display name + code. `AccessPrompt` distinguishes activation-required, revoked, offline, unavailable and capability-disabled. |
| T4 | Done | Activation groups, reusable codes, per-code and per-group pause, rotation, group quota, redemption throttling, lazy pilot migration, Admin Group → Installations hierarchy. |
| T5 | Done | `stt` task proxied through the backend (Alibaba ASR). Every AI IPC channel calls `CloudClient.authorizeAiOperation`; the server re-checks credential, group, capability, task and quota. |
| T6 | Done | Settings are Appearance & Language, Safety & Limits (read-only), Reading Preferences, Updates & About. `ApiTab` deleted; `config:update` / `config:test` / `config:testGemini` channels removed. PIN scoped to destructive actions. |
| T7 | Done | `ReadAloudControls` popover in both readers, shared `ReadingPreferencesFields`, persisted `config.reading`, macOS full-screen `pl-24` safe area. |
| T8 | Done | Developer Mode is a server entitlement (`developerModeEnabled`) at group or installation level; diagnostics IPC gated by it, not by a PIN. |
| T9 | Done | Events carry installation + activation group, never workspace mode. Legacy queued modes stripped. Transcripts, recordings, child names and ages blocked from payloads. Privacy note in Updates & About. |
| T10 | Partial | Local: typecheck, lint, 410 client tests, 32 cloud tests, client production build, Admin console build, macOS package, secret scan of built assets. Pending: AWS deployment, live multi-device smoke tests, Windows packaging, on-device Arabic/RTL and full-screen visual checks. |

### Decisions taken during T0

- **STT:** proxied through the backend using the Alibaba ASR model; no provider key ships in the client.
- **Local PIN:** kept, scoped to destructive actions only; no forced setup on first launch.
- **Pilot migration:** in place. A legacy installation's group id is its own installation id, so credentials,
  limits and existing daily quota rows keep working. Already-redeemed pilot codes stay paused for new
  redemptions so a shared code cannot suddenly register more devices.
- **API base URL:** build/deployment configuration (`BUSHI_CLOUD_URL`, baked in by `scripts/build-main.mjs`).
  Existing installations keep the URL stored in their activation record.

### Known follow-ups

- `cloud/package-lock.json` was regenerated: the committed lock was out of sync with `cloud/package.json`
  and `npm ci` could not run at all.
- Local provider code paths still exist inside the AI clients for unactivated legacy installs, but every
  AI entry point is gated in the main process and the renderer can no longer store provider credentials.
  Activated installations route **all** model calls — including the M4 safety review and image-prompt
  rewrite (`safety` task) — through the backend; a stored legacy key can no longer bypass it.
- Word explanation shares the `canGenerateStories` entitlement rather than adding a new capability.
- Deleting another reader's book still asks for the PIN; deleting a whole reader profile does not yet ask
  for one. Worth revisiting when Guide accounts arrive.
- Code rotation inherits the group's `redemptionsPaused` state, and resuming a group reopens its codes;
  group revocation still blocks redemption of rotated codes.
- ChromeOS/Crostini packaging (`deb` + `AppImage`, x64 + arm64) is documented in `docs/CHROMEOS_BUILD.md`.

---

## Terminology guardrails

- Do not use Parent Mode, Teacher Mode, Family Mode, or Kids Mode in new UI.
- Use **Guide / المُرْشِد** only for the future adult account/oversight concept.
- Use **Admin / المسؤول** for the Bushi Books service operator.
- Use **Read-only** and **Activated** for the MVP capability states.
- A local child profile is not an account.
- An activation display name is not an identity or login.
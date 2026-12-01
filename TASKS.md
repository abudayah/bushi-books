# Bushi Books — Unified MVP Implementation Tasks

This task breakdown implements [the Unified MVP Product & Architecture Plan](TEACHER_PILOT_MVP_PLAN.md).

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
- `src/shared/types.ts`
- `cloud/amplify/functions/api/handler.ts`
- `cloud/amplify/functions/api/core/{types,store,defaults,provider}.ts`
- `cloud/src/App.tsx`

**Work:**
1. Trace startup routing for fresh, family, teacher, kids, activated, revoked, and local-dev installations.
2. List every renderer action that can invoke an AI/provider operation, including retries, regeneration, previews, and TTS.
3. Confirm where each operation is authorized today: renderer, IPC/main process, backend, or more than one.
4. Trace activation-code storage and determine whether codes are currently one-time, installation-bound, expiring, or revocable.
5. Trace quota keys and determine whether current usage is per installation, activation code, or another identifier.
6. Identify all legacy `workspaceMode`, `modeChosen`, `teacher`, `family`, `kids`, local API key, and local developer-bypass dependencies.
7. Confirm where TTS voice and speed preferences are stored and how they reach the playback client.
8. Document existing tests and add missing baseline tests before refactoring.

**Deliverables:**
- Short compatibility note in the PR description or task notes.
- Inventory of all protected AI operations and their backend task types.
- Explicit migration decision for existing activations and local settings.

**Acceptance:**
- No production behavior changes in this task.
- Baseline `npm run typecheck`, `npm run lint`, `npm test`, and relevant cloud tests are recorded.
- No activation or quota assumptions remain unverified.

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
2. Add an explicit server-provided capabilities object. Include generation, image generation/regeneration, read-aloud, voice preview, and Developer Mode.
3. Ensure capability state is derived from validated server config and activation status; do not infer it from teacher/family mode.
4. Keep UI language, app theme, local book access, and local profile state independent of activation.
5. Remove new-code dependencies on `workspaceMode`, `modeChosen`, and classroom-only flags. Preserve a compatibility adapter while old persisted preferences may exist.
6. Migrate legacy teacher/family/kids preferences to the same unified home. Do not let an old local mode choice block startup.
7. Keep cached config versioning and ETag behavior. A stale cached capability must not authorize a new billable AI operation.
8. Keep installation credentials in Electron main-process secure storage only.

**Tests:**
- Fresh install defaults to read-only.
- Existing teacher/family installations resolve to the same activated state when their credential is valid.
- Revoked/expired installations resolve to read-only and retain local data.
- Missing or stale capability config fails closed for AI actions.
- Theme/language preferences survive access-state migration.

**Acceptance:**
- One generic capability contract is available to renderer and main process.
- Existing activations are not invalidated.
- Typecheck and tests pass.

### T2 — Replace Teacher/Family/Kids navigation with unified home

**Tier:** 1–2  
**Likely files:**
- `src/renderer/App.tsx`
- New or renamed unified home screen under `src/renderer/screens/`
- `src/renderer/screens/TeacherHomeScreen.tsx`
- `src/renderer/screens/ModeSelectScreen.tsx`
- `src/renderer/screens/LibraryScreen.tsx`
- `src/renderer/i18n/en.ts`
- `src/renderer/i18n/ar.ts`

**Work:**
1. Remove the first-launch Parent/Teacher mode picker.
2. Remove Teacher Mode and Family Mode home routing, the Kids Mode switch, and the settings mode switcher.
3. Create one neutral landing screen for all installations.
4. Use "Welcome to Bushi Books" before an activation display name exists and "Welcome back, {displayName}" after activation.
5. Present three clear actions: Explore Stories, Create a Story, and My Books/Library.
6. Keep Create a Story visible in read-only mode, but route it through the activation prompt before opening the wizard.
7. Remove teacher-only copy, classroom cards, classroom-only library filters, and mode-specific empty states.
8. Preserve useful local child profiles for author/age selection and local library filtering; do not present them as login accounts.
9. Keep bundled/pre-built stories and saved local books reachable from the unified home.
10. Ensure header navigation always returns to the same unified home.

**Tests:**
- Fresh install reaches unified home/library with no mode picker.
- Teacher/family legacy preferences do not change the landing screen.
- Read-only user can open and read a bundled book.
- Create a Story opens activation, not the wizard, when read-only.
- Arabic copy and RTL layout are verified.

**Acceptance:**
- No user-visible Parent Mode, Teacher Mode, Family Mode, Kids Mode, or classroom home remains.
- Existing books, search, favorites, local profiles, and reading remain functional.

### T3 — Implement the minimal activation prompt and form

**Tier:** 1–2  
**Likely files:**
- `src/renderer/screens/ActivationScreen.tsx`
- New reusable activation-required modal/prompt component
- `src/renderer/App.tsx`
- `src/renderer/i18n/en.ts`
- `src/renderer/i18n/ar.ts`

**Work:**
1. Do not show activation on first launch.
2. Build a small reusable prompt explaining that the requested AI feature requires activation.
3. The prompt must offer Activate and a clear way back to the book/library.
4. Activation form fields are exactly: required Display name and required Activation code.
5. Trim and validate both values; enforce a reasonable display-name length and safe character handling.
6. Remove the editable Cloud Server URL, URL toggle, and advanced server disclosure.
7. Remove Family Mode escape links and the production local developer bypass.
8. Display name is an installation label/greeting, not an account identity or child name.
9. After activation, return to the action the user originally requested where practical.
10. Show clear errors for invalid, revoked, expired, network-unavailable, or already-active states without exposing raw backend details.
11. Keep the language switch available so an unactivated user can read the form.
12. A revoked user must still be able to browse local books and retry activation with a valid code.

**Tests:**
- Empty display name is rejected.
- Empty activation code is rejected.
- Cloud Server URL is not rendered or submitted.
- Invalid code does not partially activate the app.
- User can cancel and return to reading.
- Successful activation refreshes capabilities and display name.
- Local developer bypass is absent from production UI.

**Acceptance:**
- Activation is only encountered when a protected action is requested.
- The form contains no endpoint or persona selection.

---

## Milestone 2 — Reusable multi-device activation and server enforcement

### T4 — Add activation groups and reusable activation codes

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
6. Add group-level status, entitlement, quota, and revocation state.
7. Support unlimited device registrations for the MVP. Do not add a fixed device cap.
8. Allow Admin to revoke one installation or the whole activation group, and rotate/reissue a code if it is compromised.
9. Rate-limit code redemption and fail safely on brute-force or malformed requests.
10. Aggregate usage at the activation-group level so unlimited installations do not multiply daily allowances.
11. Keep compatibility for active pilot installations and existing teacher/family activation records.
12. Define whether existing issued codes can be migrated safely or must be reissued; do not silently invalidate pilot users.

**Tests:**
- One code can activate at least two distinct installations.
- Each installation receives a different credential.
- One installation can be revoked without revoking the others.
- Group revocation blocks every linked installation.
- Rotating a code blocks further use of the old code without unexpectedly invalidating valid installations.
- Quota usage is shared across installations.
- Existing pilot installation credentials continue to work through migration.

**Acceptance:**
- Unlimited device activation is supported without shared device credentials.
- Group and installation revocation work.
- No local book data is changed by server revocation.

### T5 — Enforce all AI capabilities and limits server-side

**Tier:** 3  
**Likely files:**
- `cloud/amplify/functions/api/handler.ts`
- `cloud/amplify/functions/api/core/{types,provider,store,defaults}.ts`
- `src/main/ipc.ts`
- `src/main/ai/`
- `src/main/cloud/`
- Shared types and API tests

**Work:**
1. Inventory every provider operation: outline, story, cover image, page image, image regeneration, TTS generation, voice preview, and retries/resume.
2. Map each operation to an explicit capability and an allowlisted server task type.
3. Before calling a provider, validate installation credential, group state, capability, task type, and applicable quota.
4. Reject unauthorized operations in the backend even if the renderer or a caller bypasses the UI.
5. Add corresponding main-process checks so unauthorized requests do not unnecessarily reach the backend.
6. Validate `bookId`/idempotency semantics so retrying or resuming an existing generation does not consume a second book slot.
7. Enforce image and TTS operation limits separately where configured.
8. Keep model IDs, provider secrets, provider endpoints, and arbitrary upstream URL selection server-side.
9. Make quota errors clear and structured so the UI can show usage and reset information.
10. Fail closed when authorization cannot be checked; do not fall back to local provider credentials for managed/read-only installations.
11. Confirm offline mode continues to permit local reading/PDF export while rejecting new AI operations.

**Tests:**
- Unactivated client cannot generate story, image, or TTS.
- Revoked installation is rejected for all AI task types.
- A capability disabled in server config is rejected even if the renderer displays a stale button.
- Unsupported task type/model/provider is rejected.
- Group-level quota works across two devices.
- Same-book retry/resume remains idempotent.
- Provider secrets never appear in renderer payloads, telemetry, or packaged client config.

**Acceptance:**
- Server is authoritative for every AI operation.
- No unauthorized provider request can be made by bypassing renderer controls.

---

## Milestone 3 — Settings and reading experience

### T6 — Simplify user settings and remove infrastructure configuration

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
10. Decide migration/removal behavior for local Dad PIN and local API credential settings based on T0. Do not delete stored secrets or PIN data until a safe migration is proven.
11. Move user-friendly voice/speed preferences out of ApiTab before removing provider configuration.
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

### T7 — Put Storyteller Voice and Reading Speed in the reader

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
3. Add compact controls beside the Read Aloud play/pause action.
4. Make both controls accessible in Full Screen Reading Mode.
5. Persist selected voice and speed locally so the reader remembers them.
6. Keep voice preview behind activation; do not call TTS for a read-only installation.
7. When preferences change during playback, apply changes safely at the next segment boundary or restart the current segment deterministically.
8. Avoid duplicate audio requests, stale playback queues, or orphaned audio URLs.
9. Keep the playback control state clear for idle, loading, playing, stopped, unavailable, and activation-required states.
10. Provide Arabic/English labels and verify RTL positioning.
11. Keep the current default voice/speed when no local preference exists.
12. Do not add new provider settings to the reader.

**Tests:**
- Voice and speed preferences persist after restart.
- Read-only user is prompted before TTS/voice preview.
- Changing voice/speed during playback does not start overlapping audio.
- Full-screen and standard readers use the same preferences.
- Arabic labels and controls render correctly.

**Acceptance:**
- A user can adjust voice and speed without leaving the book.
- Playback remains stable and all TTS generation remains activation-gated.

---

## Milestone 4 — Developer access and operational visibility

### T8 — Replace Debug Mode with Admin-controlled Developer Mode

**Tier:** 2–3  
**Likely files:**
- `cloud/amplify/functions/api/core/types.ts`
- `cloud/amplify/functions/api/core/defaults.ts`
- Admin installation/group controls in `cloud/src/App.tsx`
- `src/renderer/screens/DadSettings.tsx`
- `src/renderer/screens/settings/RuntimeTab.tsx`
- `src/renderer/App.tsx`
- English/Arabic translations

**Work:**
1. Rename the user-facing concept to Developer Mode.
2. Add a server-owned `developerModeEnabled` entitlement at the activation-group or installation level.
3. Add a clear Admin control for enabling/disabling it for one activation.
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
6. Keep events limited to app/activation/config lifecycle, task type/status, model, timing, token/cost metadata, quota decisions, and redacted errors.
7. Explicitly exclude book text, prompts, illustrations, PDFs, transcripts, voice recordings, child profile details, and student PII.
8. Verify display name is treated as an installation label, not a student/child identity.
9. Add migration tests for legacy local workspace mode, old API settings, and existing installation records.
10. Ensure revoked/expired installations can still emit only the permitted minimal revocation/health events if policy allows; do not retry protected AI requests.
11. Document what is collected in a short privacy/help entry if the app already has an appropriate location for it.

**Tests:**
- Legacy event payloads are safely normalized or ignored.
- New events contain no workspace mode.
- Secrets and sensitive paths are redacted before queue persistence.
- Offline queue retries and deduplicates.
- Prohibited content fields are not present in emitted event schemas.

**Acceptance:**
- Telemetry remains useful for cost and reliability without collecting children's content or identity.

---

## Milestone 5 — Release readiness

### T10 — Unified MVP acceptance, security review, and packaging

**Tier:** 3  
**Scope:** End-to-end QA across a fresh install, existing pilot install, two devices, and read-only/revoked states.

**Scenarios:**
1. Fresh installation opens directly into the unified home.
2. Browse a bundled story without activating.
3. Read a bundled and locally generated book without activation.
4. Change language/theme in read-only mode.
5. Select Create Story and verify the activation prompt.
6. Attempt every AI IPC operation directly without activation and confirm rejection.
7. Activate with a required display name and valid code.
8. Activate a second device with the same code and confirm unique installation credentials.
9. Confirm group-level usage and quotas across both devices.
10. Revoke one installation; confirm the other remains active.
11. Revoke the group; confirm all linked devices return to read-only while local books remain accessible.
12. Verify image generation, retry/resume, TTS, and voice preview limits.
13. Change voice and reading speed during standard and full-screen reading.
14. Verify Safety & Limits reflects server config and cannot edit it.
15. Toggle Developer Mode from Admin and confirm the client reflects the entitlement.
16. Test offline reading, PDF export, cached configuration display, and failed AI operations.
17. Verify Arabic/RTL on home, activation, library, settings, reader, and full-screen reader.
18. Scan packaged assets and logs for provider secrets, activation codes, or credentials.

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

## Deferred backlog — do not pull into MVP

- [ ] Guide accounts and authentication.
- [ ] Parent and teacher subscriptions/billing.
- [ ] Family and classroom workspaces.
- [ ] Child/student account identities and PIN-based sign-in.
- [ ] Remote device management.
- [ ] Cloud book synchronization and cross-device reading progress.
- [ ] Parent/Guide reading dashboard and activity history.
- [ ] Child book-sharing requests and Guide approval workflow.
- [ ] Shared classroom/family library.
- [ ] iPad/native tablet application.
- [ ] Email-based Developer Mode approval.
- [ ] Prominent parent/teacher custom-skill authoring experience.

## Terminology guardrails

- Do not use Parent Mode, Teacher Mode, Family Mode, or Kids Mode in new UI.
- Use **Guide / المُرْشِد** only for the future adult account/oversight concept.
- Use **Admin / المسؤول** for the Bushi Books service operator.
- Use **Read-only** and **Activated** for the MVP capability states.
- A local child profile is not an account.
- An activation display name is not an identity or login.

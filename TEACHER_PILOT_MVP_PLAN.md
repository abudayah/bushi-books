# Bushi Books Teacher Pilot MVP Plan

**Status:** Ready for implementation  
**Target:** Two trusted teachers  
**Purpose:** Add a small teacher experience to Bushi Books that can be tested in real classrooms without building a school platform.

## 1. Product goal

Let a teacher prepare an illustrated story around a learning goal, save it in a classroom-ready library, and present it to children on a screen or through read-aloud audio.

Keep the existing kid-created-story experience. A teacher can switch between:

- **Teacher Mode:** The teacher prepares stories and controls the learning focus.
- **Kids Mode:** Children continue using the familiar Bushi Books creation experience.

The pilot should feel simple to a non-technical teacher. They should not need to manage API keys, developer settings, files, or technical configuration.

## 2. MVP boundaries

### Included

- A pilot activation code for each of the two invited teachers.
- A basic teacher profile associated with that activation.
- Teacher Mode alongside the existing Kids Mode.
- A small set of teacher-friendly story and learning controls.
- Save, reopen, and present classroom books.
- Reuse the existing full-screen reader and read-aloud/TTS capability wherever possible.
- Teacher-created and edited skill presets, with changes recorded for review.
- A server-enforced limit of **10 new book generations per teacher per UTC day**.
- Automatic, privacy-conscious usage and error telemetry.
- Debug logging always enabled in the pilot build.
- Dad/Superadmin UI hidden in the teacher pilot build.
- A short Arabic-only PDF teacher guide included with the pilot release.

### Explicitly out of scope

Do not build any of the following for this pilot:

- School, district, or multi-school management.
- Class rosters, student accounts, student logins, or student profiles beyond the existing local kid profiles.
- Billing, subscriptions, payments, or self-service teacher registration.
- A teacher web portal or full analytics dashboard.
- Cloud storage or cross-device book synchronization.
- A general-purpose role and permissions system.
- A visual prompt editor or raw system-prompt/steering-file editor.
- A new story reader, audio player, or TTS engine if the current ones can be reused.
- A complex feature-flag platform.
- Automatic remote updating of the PDF guide.

The goal is to learn from two real teachers, not to prepare for every future school use case.

## 3. Main user experience

### 3.1 First launch and activation

1. The teacher opens the pilot build.
2. The app asks for the activation code supplied by the pilot owner.
3. The app activates the installation and displays a short welcome screen.
4. The teacher enters a display name for their local teacher profile.
5. The app opens to a simple mode choice or home screen with **Teacher Mode** and **Kids Mode**.

There is no username/password flow and no teacher self-registration. Each activation code is issued manually, can be used once, and is associated with one teacher installation. The owner can revoke an installation and issue a replacement code when necessary.

### 3.2 Teacher Mode

Keep the teacher home screen focused on two actions:

- **Create a classroom story**
- **My classroom books**

The story form should expose a small number of understandable controls, not technical prompt settings:

| Control | MVP behaviour |
| --- | --- |
| Learning skill | Choose one or more built-in teaching skills, or a saved teacher skill preset |
| Learning goal | Short optional description of what children should learn or practise |
| Reading level | Select a target age or simple reading level |
| Language | Reuse the existing English and Arabic support |
| Length and format | Reuse the existing supported book formats and page limits |
| Characters | Optional character names and simple roles |
| Setting and plot | Optional choices or short descriptions to guide the story |
| Illustrations | Simple preset for illustration frequency/layout, only where supported by the current generator |

Use sensible defaults so a teacher can create a useful story without filling every field. Avoid adding advanced controls that make the creation form feel like a technical tool.

A generated classroom book should be saved in the existing local book library and clearly identifiable as a teacher-created/classroom book. Do not create a separate cloud book library.

### 3.3 Kids Mode

Keep the existing kid creation flow, local profiles, bookshelf, reader, and PDF export working.

In the teacher pilot build, Kids Mode uses the same activated installation and server-side AI service as Teacher Mode. All new book generations therefore count toward that teacher's daily allowance. Children do not need activation codes or separate accounts.

The normal non-pilot build should retain its current Dad settings and local API configuration. The teacher pilot build should not expose those settings.

### 3.4 Skills teachers can control

Use the existing bundled skills as the foundation. Do not let teachers edit raw SKILL.md files or internal steering instructions.

For the MVP:

1. Present a curated set of teacher-friendly skills or learning focuses.
2. Let a teacher combine these with the story's learning goal and reading level.
3. Let the teacher save the selected settings and short custom instruction as a named **My Skill** preset.
4. Let the teacher edit, reuse, and delete their own presets.
5. Apply the selected preset when building the story-generation prompt, while keeping the existing safety and quality instructions in control.

Examples of teacher-facing focuses include vocabulary, reading comprehension, sequencing, kindness and values, asking questions, repetition, and discussion prompts. Start with a small useful set rather than a large catalogue.

Record a version/snapshot of a teacher preset when it is created or changed so the pilot owner can understand what teachers are trying to teach. Tell teachers not to enter student names or other personal student information in custom skill instructions.

Do not build a raw steering-file editor. Internal prompts and bundled skills remain application-managed.

## 4. Classroom presentation

Reuse the current reader and full-screen reading mode.

The presentation experience should provide:

- A clear, distraction-free full-screen view.
- Large, readable story text and illustrations.
- Simple previous/next page controls and keyboard navigation where already supported.
- A visible play/pause control for the existing read-aloud capability, when available.
- A clear way to exit presentation and return to the teacher's books.

A teacher should be able to open a saved book and present it without going through the generation flow again. Screen presentation and loudspeaker read-aloud are the primary classroom use cases. Do not add slides, classroom casting protocols, or a new audio subsystem for the pilot.

## 5. Simple pilot service and API-key security

The current app is local-first and uses an Alibaba Token Plan key configured in Dad Settings. That approach is not suitable for distributing a teacher build: a provider key embedded in an Electron app or shipped to a teacher can be extracted.

For the pilot, add **one small HTTPS backend service** that does only three jobs:

1. Activate and identify the two pilot teacher installations.
2. Proxy approved AI generation requests to Alibaba using a provider key stored on the server.
3. Record usage and telemetry, and enforce the daily book limit.

Use the simplest maintainable hosting and storage option already available to the project owner. Prefer one small service and one managed data store. Do not introduce a separate microservice for each concern.

### 5.1 Activation

- The owner creates two unique, random activation codes outside the public app.
- Store only a hash of each activation code on the service.
- A code can be used once and binds to one installation.
- Activation returns a teacher identity and a revocable, installation-scoped credential.
- Store the credential using Electron's operating-system secure storage (safeStorage) from the main process. Do not expose it to renderer code.
- The service must support revoking a teacher installation.

This is pilot access control, not a general account system.

### 5.2 AI requests

- Move the teacher-pilot generation path behind the service.
- Keep the Alibaba provider key only in server environment secrets.
- The app must not contain the provider key, an unrestricted provider URL, or a way to bypass the service.
- The service should use a fixed provider endpoint and an allowlist of supported model/task types.
- Do not accept arbitrary upstream URLs or arbitrary model names from the client.
- Preserve the current story-generation pipeline and save generated assets locally as it does today.
- Keep provider errors useful to the app, but never return or log the provider secret.

Both Teacher Mode and Kids Mode in the pilot build must use this same path. This prevents Kids Mode from bypassing the teacher quota.

### 5.3 Minimal API surface

Exact route names can follow the selected hosting framework, but keep the API close to this:

| Operation | Purpose |
| --- | --- |
| POST /activate | Redeem a one-time activation code and register the installation |
| POST /generate | Authorize and proxy an approved AI task, enforcing limits |
| POST /events | Receive queued application events |
| GET /admin/summary | Return a small owner-only pilot summary |
| GET /admin/export | Export pilot events/usage for review |

Avoid building a broad API or a teacher management portal. An owner-only summary/export endpoint or direct access to the managed data store is enough for this pilot.

## 6. Daily generation limit

Enforce the limit on the server, not only in the user interface.

- Each teacher may start **10 new book generations per UTC calendar day**.
- The count is associated with the teacher, not a local child profile or a single book screen.
- The service checks and reserves a generation slot before starting a new book job.
- Retrying or resuming the same partially generated book must not consume another new-book slot.
- Record failed and successful jobs so the owner can distinguish generation failures from completed books.
- Return the current usage and reset time so the app can display a friendly message such as: "You have used 7 of 10 books today."
- Apply basic server-side request/rate limits to other cost-incurring operations such as image regeneration and TTS. Keep those limits simple and configurable; do not build a separate quota system for every feature.

The UI limit is informational. The backend is authoritative.

## 7. Automatic usage, skill, and error logs

Teachers should not need to submit reports for the owner to understand whether the pilot is being used.

Send events automatically and asynchronously. Logging must never block story creation or presentation.

### Events to record

- App opened and pilot activation/validation.
- Teacher Mode or Kids Mode selected.
- Book generation started, completed, failed, or resumed.
- Book format, language, target reading level, and page count.
- Presentation started/ended and read-aloud/TTS started/ended.
- Teacher skill preset created, updated, deleted, or selected.
- Skill preset name, structured settings, version, and the saved custom skill text needed to review teacher-created skills.
- Quota reached or request rejected.
- App errors, generation errors, and update/install problems relevant to the pilot.

For AI tasks, record the task type, model, provider request ID where available, duration, token usage where returned, and estimated cost when a reliable pricing value is available. Do not invent cost data when the provider does not return enough information.

### Data to avoid collecting

Do not send or store in telemetry:

- Full story text, generated illustrations, or PDF contents.
- Voice recordings.
- Child names, child profile details, or other student personal information.
- API keys, activation codes, access tokens, or passwords.
- Full raw AI request/response payloads.
- Unredacted filesystem paths or arbitrary local files.

The AI provider will receive the prompts and content required to generate a requested book, as it does today. The pilot service should not retain those prompts or story contents in its application logs or database.

### Offline event delivery

- Write events to a small local queue in the app's userData directory.
- Retry delivery automatically when online, using bounded backoff.
- Give each event a unique ID so retries cannot create duplicate records.
- Bound local queue size and remove events after successful delivery.
- Keep enough local diagnostics to investigate an issue if the service is temporarily unavailable.

### Owner visibility

Do not build a dashboard. The owner-only summary/export should answer:

- Which of the two teachers has activated and when they were last active.
- Books generated today and total books generated.
- Successful versus failed generations.
- Model usage, token counts, and estimated cost where available.
- Presentations and read-aloud/TTS usage.
- Skills created, edited, and used.
- Quota rejections and notable errors.

Protect owner endpoints with a separate admin secret stored only as a server secret. Never ship that secret in the Electron app. No email integration is required for the first pilot.

## 8. Debugging and reliability

Debugging is always enabled in the teacher pilot build, but teachers should not see developer tools or technical settings.

- Keep structured local diagnostic logs enabled.
- Send redacted error and generation metadata through the event queue.
- Include app version, operating system, task type, and correlation/event IDs in diagnostics.
- Scrub credentials, provider headers, prompts, and student information before logging.
- Never show raw stack traces or technical error payloads to teachers. Show a friendly message and a simple retry action.

Preserve the existing local-first book storage and incremental generation behaviour.

Minimum recovery expectations:

- A teacher can reopen previously saved books without an internet connection.
- A saved/partially generated book is not lost if the app closes or the machine restarts.
- A retry resumes or retries the failed piece where the current generation pipeline supports it; it should not restart the entire book unnecessarily.
- If the service or internet is unavailable, explain that new generation needs a connection while keeping the local bookshelf and reader available.
- Telemetry failure must never prevent books from being generated or read.

Do not build a distributed job queue or cloud book backup for this pilot.

## 9. Pilot-specific app configuration

Use one simple pilot-build configuration and the activation response. Do not create a general feature-flag framework.

The teacher pilot build should effectively have:

| Setting | Pilot value |
| --- | --- |
| Teacher Mode | Enabled |
| Kids Mode | Enabled |
| Server-side AI proxy | Required |
| Daily new-book limit | 10 per teacher |
| Telemetry | Enabled |
| Debug logging | Always enabled |
| Dad/Superadmin UI | Hidden |
| Raw steering editor | Not available |
| Local book library and reader | Enabled |
| Offline reading/export | Enabled |

Keep the existing Dad/Superadmin code available for the normal non-pilot build where needed, but do not expose Dad buttons, tabs, PIN screens, API-key settings, or admin controls in the teacher pilot build. Owner administration happens outside the teacher app through the protected service.

## 10. Arabic teacher guide

Create a short Arabic-only PDF, for example docs/teacher-guide-ar.pdf, and include it with the pilot release.

Keep it practical and visual, ideally 3–5 pages. Cover:

1. Opening Bushi Books and activating the teacher account.
2. Switching between Teacher Mode and Kids Mode.
3. Creating a classroom story and choosing its learning skill.
4. Saving and finding classroom books.
5. Presenting a story on a screen.
6. Using read-aloud/TTS through speakers.
7. Understanding the daily 10-book allowance.
8. Basic troubleshooting and how to contact the pilot owner.

Do not put API keys, developer instructions, internal prompt details, or admin procedures in the teacher guide. The PDF can be updated with a future app release; remote guide management is not part of this MVP.

## 11. Implementation sequence

Implement in small, testable vertical slices. Keep the existing app working throughout.

### Milestone 1: Pilot foundation and secure generation

- [ ] Add a clearly isolated teacher-pilot build/configuration path.
- [ ] Add one-time activation and installation identity.
- [ ] Store the installation credential using Electron secure storage.
- [ ] Deploy the minimal HTTPS service.
- [ ] Move pilot AI requests behind the service and keep the provider key server-side.
- [ ] Enforce the 10-new-books-per-UTC-day limit on the service.
- [ ] Verify that both Teacher Mode and Kids Mode use the service in the pilot build.
- [ ] Hide Dad/Superadmin UI in the pilot build without breaking the normal build.

**Exit check:** A valid teacher can activate and generate a book without any provider secret being present in the installed app. An invalid or revoked installation cannot generate books. The 11th new book request is rejected by the server.

### Milestone 2: Teacher Mode and skills

- [ ] Add the Teacher Mode home and teacher profile.
- [ ] Add the simplified classroom story form.
- [ ] Connect teacher controls to the existing generation pipeline.
- [ ] Add a small built-in teaching-skill selection.
- [ ] Add create/edit/delete for named teacher skill presets.
- [ ] Save teacher-created books to the existing local library.
- [ ] Record skill preset snapshots and usage events.

**Exit check:** A teacher who is not technically experienced can create a learning-focused story, save a reusable skill preset, and find the resulting book again.

### Milestone 3: Presentation, telemetry, and recovery

- [ ] Polish the existing full-screen reader for classroom presentation.
- [ ] Reuse and expose the existing read-aloud/TTS controls.
- [ ] Add local queued telemetry with retry and event de-duplication.
- [ ] Add redacted diagnostic logging, always enabled in the pilot build.
- [ ] Add the owner-only summary and event export.
- [ ] Verify app restart, partial-generation recovery, and offline reading.

**Exit check:** The owner can see usage and skill activity for each teacher without asking them to report it. Teachers can present saved books even when offline.

### Milestone 4: Package and run the two-teacher pilot

- [ ] Write and package the Arabic-only PDF guide.
- [ ] Prepare two activation codes and issue one to each trusted teacher.
- [ ] Configure server secrets outside the repository.
- [ ] Test fresh installation and activation on the actual target operating systems.
- [ ] Test quota boundaries, revocation, telemetry delivery, and provider failures.
- [ ] Verify that no provider/admin secret is present in packaged application files or logs.
- [ ] Distribute the pilot build and collect feedback through normal conversation, while relying on telemetry for usage data.

**Exit check:** Both teachers can independently activate, create, save, and present books. The owner can inspect each teacher's usage, skill changes, and errors.

## 12. Acceptance checklist

The pilot is ready when all of the following are true:

- [ ] Exactly the invited teachers can activate using their issued codes.
- [ ] Teacher Mode and Kids Mode are both available after activation.
- [ ] Existing kid story creation still works in the pilot build.
- [ ] Teacher controls can guide the learning objective and story.
- [ ] Teachers can create, edit, reuse, and delete named skill presets.
- [ ] The owner can review teacher skill changes without accessing the teacher's computer.
- [ ] A teacher can save a classroom book and present it full-screen.
- [ ] Existing read-aloud/TTS works in the presentation flow.
- [ ] The backend enforces 10 new books per teacher per UTC day across both modes.
- [ ] Retry/resume of the same book does not use another new-book allowance.
- [ ] Usage, cost/token metadata, skill activity, and redacted errors are collected automatically.
- [ ] Telemetry retries after temporary network loss and does not block the app.
- [ ] Saved books remain readable offline.
- [ ] Debug logging is enabled, with secrets and student information redacted.
- [ ] Dad/Superadmin UI and provider-key settings are not visible in the pilot build.
- [ ] The provider key and admin secret exist only in server-side secrets.
- [ ] The Arabic-only teacher guide is included with the release.

## 13. Implementation guardrails

For any agent implementing this plan:

1. Inspect the current code and reuse existing generation, skill loading, local storage, reader, TTS, and PDF functionality before adding replacements.
2. Keep changes incremental. Do not rewrite the Electron architecture.
3. Keep the pilot service small and deployable as one unit.
4. Do not add a dependency or external service unless it materially reduces implementation or operational complexity.
5. Do not commit API keys, activation codes, admin secrets, teacher credentials, or real teacher/student data.
6. Add tests for activation, quota enforcement, event de-duplication, secret redaction, and the existing kid flow.
7. Keep the normal non-pilot build behaviour intact.
8. Do not broaden the scope beyond the two-teacher pilot without first reviewing real pilot usage.

**The success measure is simple:** two teachers can use Bushi Books without technical help, children can still create their own stories, and the owner can see what is happening through automatic usage and diagnostic data.

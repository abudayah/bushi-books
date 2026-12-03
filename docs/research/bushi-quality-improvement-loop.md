# Research: Bushi Quality and Continuous Improvement Loop

**Status:** Research proposal  
**Repository baseline:** \`main\` at the time this document was prepared  
**Scope:** Research and architecture recommendation only. This document does not authorize production changes, automatic prompt updates, model changes, or collection of additional child data.

## Executive summary

Bushi already has much of the foundation discussed in the initial proposal. The repository contains:

- A privacy-conscious telemetry event contract and best-effort client tracking.
- Generation and reader funnel events, including completion, failure, cancellation, and reading activity.
- Existing optional adult feedback flows, including general issue/suggestion reporting, ratings, and page-level issue reporting.
- A local feedback queue and a backend feedback ingestion route.
- Admin Console sections for feedback, usage, and analytics.
- Model usage records with latency, token counts, route attempts, and cost attribution.
- A model bake-off CLI with dry-run planning and live text, image, spot, and TTS suites.
- Durable generation/idempotency work in the cloud schema.

Therefore, Bushi should **connect and strengthen these capabilities before introducing a new service or another telemetry/feedback framework**.

The recommended direction is a modest **Quality & Improvement Loop**:

1. Collect existing operational events and voluntary adult feedback.
2. Evaluate generated outputs against explicit, testable acceptance criteria.
3. Aggregate recurring issues by relevant dimensions (language, age band, task, model, prompt/pipeline version).
4. Produce evidence-backed improvement recommendations.
5. Test proposed changes against a fixed benchmark and human-reviewed examples.
6. Require human approval before changing production prompts, skills, model routing, or generation behavior.

This is a decision-support system, not autonomous self-modifying AI.

## 1. Goals and non-goals

### Goals

- Improve story quality, age appropriateness, language quality, continuity, illustration consistency, audio quality, reliability, and cost.
- Learn from production outcomes without asking children to complete surveys or evaluate AI.
- Keep parent and teacher feedback voluntary and easy to provide.
- Correlate qualitative feedback with operational and automated quality signals.
- Make proposed improvements measurable and reversible.
- Reuse the current Electron, cloud API, database, admin console, feedback, telemetry, and bake-off foundations.

### Non-goals

- Do not create a multi-agent system merely to analyze metrics.
- Do not create a separate microservice in the first iteration.
- Do not automatically rewrite prompts, skills, or model routing in production.
- Do not treat reading completion, dwell time, or repeat reading as proof that a story is good or bad.
- Do not send raw story content, prompts, child names, screenshots, or free-text feedback into routine analytics by default.
- Do not make feedback a prerequisite for using the app.
- Do not build a new feedback UI before reviewing and extending the existing one.

## 2. Current repository capabilities

The following are confirmed from the current \`main\` source inspected for this research.

| Area | Existing implementation | Implication |
|---|---|---|
| Telemetry contract | \`src/shared/telemetry.ts\` defines typed funnel-event factories and coarse age bands. Its comments explicitly exclude story text, prompts, names, raw ages, and media from telemetry payloads. | Extend the event contract only for demonstrated gaps; retain payload minimization. |
| Client tracking | \`src/renderer/lib/telemetry.ts\` sends events through \`cloud:enqueueEvent\` on a best-effort basis. | Telemetry failure should remain non-blocking for the child/adult workflow. |
| Feedback UI | \`src/renderer/components/FeedbackButton.tsx\` supports suggestions and issue reports. | Existing general feedback should be reused. |
| Page feedback | \`src/renderer/components/PageFeedbackMenu.tsx\` supports reporting a specific page/cover issue and related repair interaction. | Page-level feedback can be correlated with the affected output without asking users to diagnose the cause. |
| Feedback queue | \`src/main/store/feedbackQueue.ts\` normalizes and queues feedback, including message, rating, tags, page, screen, book metadata, app/platform details, and optional screenshot. | Review retention, access, redaction, screenshot handling, and data minimization before expanding use. |
| Feedback taxonomy | \`src/shared/readerFeedback.ts\` defines rating/tag validation and page feedback helpers. | Extend the existing taxonomy rather than introducing competing categories. |
| Backend route | \`cloud/src/app/feedback/route.ts\` delegates requests to the shared API dispatcher. | Inspect the dispatcher/store path before adding new endpoints. |
| Admin feedback | \`cloud/src/components/FeedbackSection.tsx\` provides feedback browsing, filtering, and screenshot preview. | Improve triage and aggregation in the existing console. |
| Analytics | \`cloud/src/components/AnalyticsSection.tsx\` consumes cost, latency, and funnel summaries. | Add quality trends only when the underlying measurements are defined and trustworthy. |
| Usage | \`cloud/src/components/UsageSection.tsx\` displays usage records and telemetry events. | Existing model/task evidence can support diagnosis and cohort analysis. |
| Model bake-off | \`scripts/BAKEOFF.md\` and \`scripts/bakeoff.mjs\` define dry-run and live suites for text, image, spot, and TTS comparisons. | Extend the benchmark with quality evaluation; do not replace it. |
| Usage schema | Recent migrations add cost-source, granular token metrics, reasoning tokens, finish reason, and durable generation records. | Preserve provider-reported vs estimated cost distinctions and generation traceability. |

### Important distinction

Existing telemetry and usage records answer operational questions (what ran, how long it took, what it cost, and whether it failed). They do not, by themselves, establish that a story is enjoyable, educationally useful, culturally accurate, or appropriate for a particular child.

Likewise, an optional rating or comment is valuable evidence but is not a statistically representative quality measurement on its own.

## 3. Proposed logical architecture

Keep this inside the existing backend and admin application initially.

\`\`\`text
Bushi Electron app
  |-- existing operational telemetry
  |-- existing optional adult feedback
  |-- existing page-level issue reports
  v
Existing cloud API and ingestion paths
  |-- telemetry/event storage
  |-- feedback storage
  |-- model usage and generation records
  v
Quality evaluation and aggregation (logical backend modules)
  |-- deterministic validators
  |-- AI evaluator (bounded, versioned, sampled)
  |-- trend aggregation
  v
Improvement Advisor (recommendations only)
  |-- evidence and affected cohorts
  |-- suspected cause and confidence
  |-- proposed experiment
  |-- expected quality/cost/latency trade-off
  v
Existing Admin Console
  |-- feedback triage
  |-- quality trends
  |-- improvement inbox
  |-- experiment review
  v
Human-approved experiment
  |-- fixed benchmark and human-reviewed cases
  |-- compare baseline vs candidate
  |-- explicit release decision and rollback
\`\`\`

The diagram describes logical responsibilities, not a requirement for separate deployables, queues, or databases. Reuse the current API, persistence, and Admin Console until measured scale or isolation requirements justify a separate worker/service.

## 4. Signal strategy

Use three complementary evidence classes and keep their provenance visible.

### 4.1 Operational telemetry (passive)

Reuse existing events for generation start/completion/failure/cancellation, wizard funnel, reader activity, and TTS activity. Where missing and justified, consider adding bounded, non-content metadata such as:

- Pipeline, prompt, skill, and evaluator version identifiers.
- Task category and model route identifier.
- Retry and repair counts, with normalized reason codes.
- Stage duration and terminal status.
- Whether a quality gate passed, failed, or was skipped.

Do not add high-cardinality or identifying fields without a clear analytical need. Never put story text, prompts, child names, exact birth dates, or raw media in general telemetry.

### 4.2 Model usage and generation records

Reuse existing usage and generation persistence to measure:

- Model/provider/task, latency, input/output/cache/reasoning tokens where available.
- Provider-reported versus estimated cost.
- Route attempts, finish reason, and normalized error codes.
- Generation idempotency and terminal state.

Use these records to diagnose expensive or unreliable stages. Avoid assuming that a model with lower cost or latency produces equivalent quality.

### 4.3 Voluntary feedback (human signal)

Keep the existing feedback affordance. Feedback should remain optional, low-friction, and available to adults (parents/teachers) without interrupting a child's reading flow.

Recommended refinements to investigate:

- Distinguish parent/guardian and teacher roles only where the user has explicitly identified the context; do not infer role from behavior.
- Preserve current free-text feedback, ratings, tags, and page targeting.
- Add structured, optional context such as "used at home" / "used in a classroom" only if it materially improves interpretation.
- Let adults report story, language/reading level, illustration, continuity, audio, educational value, or cultural/religious concerns.
- Keep child-facing feedback optional and extremely simple if retained at all; do not show quality scores or diagnostic questionnaires to children.
- Make it clear what is submitted and avoid silently attaching screenshots or other content.

Do not force a rating prompt after every book. Consider a dismissible, infrequent invitation for adult feedback, with a persistent way to report an issue when one occurs.

## 5. Privacy, safety, and data governance

This is a child-facing product. Before expanding telemetry or feedback analysis, conduct a focused privacy review with the actual data flows and applicable legal obligations in the launch markets.

Specific issues visible in the current implementation:

- Telemetry's shared contract intentionally excludes content and direct identifiers; preserve and test that boundary.
- The feedback queue can contain free-text messages, book title/ID, platform details, and optional screenshots. These fields need stricter handling than aggregate telemetry.
- Screenshots may accidentally contain personal information or story content. Keep screenshots opt-in, disclose them clearly, minimize resolution/size, restrict access, and define deletion/retention behavior.
- Free-text feedback may include names or other sensitive details even when the UI does not request them. Treat it as untrusted user content, restrict access, and avoid copying it into general-purpose analytics or third-party AI calls by default.
- Use pseudonymous installation/book references where correlation is needed. Keep identity mapping separate and access-controlled.
- Define retention periods and deletion behavior for feedback, screenshots, event data, and derived aggregates.
- Restrict admin access by role and audit access to raw feedback.
- Do not use children's reading behavior to infer sensitive attributes or make consequential decisions.
- Do not use telemetry for advertising or unrelated profiling.
- Document consent/notice, lawful basis, parent/guardian controls, and applicable child-privacy requirements before expanding collection.

The Improvement Advisor should normally operate on aggregated counts, normalized tags, evaluator outputs, and redacted examples. Any use of raw feedback or story content for model analysis should require an explicit, documented purpose and access policy.

## 6. Quality evaluation: measure the output, not just the pipeline

Introduce a versioned evaluation contract for generated books and relevant stages. Separate objective validation from model judgment.

### Deterministic checks

Examples:

- Required book/page fields exist and conform to schemas.
- Expected page count and asset references are present.
- Generation completed and assets can be loaded.
- Text is within configured length bounds.
- Required constraints from the existing Story Bible are represented in structured form where feasible.
- No forbidden or malformed output patterns identified by explicit rules.

Rules should be age/language aware. Sentence length or vocabulary frequency is a signal, not a universal definition of reading difficulty.

### AI-assisted evaluation

Use a separate evaluator prompt/model configuration to assess dimensions that require judgment, for example:

- Story coherence and structure.
- Age appropriateness and clarity.
- Naturalness and engagement.
- Continuity with the existing Story Bible.
- Educational value and whether the intended lesson is forced.
- Language quality (with language-specific criteria).
- Illustration/story alignment, if a reliable visual evaluation path is available.

Require structured findings: dimension, severity, affected page/stage, concise evidence, confidence, and suggested repair. Do not accept an unexplained numeric score as evidence.

### Human-reviewed reference set

Build a small, representative set of human-reviewed books/examples before using AI scores as a production gate. Include Arabic and English, age bands, genres, and known failure cases. For sensitive cultural or religious claims, use appropriately qualified human review and trusted references; an LLM score is not proof of correctness.

Track evaluator false positives and false negatives. Calibrate thresholds against human judgments. Begin in shadow/report-only mode.

### Avoid false precision

Do not publish a single 0–100 "quality score" as though it were objective until it is validated. Prefer dimension-level outcomes, severity, evidence, and evaluator confidence. Safety-critical failures should be treated as explicit blockers, not averaged away by strong scores elsewhere.

## 7. Improvement Advisor behavior

The Advisor should identify patterns and propose experiments, not implement changes.

Each recommendation should contain:

1. Problem statement.
2. Evidence window and sample size.
3. Affected age bands, languages, tasks, model/prompt/pipeline versions.
4. Baseline rate and trend, including uncertainty.
5. Related human feedback themes.
6. Candidate root causes, clearly marked as hypotheses.
7. A narrowly scoped proposed change.
8. Benchmark cases and success/failure criteria.
9. Estimated quality, cost, and latency impact.
10. Risks, privacy implications, and rollback plan.

Example:

> **Finding:** Arabic early-reader outputs have a higher rate of evaluator-flagged vocabulary complexity than the current English baseline.  
> **Evidence:** Compare like-for-like age band, genre, page count, prompt version, and evaluator version; show denominator and confidence interval.  
> **Corroboration:** Summarize matching adult feedback tags/comments only after access and redaction rules are applied.  
> **Proposal:** Test a revised Arabic early-reader instruction against the current prompt on a fixed benchmark.  
> **Decision:** Keep the existing prompt unless the candidate improves human-reviewed quality without unacceptable cost or latency regression.

Do not infer causation from correlation. A higher report rate may reflect a UI change, a different user cohort, or greater willingness to report rather than a real quality regression.

## 8. Experiment and release workflow

Use the existing bake-off CLI as the execution foundation, then add evaluation where the current suites lack it.

Recommended workflow:

1. Freeze a baseline: model, provider, prompt, skills, pipeline, evaluator, and benchmark dataset versions.
2. Run the current benchmark at least three times where stochastic variation matters; report each run and aggregate results. Use fixtures/mocks for deterministic checks.
3. Compare candidate and baseline on the same inputs and settings.
4. Have human reviewers assess a representative subset, blinded to candidate identity where practical.
5. Report quality by dimension, pass/failure examples, cost source, tokens, latency, retry/repair rate, and sample size.
6. Reject candidates that improve a cosmetic score while materially worsening safety, correctness, or user experience.
7. Require explicit human approval before rollout.
8. Roll out gradually with a kill switch and rollback path.
9. Monitor post-release outcomes and compare against the pre-release baseline.

All benchmark runs must use test credentials, controlled budgets, synthetic or approved fixtures, and non-production data. Do not generate load against production or use real child data for experiments without explicit approval and safeguards.

## 9. Admin Console: Improvement Inbox

Prefer extending the existing Admin Console over building a separate application.

A useful first version could contain:

- **Recurring issues:** normalized failure/feedback themes with counts and denominators.
- **Quality trends:** evaluator outcomes by age band, language, task, and version.
- **Operational trends:** generation failures, latency, cost, retries, and repair rates.
- **Feedback triage:** existing individual reports, tags, ratings, and page references with appropriate access controls.
- **Recommendations:** evidence-backed proposals with confidence and links to affected benchmark cases.
- **Experiments:** baseline/candidate results, approval status, owner, and rollback notes.

Keep aggregate analytics separate from raw feedback. Make every chart expose its time window, sample size, and filters. Suppress or combine small cohorts to reduce re-identification risk.

## 10. Phased implementation recommendation

### Phase 0 — Verify and document (no behavior change)

- Trace existing telemetry and feedback end-to-end: renderer, IPC, queues, API dispatcher, persistence, admin API, and UI.
- Confirm retry, deduplication, retention, deletion, authorization, and failure behavior.
- Document current event taxonomy and feedback taxonomy.
- Identify which quality/repair events are already recorded versus merely proposed.
- Review screenshots/free text for privacy and access-control risks.
- Confirm benchmark repeatability, safe credentials, budgets, and output retention.

**Exit criteria:** an accurate data-flow map, gap list, privacy review, and baseline report. No new collection.

### Phase 1 — Measurement foundations

- Define a versioned evaluation result schema.
- Add only missing version identifiers and normalized stage outcomes.
- Create a human-reviewed benchmark set and scoring rubric.
- Extend the existing bake-off to include deterministic checks and evaluator comparisons.
- Run evaluator in shadow mode; do not block book delivery.

**Exit criteria:** reproducible baseline, known evaluator limitations, and evidence that evaluation results correlate reasonably with human review.

### Phase 2 — Admin insights

- Aggregate existing feedback, telemetry, and usage data.
- Add quality trends and a basic Improvement Inbox to the existing Admin Console.
- Link findings to evidence and benchmark cases.
- Keep raw comments/screenshots behind existing or stronger admin access controls.

**Exit criteria:** an operator can identify a recurring issue and trace it to supporting evidence without manually joining unrelated data.

### Phase 3 — Controlled experiments

- Allow the Advisor to draft experiment proposals.
- Run candidate prompt/model/skill changes offline against the benchmark.
- Compare quality, safety, cost, latency, and reliability.
- Require human approval and gradual rollout.

**Exit criteria:** a repeatable change process with explicit acceptance criteria and rollback.

### Defer

- Separate microservice or event-streaming platform.
- Autonomous prompt/model/skill mutation.
- Fully automated online experimentation.
- Large multi-agent evaluator teams.
- Complex child engagement analytics.
- A universal quality score shown to end users.

## 11. Success measures

Choose metrics with denominators and segment them by comparable cohorts.

| Dimension | Candidate measure |
|---|---|
| Reliability | Generation success rate; failure rate by stage and normalized error |
| Efficiency | Median and p95 generation latency; cost per completed book; tokens and calls by task |
| Repairability | Fraction of books requiring repair; repairs per book; repair success rate |
| Story quality | Human-reviewed rubric outcomes and evaluator agreement |
| Age fit | Human-reviewed age-appropriateness outcomes by age band |
| Language | Human-reviewed quality by language; Arabic-specific rubric outcomes |
| Continuity | Story Bible/character continuity violations per evaluated book |
| Illustration | Human-reviewed story-image alignment and character consistency |
| Adult experience | Feedback themes, satisfaction distribution, and issue resolution time |
| Improvement process | Percentage of recommendations with reproducible evidence; experiment win/loss rate; regression rate |

Reading completion, page dwell time, repeat reads, and abandonment may be used as contextual product signals only. They must not be treated as direct measures of story quality or child satisfaction.

## 12. Key risks and mitigations

| Risk | Mitigation |
|---|---|
| Evaluator confidently approves poor content | Human-reviewed reference set, shadow mode, false-negative tracking, explicit safety gates |
| Evaluator over-flags good content | False-positive tracking, calibrated thresholds, human review |
| Feedback is biased/self-selected | Show sample sizes and source; never treat feedback as representative |
| Correlation mistaken for cause | Require controlled benchmark experiments before changing prompts/models |
| More telemetry creates privacy risk | Data minimization, allowlists, retention, access controls, redaction tests |
| Screenshots/free text contain sensitive data | Explicit opt-in, restricted access, retention/deletion policy, no default LLM ingestion |
| Advisor recommendations create churn | Require evidence, confidence, owner, expected impact, and human approval |
| Cost grows due to evaluator calls | Sample strategically, use deterministic checks first, cap calls and budgets |
| Prompt/model changes regress another language or age band | Cross-segment regression suite and gradual rollout |
| New architecture duplicates existing systems | Extend current modules and admin console; add separate infrastructure only with measured need |

## 13. Open questions to resolve during Phase 0

- What exact database tables and retention policies back telemetry, usage, feedback, and generation records?
- Are feedback submissions deduplicated and retried safely across offline/online transitions?
- Which adult/child role distinctions exist in the current product and authorization model?
- Is screenshot data encrypted at rest, access-audited, and covered by deletion workflows?
- Can feedback be deleted by the submitting user or administrator, and how are derived aggregates handled?
- Which generation stages currently emit stable prompt/model/pipeline version identifiers?
- Are repair attempts and evaluator results persisted, or only visible in local execution?
- What current bake-off cases have human-reviewed expected outcomes?
- What are the actual launch jurisdictions and corresponding child-privacy requirements?

These are investigation items, not assumptions. Resolve them before expanding data collection or using production telemetry to train/evaluate external models.

## 14. Final recommendation

**Proceed with a reuse-first Quality & Improvement Loop. Do not create a new standalone service now.**

The highest-value next step is Phase 0: trace the existing data paths and establish what is already captured, how it is protected, and what is missing. Then add a versioned evaluation result and human-reviewed benchmark to the existing bake-off. Only after those results are trustworthy should Bushi add quality trends and an Improvement Inbox to the current Admin Console.

The product principle should remain:

**Children use Bushi to enjoy stories. Parents and teachers can optionally help us improve them. Bushi measures its own reliability and quality. The team reviews evidence and approves improvements.**

That gives Bushi a continuous improvement capability without burdening children, duplicating existing infrastructure, or allowing an AI system to change production behavior unchecked.

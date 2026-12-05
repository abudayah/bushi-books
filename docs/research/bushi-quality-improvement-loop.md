# Bushi Intelligence Platform
## Target architecture for AI quality, product learning, and continuous improvement

**Status:** Architecture proposal and implementation roadmap  
**Product stage:** Development / early pilot  
**Architecture direction:** AWS-native, event-driven, AI-assisted, provider-agnostic  
**Source of truth:** This repository, versioned infrastructure, benchmark datasets, and approved experiment records

---

## 1. Executive direction

Bushi Books is an AI-native storybook product for children and the adults who guide them. It creates illustrated chapter books and graphic novels, supports English and Arabic, and runs as a local-first Electron application backed by an AWS cloud platform.

The next architectural step is not another analytics page or a larger feedback form. It is to build a **Bushi Intelligence Platform**: a system that observes how the product behaves, evaluates the books it creates, finds recurring weaknesses, discovers likely causes, experiments with improvements, and turns successful changes into reviewable product changes.

The intended loop is:

1. **Observe:** capture product, generation, quality, reliability, cost, and voluntary adult-feedback signals.
2. **Evaluate:** assess generated books and individual stages using deterministic checks, model-based evaluation, and human review.
3. **Understand:** identify patterns across language, age band, genre, task, model, prompt, skill, and pipeline version.
4. **Investigate:** use AI analysts to explore evidence and form testable hypotheses.
5. **Experiment:** run controlled, repeatable comparisons using fixed benchmark datasets and isolated AWS environments.
6. **Improve:** generate proposed changes to prompts, skills, validators, routing, and application code.
7. **Approve and release:** open pull requests with evidence and benchmark results; retain human control over merge and production rollout.
8. **Learn again:** measure whether a released change actually improved outcomes.

This should be an ambitious architecture. Bushi is still in development, so this is the right time to replace early implementation choices instead of protecting them with unnecessary compatibility layers. We can restructure the generation runtime, persistence boundaries, API contracts, and operating model while the product and data volume are still manageable.

The ambition is **not** to create dozens of microservices or use every AWS product. It is to build a coherent platform in which each AWS service has a clear job and the important workflows are durable, observable, testable, and replaceable.

### Core architectural decisions

- Keep **AWS Amplify Gen 3** as the product control plane: web hosting, admin authentication, managed PostgreSQL, and the existing administration experience.
- Move long-running generation out of the synchronous Next.js request path into an **asynchronous AWS workflow platform** built around API Gateway, Step Functions, Lambda, EventBridge, SQS, and S3.
- Make **Amazon Bedrock** a first-class part of the AI platform for model access, evaluations, prompt optimization, and guardrails, while retaining a provider-neutral adapter layer for Gemini, Alibaba, image providers, and speech providers.
- Create a versioned **quality data plane** using EventBridge, Amazon Data Firehose, S3, AWS Glue, and Athena.
- Build a real **evaluation and experimentation system**, not just a model leaderboard.
- Add an AI-powered **Quality Analyst** that can investigate trends, draft experiment proposals, and open GitHub pull requests, but cannot merge or deploy its own changes.
- Keep generated books local-first. Cloud storage for book assets, evaluation artifacts, or synchronized copies must have an explicit product and data-retention purpose.
- Treat parent and teacher feedback as important evidence, not as a burden placed on children or as a representative sample of every user.

---

## 2. Product and engineering outcomes

The platform should optimize for product outcomes rather than infrastructure adoption.

| Outcome | What Bushi should be able to answer |
|---|---|
| Story quality | Are stories coherent, engaging, complete, and appropriate for the intended reading level? |
| Arabic quality | Is the Arabic natural, correctly formed, appropriately vocalized, and consistent with the intended language level? |
| English quality | Is the writing natural, readable, age-appropriate, and free of structural or grammar problems? |
| Continuity | Do characters, settings, visual identity, and story facts remain consistent across pages and chapters? |
| Illustration quality | Do images match the story, maintain character identity, and follow the intended visual style? |
| Audio quality | Is narration accurate, complete, natural, well paced, and synchronized where timestamps are available? |
| Safety and values | Does the output satisfy the product's child-safety rules and the curated cultural or religious requirements applicable to that book? |
| Product experience | Can a child and their parent or teacher create, read, and export a book without being interrupted by backend complexity? |
| Reliability | Which stage fails, why does it fail, and can the workflow recover without duplicate provider charges or lost work? |
| Efficiency | What does a completed book cost, which stages dominate cost, and where can caching or model routing help? |
| Improvement velocity | Can we identify a real quality problem, reproduce it, test a fix, and ship the fix with evidence? |

### North-star measures

Track a balanced set of measures:

- Human-reviewed quality by dimension, language, age band, and book format.
- Evaluator agreement with human reviewers, including false positives and false negatives.
- Generation completion and failure rates by stage.
- Repair frequency and repair success rate.
- Character and story continuity defect rate.
- Arabic and English language-quality defect rates.
- Image/story alignment and character-consistency outcomes.
- TTS pronunciation, completeness, and playback-quality outcomes.
- Cost per completed book and per generation stage.
- Median and p95 generation latency.
- Feedback issue rate, feedback resolution time, and recurring issue rate.
- Experiment win rate, regression rate, and time from finding to verified improvement.

Reading completion, dwell time, and repeat reads can provide product context. They are not direct measurements of story quality, child satisfaction, or educational value.

---

## 3. Current repository baseline

The current codebase is a useful starting point, but it is not yet the target platform.

The following describes the architecture visible in the repository at the time this document was written. It is a baseline to evolve, not a constraint to preserve.

| Area | Current implementation | Target direction |
|---|---|---|
| Desktop product | Electron, React, local profiles, local library, offline reading and PDF export | Preserve local-first reading and local book ownership; improve cloud job coordination and optional asset synchronization |
| Cloud control plane | Amplify Gen 3, Next.js application, managed PostgreSQL, Better Auth for administration | Keep Amplify Gen 3 for administration, identity, configuration, entitlements, and transactional metadata |
| Cloud request handling | Route handlers delegate to a shared HTTP dispatcher | Keep the dispatcher for short control-plane operations; move generation execution to dedicated asynchronous workers |
| Generation API | Long-running generation request with SSE and recovery through an idempotency record | Replace with a job-oriented API backed by Step Functions |
| AI provider layer | Server-side provider router with Alibaba, Gemini, Bedrock, image, and TTS adapters | Keep a provider-neutral interface; move invocation into isolated worker roles and improve credential handling |
| Generation pipeline | Bounded story planning, deterministic validation, limited repair, progressive image generation | Turn each meaningful stage into an observable workflow step with independent retry, limits, evaluation, and artifacts |
| Product telemetry | Privacy-conscious funnel events and offline event queue | Expand into versioned domain events and a durable analytics pipeline |
| Feedback | General adult feedback, ratings, page-level reports, local queue, and admin review | Keep the existing user experience where useful; build feedback triage and quality correlation into the intelligence platform |
| Persistence | Amplify-managed PostgreSQL stores activation, configuration, usage, telemetry, feedback, and generation metadata | Keep relational control-plane records in PostgreSQL; place media and large artifacts in S3 |
| Evaluation | CLI bake-off for text, image, spot, and TTS comparisons | Evolve into a versioned benchmark, multi-dimensional evaluation, human review, and experiment orchestration |
| Administration | Cloudscape console with activation, routing, usage, analytics, and feedback | Add quality operations, benchmark management, experiment review, recommendations, and rollout controls |

Relevant source locations include:

- Architecture: docs/ARCHITECTURE.md
- Cloud request runtime: cloud/src/server/runtime.ts
- HTTP dispatcher: cloud/src/server/httpDispatcher.ts
- PostgreSQL connector and store: cloud/src/server/db/
- Provider abstraction and model registry: cloud/src/server/core/provider.ts and modelRegistry.ts
- Shared telemetry: src/shared/telemetry.ts and src/renderer/lib/telemetry.ts
- Feedback: src/shared/readerFeedback.ts, src/main/store/feedbackQueue.ts, and cloud/src/components/FeedbackSection.tsx
- Analytics and usage: cloud/src/components/AnalyticsSection.tsx and UsageSection.tsx
- Existing benchmark: scripts/bakeoff.mjs and scripts/BAKEOFF.md

### Gaps to close

The present implementation does not yet provide the complete platform described here:

1. Generation is still coupled to a request/response execution path rather than being a fully asynchronous, durable workflow.
2. The system has generation idempotency, but the entire pipeline does not yet have a consistent job, stage, artifact, and event model.
3. Production usage telemetry is not the same thing as a quality dataset. We need evaluation results and human-reviewed examples with explicit provenance.
4. The benchmark compares provider behavior, but it needs a stable golden dataset, independent evaluator versions, human calibration, and experiment records.
5. Operational analytics, feedback, and model usage need a shared correlation model without copying raw child content into general-purpose analytics.
6. There is no complete automated process that turns a recurring quality issue into a tested proposal and a reviewable source change.
7. Provider credentials and AWS permissions should move toward workload IAM roles and Secrets Manager, rather than relying on long-lived AWS access keys in application environment variables.
8. Long-running generation should not depend on a Next.js request remaining open or on an SSE connection staying alive.

These are development opportunities, not reasons to keep the existing boundaries.

---

## 4. Target architecture

The target is organized into four cooperating planes:

1. **Product control plane:** identities, entitlements, configuration, metadata, administration, and experiment records.
2. **Generation data plane:** asynchronous generation, stage workers, provider calls, media storage, retries, and delivery.
3. **Quality intelligence plane:** product events, evaluation, feedback analysis, trend detection, and quality datasets.
4. **Experiment and improvement plane:** benchmark execution, model/prompt optimization, AI investigation, pull requests, and human-approved releases.

### 4.1 Logical architecture

~~~mermaid
flowchart TB
  subgraph Client["Product clients"]
    Electron["Electron app<br/>Local library and reader"]
    AdminUser["Parent / teacher / operator"]
  end

  subgraph Control["Amplify Gen 3 - Product control plane"]
    Amplify["Next.js Admin Console<br/>Better Auth"]
    PG[("Managed PostgreSQL<br/>Entitlements, config, jobs,<br/>feedback, experiments")]
  end

  subgraph Runtime["AWS generation data plane"]
    APIGW["API Gateway HTTP API<br/>Versioned job API"]
    Ingress["Ingress Lambda<br/>Auth, quota, idempotency"]
    SFN["Step Functions Standard<br/>Generation workflow"]
    Workers["Lambda stage workers<br/>Outline, story, validation,<br/>image, TTS, finalization"]
    SQS["SQS queues and DLQs<br/>Provider buffering / async tasks"]
    EB["EventBridge domain bus"]
    S3[("Amazon S3<br/>Assets and workflow artifacts")]
    AI["Provider adapters<br/>Bedrock, Gemini, Alibaba,<br/>image and speech vendors"]
  end

  subgraph Intelligence["Quality intelligence plane"]
    EvalSFN["Step Functions<br/>Evaluation workflow"]
    Validators["Deterministic validators"]
    Judge["Bedrock Evaluations /<br/>custom LLM judges"]
    Feedback["Feedback normalization<br/>and privacy controls"]
    Firehose["Amazon Data Firehose"]
    Lake[("S3 analytics data lake")]
    Catalog["AWS Glue Data Catalog"]
    Athena["Amazon Athena"]
  end

  subgraph Improvement["Experiment and improvement plane"]
    Analyst["Quality Analyst<br/>Bedrock / AgentCore"]
    Experiments["Experiment workflows<br/>Step Functions"]
    Benchmark[("Versioned benchmark<br/>and human-reviewed dataset")]
    Git["GitHub pull requests<br/>Prompts, skills, validators,<br/>and application changes"]
  end

  Electron -->|"Start / poll generation"| APIGW
  APIGW --> Ingress
  Ingress <-->|"Entitlements and job metadata"| PG
  Ingress --> SFN
  SFN --> Workers
  Workers --> SQS
  SQS --> Workers
  Workers <--> AI
  Workers <--> S3
  Workers --> EB
  SFN -->|"Status and result metadata"| PG
  SFN -->|"Generation complete / failed"| EB
  S3 -->|"Presigned download / sync"| Electron

  EB --> EvalSFN
  EvalSFN --> Validators
  EvalSFN --> Judge
  EvalSFN --> PG
  EvalSFN --> EB
  EB --> Feedback
  EB --> Firehose
  Firehose --> Lake
  Lake --> Catalog
  Catalog --> Athena
  AdminUser --> Amplify
  Amplify <-->|"Admin and product metadata"| PG
  Amplify --> Analyst
  Athena --> Analyst
  Benchmark --> Experiments
  Analyst --> Experiments
  Experiments --> SFN
  Experiments --> Benchmark
  Experiments --> Git
  Git -->|"Human-approved change"| Amplify
~~~

The diagram is logical. It does not require one Lambda per tiny function or a separate deployable for every box. Related stage handlers can live in one worker package initially while retaining clear task boundaries.

### 4.2 Plane responsibilities

| Plane | Owns | Must not own |
|---|---|---|
| Product control | Account/admin access, activation, quotas, routing configuration, job metadata, prompt/skill references, feedback records, experiment approvals | Large media blobs, long-running generation execution, raw high-volume analytics |
| Generation data | Workflow execution, task concurrency, retries, provider calls, artifacts, job progress, result delivery | Admin identity, the source of truth for activation policy, experiment approval |
| Quality intelligence | Event normalization, evaluation results, quality datasets, feedback themes, quality trends | Silent changes to production prompts, routing, or product behavior |
| Experiment and improvement | Benchmark versions, experiment definitions/results, AI recommendations, candidate diffs, release evidence | Automatic merging or deployment to production |

---

## 5. AWS service architecture

Use AWS services because they solve specific distributed-system responsibilities, not because an architecture diagram looks more impressive with more icons.

### 5.1 Core AWS services

| Service | Responsibility in Bushi | Priority |
|---|---|---|
| AWS Amplify Gen 3 | Existing Next.js admin hosting, Better Auth, managed PostgreSQL, environment branches, integration management | Keep and extend |
| Amazon API Gateway HTTP API | Stable, versioned desktop job API for start, status, cancellation, and result metadata | Core target |
| AWS Lambda | Authentication, quota checks, workflow ingress, generation stages, validation, provider adapters, event normalization | Core target |
| AWS Step Functions Standard | Durable generation orchestration, retries, parallel page work, checkpoints, failure handling, cancellation, and execution history | Core target |
| Amazon EventBridge | Domain event bus for generation, feedback, quality, experiment, and release events | Core target |
| Amazon SQS | Buffer provider work and background processing; isolate retries and dead-letter queues | Core target where buffering is needed |
| Amazon S3 | Generated assets, intermediate artifacts, evaluation samples, benchmark datasets, and analytics lake | Core target |
| Amazon Bedrock | First-class AWS model provider, model evaluation, prompt optimization, and guardrails | Core AI capability |
| Amazon Data Firehose | Deliver normalized event streams to S3 without building and operating a custom ingestion service | Core intelligence capability |
| AWS Glue Data Catalog | Catalog event and evaluation datasets stored in S3 | Core intelligence capability |
| Amazon Athena | Query quality, cost, reliability, and experiment datasets without operating a warehouse | Core intelligence capability |
| Amazon CloudWatch | Logs, metrics, dashboards, alarms, workflow monitoring, and cost/latency alerts | Core target |
| AWS X-Ray / OpenTelemetry | Trace a generation across API ingress, workflow stages, provider calls, and evaluation | Core target |
| AWS Secrets Manager | Store third-party provider credentials and integration secrets | Core security capability |
| AWS KMS | Encrypt S3 artifacts, sensitive data, and secrets with managed keys | Core security capability |
| Amazon CloudFront | Deliver large generated assets efficiently where remote asset access is enabled | Add when asset delivery needs it |

### 5.2 Services to add when the workload justifies them

| Service | Potential use | Trigger for adoption |
|---|---|---|
| Amazon Bedrock AgentCore Runtime | Host the Quality Analyst or specialized internal agents with isolated execution and observability | When the analyst requires multi-step tool use and independent runtime controls |
| Amazon Bedrock AgentCore Gateway | Expose approved analytics, benchmark, and GitHub tools to internal agents | When tool governance and multiple internal agents become important |
| Amazon Bedrock AgentCore Identity / Policy | Govern an agent's access to AWS resources and third-party tools | Before granting agents meaningful operational tool access |
| Amazon QuickSight | Rich operator-facing reports over the quality data lake | When the Admin Console is no longer sufficient for exploration |
| AWS Fargate | Heavy media processing or workloads that do not fit Lambda's execution model | When profiling proves Lambda is a poor fit |
| Amazon DynamoDB | Very high-throughput ephemeral coordination or low-latency key-value workloads | When PostgreSQL or workflow execution state becomes a measured bottleneck |
| Amazon Kinesis Data Streams | High-throughput event streaming and multiple independent streaming consumers | When EventBridge and Firehose no longer meet throughput or replay requirements |

Do not add EKS, a large data warehouse, OpenSearch, or a second transactional database in the first implementation. PostgreSQL is adequate for transactional product data; S3 and Athena provide a simple analytical foundation.

### 5.3 Infrastructure as code and Amplify integration

Keep the Amplify application and its backend configuration in the repository. Define the additional AWS data-plane resources in a separately managed infrastructure package, preferably AWS CDK, under a directory such as infra/aws/.

The infrastructure package should define:

- API Gateway routes and ingress Lambda.
- Step Functions state machines and execution roles.
- SQS queues, redrive policies, and DLQs.
- EventBridge bus, schemas, and routing rules.
- S3 buckets, lifecycle policies, encryption, and access policies.
- Firehose delivery streams, Glue catalog objects, and Athena workgroups.
- CloudWatch alarms, dashboards, and trace configuration.
- IAM policies and Secrets Manager references.

Use Amplify Gen 3 first-party integrations where they fit, such as S3 and Bedrock. Use custom integrations or an authenticated API boundary for additional AWS resources. Keep worker permissions in worker execution roles. Do not solve service integration by granting the entire web application broad access to every AWS resource.

Every environment should have isolated resources and data. Preview environments must not write to production buckets, event buses, job queues, or datasets.

---

## 6. Asynchronous generation platform

Generation is the most important architectural change.

### 6.1 Replace the long-running request with a job API

The desktop should submit a generation command and receive a durable job identifier. It should not need to keep an HTTP request or SSE connection open for the entire generation.

Proposed API:

| Method | Route | Responsibility |
|---|---|---|
| POST | /v2/generations | Validate request, reserve quota, create job, start workflow, return generation ID |
| GET | /v2/generations/{generationId} | Return status, completed stages, progress, and result manifest |
| POST | /v2/generations/{generationId}/cancel | Request cancellation where the workflow can safely stop |
| GET | /v2/generations/{generationId}/result | Return result metadata and authorized asset-download information |
| POST | /v2/events | Accept privacy-scrubbed product events |
| POST | /v2/feedback | Accept voluntary parent/teacher feedback |

The API should return quickly after durable job creation. The desktop can poll with exponential backoff. A push mechanism can be introduced later if polling proves insufficient.

The existing /generate SSE path should be treated as a migration path, not the future architecture. Once the Electron client and the early pilot have moved to the job API, remove the old execution path instead of maintaining two permanent generation systems.

### 6.2 Generation workflow

Use a Step Functions Standard workflow to represent the complete generation lifecycle.

~~~mermaid
flowchart TD
  Start["Generation request accepted"] --> Quota["Validate activation and reserve quota"]
  Quota --> Plan["Generate outline and Story Bible"]
  Plan --> Draft["Generate complete story plan"]
  Draft --> Validate["Deterministic text and structure checks"]
  Validate --> Decision{"Validation passed?"}
  Decision -->|"No, repairable"| Repair["Targeted repair"]
  Repair --> Validate
  Decision -->|"No, blocked"| Fail["Record terminal failure"]
  Decision -->|"Yes"| Fanout["Create visual and audio tasks"]
  Fanout --> Images["Generate cover and page images<br/>with bounded concurrency"]
  Fanout --> Audio["Generate narration where requested"]
  Images --> Assets["Validate, store, and index assets"]
  Audio --> Assets
  Assets --> Final["Build result manifest"]
  Final --> Persist["Persist status and result metadata"]
  Persist --> Quality["Publish BookReady event"]
  Persist --> Complete["Deliver completion to desktop"]
~~~

Responsibilities:

1. **Ingress:** authenticate the installation, check activation-group capabilities, reserve quota, enforce idempotency, and persist the job.
2. **Planning:** produce the outline, Story Bible, characters, structure, and generation plan.
3. **Drafting:** produce the story in the requested language and format.
4. **Validation:** run schema, content, length, language, Arabic tashkeel, and product-specific deterministic checks.
5. **Repair:** retry only the failing stage or page within explicit limits. A repair must be observable and must not silently restart the entire book.
6. **Asset fan-out:** generate independent cover, page, spot illustration, and audio tasks with bounded concurrency.
7. **Asset validation:** verify media type, dimensions, integrity, content policy, and expected associations.
8. **Finalization:** build a versioned result manifest and update the job state.
9. **Publication:** emit BookReady or GenerationFailed events and make the result available to the desktop.

Use Step Functions Map states with explicit concurrency limits for independent pages. Use SQS where provider rate limits, provider-specific backpressure, delayed retries, or independent worker pools justify queue buffering. Configure dead-letter queues and replay procedures for tasks that cannot be processed automatically.

### 6.3 Generation state and artifacts

Do not put full prompts, full stories, base64 images, or audio blobs in Step Functions state. Pass identifiers and S3 object references.

Suggested job state:

- generationId
- idempotencyKey
- activationGroupId
- installationId
- task and requested output format
- status and current stage
- completed stage identifiers
- prompt, skill, model, pipeline, and policy versions
- input and output artifact references
- quota reservation and usage totals
- workflow execution ARN
- error code and safe error summary
- createdAt, updatedAt, completedAt

Keep relational metadata and transactional state in Amplify PostgreSQL. Keep large objects and immutable stage artifacts in S3.

Each stage should write a structured artifact manifest with content hashes and version identifiers. A retry should be able to distinguish an existing valid artifact from one produced by an earlier or incompatible generation version.

### 6.4 Failure handling and billing

- Use the idempotency key for client retries and workflow start protection.
- Make every worker stage idempotent or explicitly record why it cannot be.
- Persist provider request IDs and usage wherever available.
- Track provider cost for failed attempts where the provider charged for the call.
- Distinguish retryable network failures, provider throttling, content rejections, invalid results, and internal failures.
- Use bounded exponential backoff and provider-specific concurrency limits.
- Do not retry policy rejections as though they were transient network failures.
- Expose a useful error state to the desktop without exposing internal secrets or provider credentials.
- Preserve a job history for debugging and reconciliation.

### 6.5 Local-first delivery

Cloud orchestration does not mean the product should become cloud-dependent.

The desktop remains responsible for the local library, reading experience, offline access, and PDF export. The workflow can keep cloud artifacts temporarily and return a manifest or authorized download URLs. The desktop downloads the required assets, verifies them, stores them in the local book directory, and marks the local book ready.

Remote asset synchronization can be an explicit future capability. Do not silently convert the local library into a cloud-hosted user-content database.

---

## 7. Event and product intelligence platform

A quality system needs reliable events with stable semantics and consistent correlation.

### 7.1 Domain event model

Use a versioned event envelope:

~~~json
{
  "eventId": "uuid",
  "schemaVersion": 1,
  "eventType": "generation.stage_completed",
  "occurredAt": "ISO-8601 timestamp",
  "environment": "dev",
  "correlationId": "generation-id",
  "traceId": "trace-id",
  "source": "bushi.generation",
  "subject": "generation-id",
  "payload": {
    "stage": "story_validation",
    "status": "passed",
    "durationMs": 1250,
    "pipelineVersion": "pipeline-version"
  }
}
~~~

The example is illustrative. The actual contract should be a typed, validated schema shared by the desktop, API, workers, and analytics consumers.

Initial event families:

| Family | Events |
|---|---|
| Generation | GenerationRequested, GenerationStarted, GenerationStageStarted, GenerationStageCompleted, GenerationStageFailed, GenerationRepairAttempted, GenerationCompleted, GenerationCancelled |
| Assets | AssetRequested, AssetGenerated, AssetRejected, AssetStored, AssetDownloadCompleted |
| Usage | ModelInvocationStarted, ModelInvocationCompleted, ModelInvocationFailed, ProviderFallbackUsed, UsageRecorded |
| Product | AppSessionStarted, WizardCompleted, ReaderOpened, ReaderCompleted, TTSPlayed, PDFExported |
| Feedback | FeedbackSubmitted, PageIssueReported, RatingSubmitted, FeedbackTriaged, FeedbackResolved |
| Quality | QualityEvaluationRequested, QualityEvaluationCompleted, QualityFindingCreated, QualityReviewCompleted |
| Experiment | ExperimentCreated, ExperimentStarted, ExperimentCompleted, ExperimentApproved, ExperimentRejected |
| Release | CandidateChangeCreated, PullRequestOpened, CandidateApproved, CandidateReleased, CandidateRolledBack |

### 7.2 Event transport

- The desktop keeps a local retry queue so temporary connectivity failures do not interrupt product use.
- The API validates and normalizes incoming events.
- The backend publishes domain events to a custom EventBridge bus.
- EventBridge rules route events to the consumers that need them.
- SQS buffers background consumers and isolates retry behavior.
- Amazon Data Firehose delivers analytics events to S3.
- Step Functions starts evaluation and experiment workflows from selected events.

Use transactional outbox semantics where a database update and event publication must not diverge. Consumers must tolerate duplicate deliveries and be idempotent.

### 7.3 Analytics data lake

Organize S3 datasets by environment, data classification, event family, and date. Use Parquet or another analytics-efficient format where transformation is justified.

Suggested datasets:

- product_events
- generation_events
- model_usage
- provider_attempts
- quality_evaluations
- quality_findings
- feedback_aggregates
- experiment_results
- release_outcomes

Use Glue to catalog the datasets and Athena for exploratory queries and scheduled aggregations.

Do not store every raw event forever. Define lifecycle policies, retention, and deletion handling. Use partitioning that supports real query patterns; avoid installation IDs, child identifiers, or other high-cardinality values as open-ended partition keys.

---

## 8. Quality evaluation system

Bushi should evaluate the generated artifact, not just whether the API returned successfully.

### 8.1 Layered evaluation

Use four evaluation layers.

| Layer | Method | Coverage |
|---|---|---|
| L0: Structural | Schema, required fields, page counts, asset manifests, file validity, and deterministic invariants | Every generation |
| L1: Product rules | Age-band rules, language checks, Arabic validation, skill constraints, reference verification, and safety policy checks | Every relevant generation |
| L2: Model evaluation | Structured LLM-as-a-judge and multimodal evaluation for story, text, illustration, and audio dimensions | All alpha benchmark cases; risk-based or budget-controlled production sampling |
| L3: Human review | Parent/teacher and qualified editorial review, blinded benchmark comparisons, and adjudication of uncertain findings | Golden dataset, sensitive categories, disputed evaluator outcomes, and release candidates |

The evaluation result should be versioned independently from the generation result.

### 8.2 Evaluation dimensions

**Story and structure**
- Coherence and causality.
- Narrative arc and pacing.
- Character consistency.
- Repetition and unnecessary filler.
- Completeness and ending quality.
- Whether the lesson is integrated naturally rather than forced.

**Age and reading level**
- Vocabulary and sentence complexity.
- Appropriate subject matter.
- Clear transitions and understandable concepts.
- Page density and suitability for chapter books versus graphic novels.

**Arabic and English language**
- Grammar and naturalness.
- Consistent dialect/register decisions where applicable.
- Arabic script hygiene and tashkeel correctness.
- Avoidance of malformed mixed-language output.
- Correct language-specific typography and punctuation.

**Illustrations**
- Story-to-image alignment.
- Character identity across scenes.
- Visual style consistency.
- Layout and composition suitability.
- Absence of unwanted text, logos, or artifacts.

**Audio**
- Completeness and pronunciation.
- Arabic and English language correctness.
- Natural pacing and expressive delivery.
- Timestamps/alignment correctness where provided.
- Audio file integrity and playback compatibility.

**Safety and product values**
- Child-appropriate content.
- Compliance with explicit product policy.
- Accurate handling of curated cultural and religious material.
- Exact verification of quoted religious references against approved sources where required.

Model evaluation is not a substitute for qualified review of sensitive religious, cultural, or educational claims.

### 8.3 Structured evaluation result

Every evaluation should produce machine-readable findings with provenance:

~~~json
{
  "evaluationId": "uuid",
  "generationId": "generation-id",
  "datasetVersion": "golden-set-version",
  "evaluatorVersion": "evaluator-version",
  "pipelineVersion": "pipeline-version",
  "promptVersion": "prompt-version",
  "skillVersion": "skill-version",
  "model": "provider-and-model",
  "dimensions": {
    "story_coherence": {
      "verdict": "pass",
      "confidence": 0.91
    },
    "age_appropriateness": {
      "verdict": "review",
      "confidence": 0.74
    }
  },
  "findings": [
    {
      "dimension": "age_appropriateness",
      "severity": "medium",
      "pageIndex": 4,
      "reasonCode": "vocabulary_complexity",
      "evidenceRef": "s3-artifact-reference",
      "confidence": 0.74
    }
  ],
  "overallVerdict": "review"
}
~~~

The schema should also capture evaluator model/provider, guardrail version, evaluation cost, evaluation latency, and whether the evaluator had access to text, images, audio, or only metadata.

Do not collapse everything into an unvalidated 0–100 score. Preserve per-dimension evidence, severity, and confidence.

### 8.4 Shadow mode and progressive gates

During early development:

- Run deterministic checks on every generation.
- Run model-based evaluation on the synthetic and human-reviewed benchmark.
- Run model-based evaluation on all development and pilot outputs where budget and data permissions allow.
- Record evaluator findings without blocking the user experience unless a deterministic or explicitly critical safety rule fails.
- Compare evaluator findings with human judgments.

After calibration:

- Use deterministic checks as hard gates.
- Use calibrated high-severity safety findings as review or block conditions.
- Use quality findings to trigger targeted repair only where the repair action is well-defined.
- Use sampling and adaptive evaluation to control production cost.
- Keep uncertain or conflicting model judgments out of automatic release decisions.

### 8.5 Amazon Bedrock in the evaluation stack

Use Bedrock deliberately:

1. **Bedrock model evaluation:** evaluate Bedrock models and supported external model outputs using managed evaluation workflows where the task and supported data format fit.
2. **Custom evaluators:** create Lambda or LLM-as-a-judge evaluators for Bushi-specific criteria, including Arabic, visual continuity, story structure, and TTS.
3. **Advanced Prompt Optimization:** use Bedrock's evaluation-driven prompt optimization for supported Bedrock prompt/model combinations. Use Bushi's own experiment harness for Gemini, Alibaba, BFL, Recraft, Inworld, and any cross-provider comparison outside Bedrock's supported optimization path.
4. **Bedrock Guardrails:** apply suitable content, denied-topic, word, and sensitive-information policies to Bedrock invocation paths. Evaluate the guardrail configuration against Arabic and English fixtures before relying on it. Keep Bushi's own deterministic validators and content policy as independent controls.
5. **Provider-neutral scoring contract:** all provider adapters and evaluation paths must emit the same Bushi evaluation result schema so that the Admin Console can compare outcomes fairly.

AWS-managed evaluations are one capability in the platform, not the only evaluation system.

---

## 9. Golden datasets and human review

The benchmark must become a first-class product asset.

### 9.1 Dataset types

Maintain separate, versioned datasets:

- **Golden set:** human-reviewed examples with expected properties and review notes.
- **Regression set:** known historical failures and edge cases.
- **Safety set:** explicit examples for child-safety and product policy.
- **Language set:** Arabic and English examples across relevant age bands.
- **Visual set:** character and illustration continuity cases.
- **Audio set:** pronunciation, completeness, and voice-quality cases.
- **Synthetic scenario set:** generated fixtures for testing edge cases without reusing real child content.

Each dataset version should record its provenance, intended use, labels, review status, and approved data classification.

### 9.2 Human review workflow

Extend the Admin Console with a quality-review workspace:

- Show the book or artifact under review with the relevant context.
- Show model/evaluator verdicts separately from the candidate identity where practical.
- Let reviewers label dimensions, severity, page, and issue type.
- Capture reviewer disagreement and adjudication.
- Promote approved examples into the golden or regression set.
- Track dataset version and reviewer rubric version.
- Keep raw child content behind explicit authorization and retention controls.

Parents and teachers should not be asked to perform this editorial workflow. Their product feedback remains voluntary and lightweight. Qualified reviewers own benchmark annotation.

### 9.3 Evaluator calibration

Measure:

- Agreement between evaluator and human reviewer.
- False-positive and false-negative rates by dimension.
- Performance by language and age band.
- Confidence calibration.
- Drift when the evaluator model or rubric changes.
- Whether an evaluator is biased toward its own provider or writing style.

An evaluator cannot approve itself as the source of truth. Use independent human-reviewed cases and periodically compare different evaluator models.

---

## 10. Quality Analyst and agentic improvement

Bushi should have an AI-powered internal analyst that investigates quality and proposes changes. This is where the platform becomes more than dashboards.

### 10.1 Quality Analyst responsibilities

The analyst should be able to:

1. Detect a meaningful change in quality, reliability, cost, or user feedback.
2. Query Athena for relevant cohorts and time windows.
3. Correlate outcomes with model, provider, language, age band, genre, prompt, skill, and pipeline versions.
4. Read approved, redacted examples and relevant evaluation findings.
5. Compare the issue with golden and regression datasets.
6. Form competing root-cause hypotheses rather than assuming the first explanation is correct.
7. Propose a narrowly scoped experiment.
8. Run or request the experiment through Step Functions.
9. Summarize evidence, uncertainty, costs, and trade-offs.
10. Open a GitHub issue or pull request with the proposed change and experiment report.

Example investigation:

> Arabic early-reader stories have a higher rate of vocabulary-complexity findings after a prompt revision. Compare the same age band, book format, language, model, and evaluator version. Check whether the issue comes from the story prompt, a skill injection, or an upstream outline. Build a candidate prompt change and run the same examples against the baseline. Do not propose a release unless the candidate improves human-reviewed outcomes without introducing a regression in other age bands or languages.

### 10.2 Agent architecture

Use a bounded workflow around Amazon Bedrock and, when justified, Amazon Bedrock AgentCore.

- Step Functions controls the investigation lifecycle and approval boundaries.
- Bedrock provides model reasoning for summarization and hypothesis generation.
- AgentCore Runtime can host a tool-using analyst when dynamic multi-step reasoning is needed.
- AgentCore Gateway can expose approved tools such as Athena queries, benchmark retrieval, and GitHub issue/PR creation.
- AgentCore Identity and Policy should govern access when agents are granted access to AWS or third-party tools.
- AgentCore Observability and Evaluations can help monitor the analyst itself.

Do not introduce an autonomous multi-agent swarm as the default architecture. Start with one Quality Analyst backed by explicit workflow steps and narrow tools. Add specialized evaluators or agents only when an independent responsibility and measurable benefit justify them.

### 10.3 Agent permission model

The Quality Analyst may:

- Read aggregate production metrics.
- Read approved and redacted evaluation examples.
- Read versioned prompts, skills, validators, and benchmark cases.
- Run experiments in isolated development environments.
- Create experiment records.
- Open GitHub issues and pull requests.
- Attach reports and reproducible test results.

The Quality Analyst may not:

- Read unrestricted child profiles or private raw content by default.
- Export raw feedback or screenshots to arbitrary third-party tools.
- Read provider secrets.
- Change production routing or quotas.
- Merge its own pull requests.
- Publish a new production prompt or skill.
- Deploy production code or infrastructure.
- Disable safety checks or bypass benchmark requirements.

The agent's GitHub integration should be proposal-only. Its AWS role should not contain production deployment permissions.

---

## 11. Prompt, skill, and model lifecycle

Prompt and skill changes should become as rigorous as code changes.

### 11.1 Version everything

Each generation must identify the exact versions of:

- Prompt templates.
- Skills and skill compiler.
- Book schema and visual blueprint.
- Deterministic validators.
- Model/provider selection and routing configuration.
- Guardrail/policy configuration.
- Evaluation rubric and evaluator model.
- Generation pipeline.

Store version IDs and content hashes with each generation and evaluation record.

Git is the source of truth for application prompts, skills, validators, and policy definitions. Bedrock Prompt Management can hold versioned Bedrock-native prompt templates for runtime use where appropriate. Keep provider-neutral prompt definitions in source control and publish immutable runtime snapshots.

### 11.2 Candidate change lifecycle

1. A recommendation references a specific baseline version.
2. The analyst proposes a change in a branch.
3. The candidate passes formatting, lint, typecheck, and unit tests.
4. The benchmark runner evaluates the candidate.
5. The report compares baseline and candidate across all relevant dimensions.
6. Human reviewers inspect important differences and edge cases.
7. A reviewer approves or rejects the pull request.
8. A release is created with the exact prompt, skill, model, and validator versions.
9. The change is enabled for a controlled environment or pilot cohort.
10. Production metrics determine whether to keep, roll back, or revise it.

No mutable prompt should be edited directly in production without a versioned record and experiment evidence.

### 11.3 Prompt optimization

Use Bedrock Advanced Prompt Optimization where the candidate prompt and model are supported. It can compare prompt candidates and models using evaluation samples and a custom evaluator.

For non-Bedrock providers, keep a common Bushi evaluation harness. The harness should execute the same input fixtures, capture model outputs and usage, score the results with the same rubric, and generate comparable reports.

Prompt shortening and caching are also optimization candidates, but must be tested for output regressions rather than assumed to be harmless.

---

## 12. Experiment platform

An experiment is a first-class resource, not a one-off CLI command.

### 12.1 Experiment definition

Every experiment should pin:

- Experiment ID and owner.
- Hypothesis and problem statement.
- Baseline and candidate prompt/skill/pipeline/model versions.
- Benchmark dataset and evaluator versions.
- Target languages, age bands, formats, and generation tasks.
- Sample selection criteria.
- Repetition count and concurrency.
- Maximum provider calls and budget.
- Quality acceptance criteria.
- Cost and latency regression limits.
- Safety stop conditions.
- Human reviewer assignments and approval status.

### 12.2 Execution workflow

Use Step Functions to:

1. Validate the experiment definition and budget.
2. Freeze the benchmark dataset version.
3. Run baseline and candidate jobs in parallel where safe.
4. Perform at least three independent repetitions for stochastic comparisons unless a documented reason makes repetition unnecessary.
5. Run deterministic validators.
6. Run model-based evaluation.
7. Collect human review for the required sample.
8. Compare results and calculate uncertainty.
9. Check safety and regression constraints.
10. Persist the complete experiment report.
11. Generate a pull request or recommendation.
12. Wait for human approval before release.

### 12.3 Experiment outcomes

An experiment can be:

- **Win:** improves the intended quality dimensions and passes regression constraints.
- **Loss:** worsens a critical dimension or fails acceptance criteria.
- **Inconclusive:** insufficient evidence, conflicting evaluators, or too much variance.
- **Blocked:** benchmark, data, safety, or budget preconditions were not met.

Do not select a candidate only because it is cheaper or faster. The target is the best acceptable quality/cost/reliability trade-off.

### 12.4 No production load testing

Use synthetic data, approved fixtures, and dedicated development or staging credentials. Benchmark runs must be budgeted and must not create load against production or trigger high-severity operational alerts.

If a production experiment is later justified, make it a separately approved, low-volume cohort rollout with explicit monitoring and rollback controls.

---

## 13. Feedback and product learning

The feedback system should serve the parent/teacher relationship rather than turning children into test participants.

### 13.1 Feedback experience

Keep the existing lightweight suggestion, issue, rating, and page-level reporting flows where they are useful.

Investigate improvements such as:

- Better issue categories for story, language, reading level, image, continuity, audio, and cultural or religious concerns.
- Optional distinction between home and classroom use when the adult explicitly supplies that context.
- Direct references to the affected book, page, and generation version.
- Clear explanation of what is submitted.
- Explicit opt-in for screenshots or attachments.
- A clear way to report that a previous issue was fixed or remains unresolved.

Do not interrupt every reading session with a survey. Do not show children diagnostic scores, evaluator reasoning, or complex feedback forms.

### 13.2 Feedback normalization

Normalize feedback into a safe structure:

- Feedback type and normalized category.
- Severity when explicitly selected or reliably triaged.
- Book and page references where appropriate.
- Language and book format.
- Generation and pipeline version references.
- Submission timestamp and pseudonymous installation reference.
- Redaction status and access classification.
- Resolution state and operator notes.

Keep the original free-text record in a restricted store with retention and access controls. Do not make the raw text a default input to a general analytics or agent workflow.

### 13.3 Connect feedback to evaluation

A page report should be traceable to the exact generation and asset version. A recurring Arabic tashkeel report should be correlated with the language validator and the prompt/skill version. An illustration complaint should point to the model, visual prompt version, and image artifact.

This allows the platform to investigate the issue without requiring the parent or teacher to diagnose its technical cause.

---

## 14. Data architecture and privacy

Bushi creates content for children. Data governance is an architectural requirement.

### 14.1 Data classification

| Data | Classification | Default handling |
|---|---|---|
| Aggregate generation counts, latency, status, cost | Operational | EventBridge / Firehose / S3 analytics lake |
| Model/provider usage metadata | Operational | PostgreSQL for transactional reporting and S3 for analytical history |
| Pseudonymous job and installation references | Restricted operational | Correlation only; avoid direct identifiers in broad analytics |
| Book title, story text, prompts, child names, profile attributes | Sensitive product content | Local-first by default; cloud processing only for explicit product functionality and approved retention |
| Parent/teacher feedback free text | Restricted user content | Restricted storage, access control, retention, and redaction |
| Feedback screenshots and attachments | Restricted media | Explicit opt-in, isolated S3 prefix/bucket, limited access and lifecycle policy |
| Golden benchmark cases | Controlled evaluation data | Curated and approved; record provenance and intended use |
| Evaluator results and redacted examples | Controlled derived data | S3 and PostgreSQL with version and access metadata |
| Provider and service credentials | Secret | Secrets Manager and workload IAM |

### 14.2 Required safeguards

- Never send AWS credentials or provider API keys to the Electron client.
- Prefer IAM role credentials for Bedrock and AWS services; do not require long-lived AWS access keys in the application runtime.
- Store third-party provider API keys in Secrets Manager.
- Encrypt sensitive S3 buckets and databases at rest and in transit.
- Use private buckets and presigned URLs with short expirations.
- Keep raw feedback, screenshots, and approved benchmark content separate from general analytics.
- Redact free-text feedback before any permitted model analysis.
- Do not include story text, child names, raw ages, screenshots, or media in general telemetry.
- Apply least-privilege permissions to workers, operators, and AI agents.
- Record administrative access to sensitive feedback and media.
- Define retention, deletion, backup, and derived-data deletion behavior.
- Suppress or aggregate small cohorts in reporting.
- Document parent/guardian notice, consent, and applicable child-privacy requirements for launch markets before expanding collection.

### 14.3 Important Bedrock qualification

Bedrock Guardrails provide useful configurable filters, but they are not a complete child-safety or cultural-accuracy system. Guardrail performance and language support must be tested against Bushi's English and Arabic fixtures. Bushi's own policy, deterministic validators, curated references, and qualified human review remain necessary.

---

## 15. Reliability, security, and observability

### 15.1 Tracing

A generation should be traceable end to end using one correlation and trace model:

- Desktop request.
- API Gateway request ID.
- Generation ID.
- Step Functions execution ARN.
- Worker invocation IDs.
- Provider request IDs.
- S3 artifact references.
- Evaluation ID.
- Experiment ID, when applicable.

Use OpenTelemetry instrumentation and export supported telemetry to CloudWatch/X-Ray. Avoid logging full prompts, story text, child information, or secrets by default.

### 15.2 Dashboards and alarms

Create dashboards for:

- Generation request rate and completion rate.
- Workflow duration and failure rate.
- Stage duration and retry count.
- SQS queue depth and age of oldest message.
- DLQ depth.
- Provider throttle and error rate.
- Bedrock and external-provider cost.
- Cost per completed book.
- Evaluation latency and cost.
- Evaluator error and disagreement rates.
- Event ingestion lag.
- S3 artifact storage growth.
- Experiment success and regression rates.

Critical alarms should cover workflow failures, stuck jobs, quota anomalies, provider outages, DLQ growth, and unexpected cost increases.

### 15.3 Operational runbooks

Document how to:

- Replay a failed SQS message safely.
- Resume or reconcile a Step Functions execution.
- Cancel an in-flight generation.
- Resolve a provider outage or remove a provider from routing.
- Reprocess an approved event dataset.
- Restore or roll back a database branch.
- Restore an S3 artifact or benchmark version.
- Disable an evaluator or agent integration.
- Roll back a prompt, skill, model, or pipeline release.

---

## 16. Development-stage freedom and migration strategy

Bushi is still in development. The architecture should not carry enterprise migration constraints prematurely.

### 16.1 What we are willing to replace

The following are explicitly eligible for redesign or removal:

- The synchronous /generate SSE execution path.
- The current single-runtime responsibility for API dispatch and generation orchestration.
- Database tables that mix high-volume events, large payloads, and transactional product state.
- Ad hoc evaluation scripts that are not reusable or versioned.
- Runtime prompt/configuration patterns that cannot be traced to immutable versions.
- Static AWS credential configuration in application environments.
- Temporary compatibility paths that no longer serve an active desktop release or pilot.

Do not preserve an old abstraction just because it already exists. Keep it only if it remains the simplest correct solution.

### 16.2 Migration principles

- Make one target architecture the source of truth.
- Use versioned API routes while the desktop client is migrating.
- Define a clear removal point for the old API and old data paths.
- Reset disposable development and preview datasets when a schema redesign makes that safer than maintaining complex migrations.
- Preserve production or pilot data only where the product actually needs it.
- Keep database migrations explicit and tested.
- Make development environments easy to destroy and recreate.
- Do not promise compatibility for unreleased development builds unless an active pilot requires it.
- Do not allow development convenience to weaken production IAM or data isolation.

### 16.3 Environment model

| Environment | Purpose | Data |
|---|---|---|
| Local | Fast desktop and cloud development | Synthetic fixtures and local data |
| Preview | PR validation and isolated integration testing | Disposable synthetic datasets |
| Development | Shared AWS integration and end-to-end testing | Synthetic and approved test data |
| Staging / Pilot | Controlled internal and teacher pilot | Approved pilot data with restricted access |
| Production | Actual product use | Product data under explicit retention and privacy rules |

Each environment has separate databases or branches, queues, event bus rules, state machines, buckets, secrets, and IAM policies. Never route preview or benchmark traffic into production workflows by accident.

---

## 17. Implementation roadmap

Build the platform in vertical slices. Do not spend months creating infrastructure that has no end-to-end product value.

### Phase 0 — Establish the AWS platform foundation

**Deliverables**

- Create the infra/aws infrastructure package and environment naming strategy.
- Add isolated development resources and deployment pipeline.
- Create API Gateway HTTP API and ingress Lambda.
- Create Step Functions Standard state machine.
- Create S3 artifact bucket with encryption and lifecycle policy.
- Create EventBridge custom bus and core event schemas.
- Create SQS queues and DLQs only for the worker paths that need buffering.
- Configure scoped IAM execution roles and Secrets Manager.
- Instrument the ingress and workflow with CloudWatch and tracing.
- Define the job and event contracts.

**Exit criteria**

- A synthetic job can be accepted, tracked, and completed asynchronously.
- A failed task can be retried or resumed without duplicate billing.
- Workflow execution history and trace IDs are visible.
- Development resources can be destroyed and recreated from code.

### Phase 1 — Migrate generation to asynchronous workflows

**Deliverables**

- Implement the v2 generation job API.
- Move workflow execution out of the Next.js request path.
- Split planning, drafting, validation, asset generation, and finalization into observable worker stages.
- Move temporary and generated media artifacts to S3.
- Add bounded parallel page generation.
- Add cancellation, failure recovery, and idempotent stage behavior.
- Update the Electron client to poll status and download verified result manifests.
- Remove the old SSE path once the active client and pilot have migrated.

**Exit criteria**

- A complete book can be generated asynchronously in development.
- The desktop can recover from disconnects without duplicating a completed provider request.
- Each generation stage has status, duration, cost, and artifact references.
- Images and audio are verified before the local book is marked complete.

### Phase 2 — Build quality evaluation and benchmark foundations

**Deliverables**

- Define the versioned evaluation result schema.
- Convert existing validators into a consistent evaluation pipeline.
- Create initial Arabic and English golden and regression datasets.
- Add image/story and audio evaluation cases.
- Integrate Bedrock evaluations and custom evaluator adapters.
- Add human-review workflows to the Admin Console.
- Extend the bake-off into an experiment runner.
- Capture prompt, skill, model, policy, and evaluator versions for every run.

**Exit criteria**

- Every generation runs deterministic checks.
- Benchmark runs are reproducible and use fixed datasets.
- Stochastic comparisons include at least three independent repetitions.
- Human-reviewed examples are available for the important quality dimensions.
- Evaluator agreement and known limitations are measured.
- Model-based evaluation runs in shadow mode until its thresholds are calibrated.

### Phase 3 — Build the event data lake and quality operations workspace

**Deliverables**

- Route domain events through EventBridge.
- Add Firehose delivery to S3.
- Catalog data with Glue.
- Query quality, usage, feedback, and generation trends with Athena.
- Build Admin Console views for recurring quality issues and trends.
- Connect issue reports to the affected generation, page, asset, and pipeline versions.
- Add privacy-aware aggregate feedback reporting.

**Exit criteria**

- Operators can identify a recurring issue and trace it to supporting evidence.
- Quality metrics show cohort, time window, sample size, and relevant versions.
- Raw restricted feedback is separated from aggregate analytics.
- Event delivery and processing failures are observable and recoverable.

### Phase 4 — Introduce the Quality Analyst

**Deliverables**

- Build a scheduled and event-triggered investigation workflow.
- Give the analyst read-only access to approved aggregate data and redacted evaluation examples.
- Add bounded tools for Athena queries, benchmark lookup, and experiment creation.
- Evaluate Bedrock AgentCore Runtime and Gateway for the analyst's tool-use requirements.
- Generate evidence-backed findings and proposed experiments.
- Add GitHub issue and pull-request creation with attached reports.
- Add audit logs and agent-specific evaluations.

**Exit criteria**

- The analyst can independently investigate a known quality issue.
- Every recommendation has reproducible evidence, sample sizes, and uncertainty.
- The analyst can create a candidate pull request but cannot merge or deploy it.
- Agent access is restricted and observable.

### Phase 5 — Controlled optimization and continuous delivery

**Deliverables**

- Run baseline/candidate experiments for prompts, skills, validators, and provider/model choices.
- Use Bedrock Advanced Prompt Optimization where supported.
- Use the common Bushi evaluation harness for cross-provider optimization.
- Add pilot-cohort rollout controls.
- Add automated regression checks and release evidence.
- Add rollback controls for prompt, skill, model, and pipeline releases.
- Use post-release data to verify or reject the expected improvement.

**Exit criteria**

- A quality finding can become a tested pull request through a reproducible process.
- Successful changes can be released with pinned versions.
- A regression can be detected and rolled back.
- No AI agent can bypass human release approval.

---

## 18. Success criteria for the architecture

The platform is successful when the team can perform this end-to-end scenario:

1. A recurring issue appears in real or approved pilot feedback and is corroborated by quality evaluation results.
2. The platform identifies the affected language, age band, task, model, prompt, and pipeline versions.
3. The Quality Analyst retrieves the supporting evidence and proposes one or more possible causes.
4. A candidate prompt, skill, validator, or code change is created in a branch.
5. The experiment runner compares baseline and candidate on the same benchmark, with at least three independent runs for stochastic behavior.
6. The report shows quality dimensions, safety results, human review, model usage, cost, latency, and regressions.
7. A human reviews and approves the pull request.
8. The candidate is released to a controlled environment or pilot cohort.
9. The platform measures post-release outcomes and reports whether the improvement held.

That is the continuous improvement capability Bushi should aim for.

---

## 19. Explicit non-goals and guardrails

Ambitious does not mean uncontrolled.

- Do not build a new service unless it owns a clear responsibility.
- Do not make every generation stage an independently deployed microservice.
- Do not introduce Kubernetes or a permanent cluster for the current workload.
- Do not create multiple transactional databases without a measured reason.
- Do not store raw book content in analytics by default.
- Do not use reading behavior as a proxy for a child's emotional state or satisfaction.
- Do not let an LLM evaluator make unreviewed safety or cultural judgments.
- Do not let the Quality Analyst change production prompts, routing, quotas, guardrails, or application code directly.
- Do not automatically merge agent-generated pull requests.
- Do not run benchmark load against production.
- Do not add data collection without a documented product purpose and privacy review.
- Do not let AWS infrastructure complexity become a reason to slow down product experiments.

The platform should be modular enough to replace a provider, evaluator, prompt optimizer, or workflow implementation without redesigning the whole system.

---

## 20. Decisions to make before implementation

These questions should be settled in the first architecture/design review:

1. Which AWS account and Region will own development, pilot, and production resources?
2. Should the generation API be a separate API Gateway endpoint from the Amplify-hosted Admin Console?
3. Which generated assets, if any, should be retained in S3 after the desktop downloads them?
4. What should the initial per-generation and per-experiment cost budgets be?
5. Which Arabic and English quality dimensions need human-reviewed golden cases first?
6. Which pilot data is approved for evaluation, and which must remain local or restricted?
7. Should Bedrock be the default evaluator, or should the first evaluator be a cross-provider model chosen through the existing bake-off?
8. What is the initial Quality Analyst permission boundary and GitHub integration scope?
9. Which existing local and cloud data should be migrated, and which development data can be reset?

These are concrete design decisions. They should not block the initial synthetic end-to-end workflow.

---

## 21. AWS documentation and architectural references

The following official AWS references inform the target design. Service limits, supported Regions, model availability, and pricing must be checked again when each resource is implemented.

- [AWS Amplify Gen 3 - Getting started](https://docs.aws.amazon.com/amplify/latest/userguide/welcome.html)
- [How the Amplify backend works](https://docs.aws.amazon.com/amplify/latest/userguide/backend-how-it-works.html)
- [Amplify integrations](https://docs.aws.amazon.com/amplify/latest/userguide/integrations.html)
- [Amplify custom integrations](https://docs.aws.amazon.com/amplify/latest/userguide/integrations-custom.html)
- [AWS Lambda application design](https://docs.aws.amazon.com/lambda/latest/dg/concepts-application-design.html)
- [AWS Step Functions](https://docs.aws.amazon.com/step-functions/latest/dg/welcome.html)
- [Choosing Step Functions workflow type](https://docs.aws.amazon.com/step-functions/latest/dg/choosing-workflow-type.html)
- [Amazon Bedrock evaluations](https://docs.aws.amazon.com/bedrock/latest/userguide/evaluation.html)
- [Amazon Bedrock Advanced Prompt Optimization](https://docs.aws.amazon.com/bedrock/latest/userguide/advanced-prompt-optimization-how.html)
- [Amazon Bedrock Guardrails](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails.html)
- [Amazon Bedrock AgentCore](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/)
- [Amazon Data Firehose dynamic partitioning](https://docs.aws.amazon.com/firehose/latest/dev/dynamic-partitioning.html)

---

## Final architectural recommendation

Build Bushi as a **local-first AI product with an AWS-native asynchronous generation platform and an AI-powered quality intelligence system**.

Amplify Gen 3 remains the control plane. Step Functions, Lambda, API Gateway, EventBridge, SQS, and S3 become the durable generation platform. Bedrock provides model and evaluation capabilities. Firehose, Glue, and Athena provide the quality-data foundation. AgentCore can host the internal Quality Analyst when its tool-use and isolation needs justify it.

The product should not merely report that a book was generated. It should know which pipeline created it, evaluate what was produced, learn from approved feedback, detect recurring problems, run controlled experiments, and help the team improve the system continuously.

**The goal is for Bushi to become measurably better with every development cycle, without making children responsible for teaching it how to work and without allowing an AI agent to ship unreviewed changes.**

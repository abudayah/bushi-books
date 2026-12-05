# Bushi Books: Vertical AI Learning Product Research

**Research date:** December 4, 2026  
**Status:** Product and learning-science research; recommendations are hypotheses to validate, not a finalized product specification  
**Scope:** Vertical AI product strategy, learning-domain model, pedagogy, and learning-outcome validation

---

## 1. Executive direction

Bushi already has the beginnings of a serious AI-native storybook product: a local-first reader, an adult-facing setup and administration model, a single-pass story planner, deterministic scene normalization, Arabic validation, progressive illustration generation, a provider-neutral cloud gateway, and feedback/usage instrumentation.

The next strategic question is not simply whether Bushi can generate more formats. It is whether Bushi can own a specific learning workflow and demonstrate that the materials help a child learn.

**Working product hypothesis:** Bushi can become an adult-guided, story-led literacy and learning-material platform. A parent or teacher defines a learning goal; Bushi creates an age- and language-appropriate learning unit; the child experiences it through a story or activity; and the adult gets useful evidence about the targeted skill.

This is a narrower and more defensible starting point than a general-purpose “generate books, PDFs, worksheets, and slides” tool. Those formats should be outputs of one coherent learning unit, not independent generation products.

The product should not claim to be an adaptive tutor, curriculum replacement, or proven learning intervention until those claims are supported by pilot evidence.

### Main conclusions

1. **Choose a learning job, not a collection of file formats.** Start with a specific literacy outcome such as vocabulary-in-context or reading comprehension. Treat books, practice cards, worksheets, adult guides, and slides as different presentations of the same learning content.
2. **Represent learning intent explicitly.** A prompt or story topic is not a learning objective. Every unit should carry an observable objective, its source or rationale, the concepts being taught, practice items, expected answers, feedback, and a way to check transfer.
3. **Make reading interactive without turning it into a quiz app.** Storytelling can create the context and motivation; short conversations, prediction prompts, retrieval practice, and specific feedback can help the learner process and remember the material.
4. **Measure learning separately from engagement and content quality.** A completed book, a long reading session, or a positive rating does not prove that a child learned the intended skill.
5. **Keep adults in control.** Parents and teachers select the learning purpose, review sensitive or factual material, and decide how learning evidence is used. Children should not be responsible for correcting the AI or training the product.
6. **Extend the platform proposal already in progress.** The AWS-native quality and workflow architecture in PR #52 is a companion. This document adds the learning-domain contract and the product-validation work that should feed that platform.

---

## 2. What is already built, and what is still a hypothesis

The current architecture document describes Bushi as a local-first Electron storybook application backed by an Amplify Gen 3 cloud AI gateway. The implemented generation flow is a bounded pipeline, not an open-ended autonomous agent.

The repository already has useful foundations:

- A single-pass story-planning call produces structured book content and visual intent.
- Deterministic normalization enforces age-based visual budgets and polymorphic scene types.
- Arabic text checks cover tashkeel density, script contamination, and selected reference constraints, with a bounded repair path.
- The reader supports progressive delivery, local storage, offline reading, and PDF export.
- The cloud gateway routes to multiple text, image, and speech providers without exposing provider credentials to the desktop client.
- Usage/cost telemetry and generation idempotency have been added, including provider-reported cost fields and recovery for interrupted requests.
- Adult feedback and page-level issue reporting provide a starting point for quality feedback.

Relevant repository work:

| Work | What it establishes |
|---|---|
| [PR #39 — Phase 1 Alpha](https://github.com/abudayah/bushi-books/pull/39) | Amplify Gen 3 foundation, single-pass story planner, age-adaptive scene model, Arabic QA, provider routing, feedback, and bake-off foundation |
| [PR #45 — generation idempotency and recovery](https://github.com/abudayah/bushi-books/pull/45) | Request-hash idempotency, generation claims, recovery, usage instrumentation, and regression tests |
| [PR #46 — provider cost accuracy](https://github.com/abudayah/bushi-books/pull/46) | Provider-reported cost attribution and granular usage fields |
| [PR #50 — scene layout and visual prompt fixes](https://github.com/abudayah/bushi-books/pull/50) | Preserving visual scene semantics through storage and restoring style/character context in illustration prompts |
| [PR #52 — Bushi Intelligence Platform](https://github.com/abudayah/bushi-books/pull/52) | Open proposal for asynchronous AWS workflows, quality evaluation, golden datasets, human review, experiments, and a controlled Quality Analyst |
| [PR #51 — architecture workflow diagram](https://github.com/abudayah/bushi-books/pull/51) | Open architecture-diagram work focused on the implemented story-to-reader path |

The current product and architecture are strong at producing and delivering creative books. They do not yet establish that a generated book maps to a validated learning objective, that practice is pedagogically effective, or that a learner has retained or transferred a skill.

That distinction matters. **Bushi has a content-generation capability today; a measurable learning product is the hypothesis to prove next.**

### Current limitation to make explicit

A book can be coherent, safe, beautifully illustrated, linguistically correct, and still fail to teach the intended concept. Story quality and learning effectiveness are related, but they are not interchangeable evaluation dimensions.

PR #52 already proposes broad quality evaluation and correctly warns that reading completion and dwell time are not direct measures of educational value. The missing product layer is a concrete learning model and a testable learning-outcome protocol.

---

## 3. The vertical-AI thesis for Bushi

A vertical AI product is not defined only by serving a narrow audience or calling a model through a branded interface. It becomes vertical when it encodes a domain's decisions, constraints, workflow, and evidence in a way that a general-purpose chat tool does not provide reliably.

For Bushi, the domain should be **adult-guided children's literacy and learning content**, not “all education.”

### Proposed first workflow

1. A parent or teacher chooses a learner age band, language, context, and one observable learning objective.
2. The adult can optionally attach or select approved source material, vocabulary, or curriculum references.
3. Bushi designs one learning unit: explanation or story context, target concepts, practice, expected answers, feedback, and a small transfer task.
4. Bushi validates the unit and lets the adult preview or adjust it.
5. Bushi renders the unit in the chosen experience: a storybook first, with a worksheet or adult guide derived from the same content.
6. The child reads, listens, discusses, or practises with appropriate adult involvement.
7. Bushi records only the minimum approved evidence needed to understand whether the objective was met and where the material needs improvement.

### Roles and responsibilities

| Role | Primary job | Product responsibility |
|---|---|---|
| Parent or teacher | Decide what the child should practise and whether the result is appropriate | Own the objective, source selection, preview, and decisions about sharing or retaining progress |
| Child | Read, explore, answer, create, and discuss | Receive an age-appropriate learning experience, not an administration or AI-debugging interface |
| Bushi | Turn the adult's intent into a coherent learning experience | Maintain objective alignment, content consistency, language quality, safety, and useful evidence |

The adult is the authoring and trust boundary. The child is the learner. The product should not expose model settings, raw AI scores, diagnostic labels, or operational complexity to the child.

### Recommended initial wedge

Validate **story-led reading comprehension and vocabulary practice** before broadening into every subject and artifact type.

This is a natural extension of the current reader and story generator. It creates a focused domain in which Bushi can test:

- Whether a child understands a word in context.
- Whether the child can explain a character's action or motivation using story evidence.
- Whether the child can recall or apply the concept later in a different example.
- Whether a parent or teacher finds the material useful and easy to adapt.

Ages 5–8 are a reasonable first pilot candidate because the experience can combine shared reading, emerging independent reading, and short comprehension practice. This is a proposed pilot boundary, not a decision to remove the wider 1–12 product ambition. The actual pilot age band should be confirmed with the participating adults and the initial learning objective.

---

## 4. Build a learning unit, then render formats from it

The most important domain-model change is to introduce a canonical learning unit between the adult's brief and the book/PDF/slide renderers.

Today, the main content contract is a storybook. A vertical learning workflow needs a richer object that explains *why* each content block exists and how it supports the objective.

### Learning Unit v0: minimum conceptual contract

| Area | Required meaning |
|---|---|
| Identity and version | Stable unit ID, schema version, content version, and creation lineage |
| Learner context | Age band, language/locale, reading level assumptions, and home/classroom context where supplied |
| Learning objective | A specific, observable statement of what the learner should be able to do |
| Success criteria | What counts as sufficient evidence for this objective |
| Source provenance | Approved references, source versions, page/section locators, and constraints on claims |
| Prerequisites | Concepts or vocabulary the learner is expected to know already |
| Target concepts | Vocabulary, ideas, facts, or strategies explicitly taught |
| Instructional sequence | Story scenes, explanation, worked example, discussion prompt, or activity |
| Practice items | Prompt, item type, objective link, expected answer, rubric, hint, and feedback |
| Transfer task | A new example or situation that checks whether the learner can use the idea outside the original story |
| Adult support | Optional parent/teacher notes, follow-up questions, and adaptation guidance |
| Artifact profile | Which presentations are requested: story, PDF worksheet, slides, activity cards, or adult guide |

The schema should stay small at first. Add a field only when it improves alignment, validation, rendering, or measurement.

### Example objective

Weak brief: “Make a fun story about honesty.”

Stronger learning objective: “After reading the story, the learner can explain why a character's choice was honest and identify one detail from the story that supports the explanation.”

The stronger version can be evaluated. It also allows a story, a comprehension question, a short answer rubric, and a follow-up scenario to reinforce the same skill.

### One canonical unit, multiple presentations

A single approved learning unit can produce:

- A child-facing storybook.
- A short comprehension or vocabulary worksheet.
- A parent/teacher guide with prompts and expected answers.
- A small slide deck for a classroom read-aloud.
- Follow-up practice cards.

These should be rendered as projections of the same versioned content model. Generating each artifact independently invites contradictions: the slide may teach a different definition, the worksheet may ask about a concept never explained, and the answer key may not match the story.

Use deterministic renderers for layout and export. AI should help create and revise the semantic content; it should not independently invent a separate lesson for every output format.

### Traceability rule

Every practice item, answer key, feedback message, and transfer task must link back to at least one learning objective. Every factual claim in a source-grounded unit must be traceable to an approved source or clearly marked as generated explanatory context that needs adult review.

This creates testable invariants:

- No orphan questions.
- No answer key without a corresponding question.
- No required concept omitted from the instruction.
- No assessment item that tests an unrelated concept.
- No source-dependent claim without provenance.

---

## 5. Pedagogy: turn a story into an opportunity to learn

The research does not support the idea that simply generating more content or making a book more engaging automatically produces better learning. The stronger product hypothesis is to combine a compelling story with small, intentional moments of thinking and recall.

### Evidence relevant to the product

**Retrieval and spacing.** A meta-analysis published on October 29, 2026 examined 53 authentic primary and secondary school studies with 7,303 participants. It reported average effects for retrieval practice (g = 0.37), spacing (g = 0.20), and interleaving (g = 0.40). The authors also found meaningful moderators: the effects depended on the knowledge being learned, assessment format, retention interval, and the provision and timing of feedback. This argues against mechanically adding quizzes or scheduling the same interval for every child. The practice must actually exercise the target knowledge. [Ruitenburg et al., 2026](https://link.springer.com/article/10.1007/s10648-026-10225-5)

**Dialogic reading.** A 2026 three-level meta-analysis synthesized 64 studies and 10,463 children from preschool through primary grades. It reported positive average effects on reading literacy, including comprehension, while also finding substantial heterogeneity and smaller effects on standardized measures than on researcher-developed measures. This supports exploring adult-child dialogue during reading, but it does not establish that an AI-generated story by itself will reproduce those effects. [Tang, Lau, and Du, 2026](https://doi.org/10.1016/j.ijer.2026.102963)

**Formative assessment and feedback.** The OECD's 2025 review describes formative assessment as understanding a learner's progress relative to desired outcomes and using that information to adapt instruction. It highlights specific feedback about the task and strategies rather than generic praise or comparison with other learners. [OECD, 2025](https://www.oecd.org/en/publications/2025/04/unlocking-high-quality-teaching_808bd876/full-report/using-formative-assessment-and-feedback_189fb6dc.html)

**Human control and age appropriateness.** UNESCO's guidance calls for human-centred, pedagogically appropriate use of generative AI, with the use and organization of AI proportionate to learner age, expected outcomes, and the type of knowledge being taught. The guidance page was updated on January 16, 2026. [UNESCO, guidance updated 2026](https://www.unesco.org/en/articles/guidance-generative-ai-education-and-research)

### Product patterns worth testing

| Pattern | What it could look like in Bushi | What it should teach or reveal |
|---|---|---|
| Predict | Pause before a story event and ask what might happen next | Inference and use of story clues |
| Explain | Ask why a character made a choice | Reasoning supported by story evidence |
| Retrieve | Ask the learner to recall a target word or concept after the story | Recall without simply rereading the answer |
| Give a clue | Offer a hint tied to the relevant passage or idea | Support the learner without immediately giving the answer |
| Explain feedback | State what was correct, what was missing, and how to improve | A next step, not just a score |
| Transfer | Present a new situation that uses the same idea | Whether the learner can apply the concept beyond the original story |
| Revisit | Offer a short follow-up activity later | Retention over time |

These should be small optional moments inside a reading experience, not a stream of interruptions. The parent or teacher should be able to choose how interactive the experience is.

### Avoid the “AI tutor” leap

Do not begin with a free-form tutor that makes open-ended claims about a child's ability. Start with bounded, objective-linked activities whose expected answers and evaluation criteria are known. This is simpler to validate, less likely to create false confidence, and easier for adults to review.

---

## 6. Measure learning, not just usage

A learning product needs two distinct measurement systems:

1. **Product and content quality:** Did Bushi generate a correct, safe, coherent, and usable learning unit?
2. **Learning evidence:** Did the learner demonstrate the targeted skill, retain it, or apply it in a new context?

The quality platform proposed in PR #52 is a strong foundation for the first system. This research recommends adding the second as a separately governed product-validation track.

### Recommended measurement hierarchy

| Measure | Example | Interpretation |
|---|---|---|
| Content validity | Objective coverage, source accuracy, correct answer key | Is the material suitable for use? |
| Immediate learning evidence | Learner answers a new question about the target objective after the activity | Did the learner demonstrate the target immediately? |
| Delayed recall | A brief, different prompt after a delay | Was the learning retained beyond the initial session? |
| Transfer | Apply the idea in a new story or situation | Can the learner use the concept in a different context? |
| Adult usefulness | Adult review time, edit rate, approval, and reported usefulness | Does the material fit the adult's real workflow? |
| Engagement context | Starts, voluntary continuation, completion, re-reading | Helps diagnose experience friction; does not prove learning |

Do not use dwell time, number of page turns, repeat reads, clicks, or a thumbs-up as a proxy for mastery. These measures can help explain the experience, but they do not show that the target skill was learned.

### Pilot experiment: story only versus story plus guided practice

A practical first experiment:

1. Select one objective and create a small set of adult-reviewed learning units.
2. Capture a low-stakes baseline response that measures the objective without teaching the answer.
3. Compare a story-only experience with a story-plus-guided-practice experience, where feasible and with adult consent.
4. Measure an immediate response using a different item from the teaching example.
5. Offer a short delayed recall prompt several days later and a transfer prompt using a new context.
6. Have an adult reviewer assess whether the material and answer rubric were appropriate.
7. Report sample size, missing follow-ups, age/language cohorts, and uncertainty. Treat a small pilot as feasibility and usability evidence, not proof of efficacy.

Do not use the exact same question as the teaching example and the assessment. That can measure memorization of the example rather than the underlying skill.

### Language must be part of the evaluation design

English and Arabic cannot be treated as interchangeable labels over the same test. The learning objective may be conceptually similar, but vocabulary, morphology, sentence structure, reading fluency, and the amount of Arabic tashkeel can change difficulty and interpretation.

For Arabic, explicitly define the intended register (for example, Modern Standard Arabic), the target vocabulary, the tashkeel policy, and whether the task assesses language knowledge or a subject concept expressed in Arabic. Do not compare raw scores across languages as if they were equivalent without a validated assessment design.

---

## 7. Quality and self-correction for learning content

The system should correct deterministic defects automatically, ask a bounded model repair for narrowly described issues, and route uncertainty to an adult or qualified reviewer. It should not let the same model generate, grade, and approve its own learning claims without independent checks.

### Recommended validation sequence

| Layer | Example checks | Failure action |
|---|---|---|
| Structure | Schema validity, objective exists, all item references resolve | Reject or perform one bounded repair |
| Alignment | Each practice item maps to an objective; all required concepts appear in instruction | Repair the specific missing or unrelated item |
| Answer correctness | Expected answer agrees with the source and rubric; distractors are not accidentally correct | Reject or queue for review |
| Language and age fit | Reading level, vocabulary, grammar, Arabic register/tashkeel, age suitability | Targeted repair or adult review |
| Source fidelity | Claims are supported by selected material; quotations and references are exact where required | Remove, correct, or mark for adult review |
| Pedagogical quality | Practice requires the intended thinking; feedback gives a useful next step; transfer task actually tests application | Model critique plus human review for uncertain cases |
| Safety and values | Child-safety and the product's explicit cultural/religious rules | Fail closed for defined critical violations |

The model evaluator is a signal, not the source of truth. Keep evaluator versions separate from generation versions and calibrate against human-reviewed examples. PR #52 already proposes this general evaluation discipline; the extension here is to include objective alignment, assessment validity, and learning evidence.

### A bounded repair policy

- Run deterministic checks before any extra model call.
- Ask for the smallest repair that addresses the failed rule.
- Limit repair attempts. Do not permit an unbounded “keep improving until perfect” loop.
- Re-run all relevant validators after a repair.
- Preserve the original and repaired versions for evaluation.
- If a high-impact factual, pedagogical, cultural, or safety issue remains uncertain, require adult review or do not publish the unit.

An educational content pipeline should be reliable because its work is versioned, validated, observable, and recoverable—not because an LLM is allowed to loop indefinitely.

---

## 8. What could become Bushi's durable advantage

The underlying models will continue to change. The product should therefore avoid treating a specific model, prompt, or image API as its main differentiator.

Potential product moats, in order of what Bushi can begin building:

1. **A trusted domain workflow.** Adult intent becomes a reviewed learning unit and a usable child experience, not a generic response in a chat window.
2. **A learning-content model.** Objectives, source provenance, vocabulary, practice, feedback, and transfer stay connected across storybooks, worksheets, and slides.
3. **A localized quality system.** Human-reviewed English and Arabic examples, including age-specific reading and language rubrics, expose problems that generic model benchmarks miss.
4. **Curated domain knowledge.** Approved source collections, educator-authored skills, vocabulary sets, and age-appropriate instructional patterns can improve reliability. These need clear ownership and permissions.
5. **Evidence of usefulness.** With appropriate adult permission and privacy limits, validated examples of what works for which learning objective can improve future product decisions.
6. **Adult trust and distribution.** Parent/teacher review, predictable controls, simple classroom workflows, and reliable exports are harder to replace than a model picker.

Bushi should not claim to have a proprietary learner-data moat today. It should earn trust first, and only collect learning evidence that has a clear purpose, adult authorization, appropriate retention, and a defensible use.

### Standards and interoperability

If the teacher pilot proves demand for curriculum alignment, evaluate 1EdTech's CASE 1.1 standard. CASE provides a machine-readable way to exchange learning standards, competencies, outcomes, and associated rubrics. It could let Bushi tag learning units with externally defined outcome identifiers rather than inventing a proprietary curriculum taxonomy.

Do not implement full CASE ingestion, LMS integration, or credential tracking in the first product experiment. Keep an internal objective identifier and optional external mapping field so the product can adopt CASE later without making it a launch dependency. [1EdTech CASE](https://www.1edtech.org/standards/case)

---

## 9. Child trust, privacy, and adult governance

The learning loop must not become an excuse to collect every click or build hidden child profiles.

Recommended defaults:

- Keep the reading experience local-first and keep learning progress on-device unless an adult explicitly enables an approved sync or classroom workflow.
- Separate adult account/teacher workspace data from child-facing profile data.
- Collect only the evidence needed for a stated learning purpose.
- Do not infer a child's emotions, personality, attention disorder, intelligence, or psychological state from reading behavior.
- Do not use child learning records for targeted advertising or unrelated model training.
- Make any uploaded book, voice recording, screenshot, assessment response, and feedback submission understandable to the adult before sending.
- Define retention and deletion behavior before enabling cloud-synced learner records.
- Prefer aggregate, pseudonymous operational analysis over raw child content in general analytics.
- Keep human review and quality-analyst access limited to approved, redacted, or purpose-authorized material.

The FTC's 2025 COPPA amendments strengthen requirements around parental control, third-party disclosures, and retention for services covered by the US rule. The FTC describes a requirement to retain children's personal information only as long as reasonably necessary for the specific purpose. This is a US regulatory reference, not a determination that COPPA applies to every Bushi deployment; Canadian, MENA, and other market obligations need their own review. [FTC, 2025 COPPA amendments](https://www.ftc.gov/news-events/news/press-releases/2025/01/ftc-finalizes-changes-childrens-privacy-rule-limiting-companies-ability-monetize-kids-data)

UNESCO's human-centred guidance is also relevant to product design: preserve educator and learner agency, keep use age-appropriate, and ensure the AI use contributes to learning rather than replacing valuable human interaction. [UNESCO guidance](https://www.unesco.org/en/articles/guidance-generative-ai-education-and-research)

---

## 10. Recommended validation roadmap

This roadmap is deliberately product-first. It should complement the infrastructure and quality-platform phases in PR #52, not create a parallel AWS program.

### Milestone L0 — Select the first learning job

**Deliverables**
- Choose one initial learning outcome (recommended candidates: vocabulary in context or reading comprehension).
- Confirm the first pilot age band with parents/teachers.
- Define the first supported language/register and what success looks like.
- Identify the adult authoring workflow and how the child experiences the activity.
- Write a one-page learning brief and one human-readable rubric.

**Exit gate**
- An adult can explain the target skill, why it matters, and how a learner will demonstrate it.
- The outcome can be assessed with a small number of clear tasks.

### Milestone L1 — Define Learning Unit v0

**Deliverables**
- Add a versioned learning-unit contract.
- Link objectives, concepts, sources, story content, practice, answers, feedback, and transfer tasks.
- Define the minimum content provenance required for source-grounded units.
- Produce a small human-reviewed golden set for the chosen objective and language.

**Exit gate**
- Every generated practice item is traceable to an objective.
- Every answer key and feedback item has an explicit expected answer or rubric.
- Deterministic validation can reject missing or inconsistent elements.

### Milestone L2 — Build one complete vertical workflow

**Deliverables**
- Turn one adult brief into one Learning Unit.
- Render a storybook and one derivative practice artifact from that same unit.
- Add adult preview and edit/approve controls.
- Add a small child-facing guided practice interaction.
- Preserve the current reader and offline-first experience.

**Exit gate**
- The same learning content remains consistent across the story and derivative artifact.
- The adult can understand and approve the learning purpose and material.
- The child-facing activity is optional, age-appropriate, and does not feel like a technical test.

### Milestone L3 — Run a learning-evidence pilot

**Deliverables**
- Run the story-only versus guided-practice experiment where feasible.
- Capture immediate, delayed, and transfer evidence with adult authorization.
- Review examples for content quality and pedagogical validity.
- Segment results by the pilot language and age band.
- Record sample sizes, missing data, and limitations.

**Exit gate**
- The team can distinguish content quality, product usability, and learning evidence.
- No claim of learning effectiveness is made from engagement metrics alone.
- The next product decision is supported by reviewed evidence rather than anecdotal enthusiasm.

### Milestone L4 — Expand formats and teacher workflow

**Deliverables**
- Add more derivative formats only where adult workflows demand them.
- Explore reusable lesson/unit collections and teacher review queues.
- Consider curriculum mapping and CASE identifiers.
- Add class-level reporting only after privacy and consent requirements are designed.

**Exit gate**
- New formats reuse the same validated learning unit.
- Teacher workflow improvements solve observed pilot friction.
- Additional data collection has a documented purpose and retention policy.

### Milestone L5 — Consider adaptive learning capabilities

**Deliverables**
- Evaluate whether enough reliable evidence exists to recommend follow-up practice.
- Compare simple deterministic scheduling/rules with model-assisted recommendations.
- Keep recommendations explainable to adults and easy to override.
- Validate that adaptations improve the defined outcome without increasing unnecessary data collection.

**Exit gate**
- Adaptation is based on a validated signal, not inferred personality or engagement.
- Adults can inspect, override, and disable recommendations.
- The benefit is demonstrated before introducing a more complex adaptive system.

---

## 11. Suggested additions to Goals and Milestones

No Goals and Milestones.md, docs/Goals and Milestones.md, or docs/product/Milestones Tracker.md file exists in the current main tree at the time of this research. PR #45 also noted that the product milestone tracker was not present. I have therefore not invented or overwritten a project-tracking document in this change.

When a canonical goals document is introduced, add a **Product Validation — Learning Outcomes** track alongside the AWS platform roadmap:

- Define and validate one adult-guided learning use case before committing to a broad learning platform.
- Add Learning Unit v0 and objective-linked validation to the generation contract.
- Extend the quality evaluation dimensions with objective alignment, answer validity, feedback usefulness, and transfer-task validity.
- Run a small learning-evidence pilot before making learning-effectiveness claims.
- Expand worksheets, slides, curriculum mapping, and adaptation only after the initial workflow is validated.

### Relationship to PR #52

PR #52 already contains the proposed AWS platform foundation, asynchronous generation migration, generic evaluation system, golden datasets, human review, experiment runner, quality data plane, and controlled Quality Analyst. Keep those as the platform roadmap. The recommended change is to feed the learning-unit contract and learning-outcome pilot into its generation/evaluation design, not to duplicate its AWS service plan or create another orchestration stack.

---

## 12. Explicit non-goals for this research

- Repricing subscriptions, credit packs, or classroom plans.
- Recommending a new image, LLM, or TTS provider or repeating model rate cards.
- Reworking the creative theme engine, visual tokens, or scene composition system.
- Replacing the AWS MENA region/deployment strategy.
- Rewriting the target AWS generation architecture from PR #52.
- Building a general-purpose LMS, curriculum marketplace, autonomous tutor, or child analytics platform in the first iteration.
- Claiming that generated content improves learning before a suitable pilot supports that conclusion.

The existing companion research remains the source for its own topics: **Pricing and Monetization.md**, **Creative Design and Tokens.md**, **AWS MENA Infrastructure.md**, and **AI Models and Routing.md**. For implemented system boundaries, use **docs/ARCHITECTURE.md**. For the broader target AWS quality and orchestration design, see **PR #52**.

---

## 13. Research references

1. Ruitenburg, S. K., et al. (2026, October 29). *A Meta-Analysis of the Effectiveness and Boundary Conditions of Retrieval Practice, Distributed Practice, and Interleaved Practice in Authentic School Classrooms.* Educational Psychology Review. https://link.springer.com/article/10.1007/s10648-026-10225-5
2. Tang, M., Lau, K.-L., & Du, Y. (2026). *Effects and moderators of dialogic reading on children’s reading literacy: A three-level meta-analysis on studies from 2000 to 2025.* International Journal of Educational Research, 137, 102963. https://doi.org/10.1016/j.ijer.2026.102963
3. OECD. (2025). *Unlocking High-Quality Teaching: Using formative assessment and feedback.* https://www.oecd.org/en/publications/2025/04/unlocking-high-quality-teaching_808bd876/full-report/using-formative-assessment-and-feedback_189fb6dc.html
4. UNESCO. (2023; page updated January 16, 2026). *Guidance for generative AI in education and research.* https://www.unesco.org/en/articles/guidance-generative-ai-education-and-research
5. 1EdTech. *Competencies and Academic Standards Exchange (CASE), version 1.1.* https://www.1edtech.org/standards/case
6. Federal Trade Commission. (2025). *FTC Finalizes Changes to Children’s Privacy Rule Limiting Companies’ Ability to Monetize Kids’ Data.* https://www.ftc.gov/news-events/news/press-releases/2025/01/ftc-finalizes-changes-childrens-privacy-rule-limiting-companies-ability-monetize-kids-data

---

## Final recommendation

Do not turn Bushi into a generic AI material generator. Build one excellent adult-guided learning workflow around a real, observable outcome. Make a story, a practice activity, and an adult guide different renderings of the same validated learning unit. Then measure immediate understanding, delayed recall, and transfer with appropriate adult involvement and privacy controls.

The AWS-native intelligence platform proposed in PR #52 can make that workflow durable, observable, and continuously improvable. The learning-domain model and pilot evidence described here tell that platform **what quality and improvement should mean for Bushi as a learning product**.

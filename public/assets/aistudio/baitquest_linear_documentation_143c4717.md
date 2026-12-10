# BaitQuest — Security Awareness Game Platform

- **Linear Project ID:** `P-AEG-5`
- **Status:** Planned
- **Priority:** High
- **Start Date:** 2026-10-21
- **Target Date:** 2026-12-01
- **Linear URL:** https://linear.app/aegisinteldev/project/baitquest-security-awareness-game-platform-e1cf00df7835
- **Summary:** Open-source, self-hostable cybersecurity, privacy and fraud-awareness game platform. Target MVP launch: 1 December 2026.

---

# BaitQuest — Product and MVP Delivery

## Product vision

BaitQuest is an open-source, self-hostable platform that helps organisations build lasting cybersecurity, privacy/data-protection, and fraud-prevention awareness through short, engaging weekly missions. Product identity and content should be globalisable, with jurisdiction-tagged content packs.

**Target MVP launch:** 1 December 2026
**Repository:** planned as a separate public MIT-licensed repository under `aegisintellimited`; repository creation is pending because the available GitHub connection does not expose a create-repository action.

## Product principles

* Learning first: participation, completion and mission score are separate and ordered in that priority for the annual leaderboard.
* One official attempt per weekly mission; an interrupted attempt can resume during the active week.
* Untimed gameplay: no speed bonuses or time penalties.
* After completing an official attempt, show question-by-question explanations in plain English for both correct and incorrect decisions.
* Players who miss a mission can use practice mode later. Practice does not alter official results or award retroactive competition points; repeat practice must not farm unlimited XP.
* Feedback should teach rather than shame. Low scores still allow learning progression.

## Weekly missions and season

* One featured mission per week.
* Each organisation selects 52 missions from a library of 60 for its annual season; allocation is randomised once and fixed for that organisation/season.
* Organisation configures weekly start day/time. Default: Thursday at 6:00 PM in the organisation's configured timezone.
* Schedule changes take effect at the next weekly boundary by default, with an audit trail; no immediate changes that unexpectedly shorten or extend the current mission.
* At rollover, completed results remain; unfinished attempts expire without fabricated scores. Missed missions remain available for learning review/practice.

## Scoring and leaderboard

* Mission scores are normalised to 0–100 using versioned, pre-defined scenario scoring rules.
* Participation = at least one submitted answer to a scored interaction in the official mission.
* Completion = successfully submitting the final response at the end of the official mission.
* Annual ranking order: (1) count of eligible weekly missions participated in, (2) count of official missions completed, (3) average score across completed official attempts. If still tied, share rank.
* Compare players within the same organisation and annual season, using the same scheduled weekly missions as the basis of comparison.
* Practice attempts do not affect official scores or competitive rankings.

## Progression, XP and badges

* Lifetime XP and levels persist across seasons; XP alone determines level. Levels and badges do not affect leaderboard ranking.
* Proposed levels: Rookie (0–199), Scout (200–499), Defender (500–999), Guardian (1,000–1,999), Sentinel (2,000–3,499), Champion (3,500–5,999), Legend (6,000+).
* Proposed XP: meaningful participation +10 per official mission; completion +40; first mission +25 one-time bonus; 5 completed missions +50 one-time bonus; 10 completed missions +100 one-time bonus. Rewards must be idempotent and server-verified.
* Badge plan: five learning/engagement badges — First Steps, Consistent Defender, Getting into the Groove, BaitQuest Legend (10 official completions in a season), Lifelong Learner (25 lifetime official completions) — plus two launch skill badges: Threat Spotter and Privacy Protector. Secure Operator is a candidate third skill badge only if starter scenario coverage supports explicit criteria.
* Selected badges award XP; others are recognition only. Exact reward values and skill thresholds remain proposed until reviewed against starter content.

## UX and gameplay

* Modern game-inspired default theme; optional friendly/corporate themes and organisation branding must not change mission content, answers, or scoring.
* Hybrid missions: interactive stories, spot-the-threat, decision choices, knowledge checks, and meaningful branching where appropriate.
* Target 3–7 minutes, typically 3–5 meaningful interactions; a player can take as long as needed during the active week.
* Prototype is a clickable SPA with sample data. Login and persistence are simulated; it is not production authentication or storage.

## Architecture direction (to validate before implementation)

* Proposed stack: React + TypeScript + Vite, FastAPI, PostgreSQL, SQLAlchemy/Alembic, Docker Compose, Caddy, Pytest and browser E2E.
* Modular monolith, single organisation per deployment; avoid mandatory Redis, WebSockets, worker fleet or external analytics.
* Separate presentation/themes, game engine/scoring, versioned content packs, and persistence.
* Security, privacy, integrity, backup/restore, accessibility and auditability are release gates.

## Delivery approach

Continue collaborative UX/product workshops before committing to final schema, game engine and BDD acceptance criteria. Keep confirmed decisions separate from proposals/open questions. Build and refine the clickable prototype before production implementation. Delay release if mandatory release gates fail.

---

# Document: BaitQuest Platform Capability Roadmap

- **Linear URL:** https://linear.app/aegisinteldev/document/baitquest-platform-capability-roadmap-02c2a2c4d898

**Roadmap ID:** BQ-ROADMAP-001
**Status:** Baseline established; delivery sequencing subject to repository pre-assessment
**Product:** BaitQuest — Security Awareness Game Platform
**Repository:** [https://github.com/aegisintellimited/baitquest](<https://github.com/aegisintellimited/baitquest>)
**Last baseline:** 30 October 2026

## 1. Purpose

This is the controlled delivery roadmap for evolving the working BaitQuest mission runtime into a complete, organisation-operable cybersecurity, privacy and fraud-awareness game platform.

**Linear is the source of truth** for roadmap decisions, milestone status, acceptance criteria, dependencies and delivery issues. **GitHub is the source of truth** for implementation, code, tests, technical specifications and release evidence. Link relevant PRs and reports from Linear issues; do not maintain competing copies of the roadmap in README files.

## 2. Current verified baseline

* Five missions are merged into `main` and visible in the deployed browser mission catalogue: Sort the Signals, Spot the Bait, The Unknown USB, The Wrong Recipient, and Was That Really You?
* The Mission 5 browser deployment was confirmed by the product owner on 30 October 2026. The supplied browser screenshot shows all five mission cards.
* Deployment evidence reports successful Mission 5 playthrough (100/100), all five missions discoverable, player-facing server secrets sanitised, asset served successfully, 109 historical attempts/scores preserved, and Quantivis production containers, Caddy configuration and network isolation untouched.
* Mission authoring, validation, packaging, scoring and deployment have been demonstrated. Further mission-content expansion is intentionally paused while platform capabilities are developed.
* <issue id="ae4edede-6924-4318-a898-8c3a5d61f5c1" label="AEG-389" href="https://linear.app/aegisinteldev/issue/AEG-389/auto-discover-newly-deployed-missions-when-the-player-refreshes-the" /> remains open: runtime mission discovery currently occurs at process startup; desired browser-refresh discovery without a runtime restart.
* Existing product decisions are recorded in **BaitQuest MVP — Product Decision Register v1.0**. This roadmap does not silently override that register.

## 3. Delivery and engineering method

Every capability follows the same gated workflow:

1. **Define:** outcome, scope, exclusions, constraints and measurable acceptance criteria.
2. **Pre-assess:** inspect current `main`, actual code, data model, APIs, tests, security controls, deployment and dependencies. Report findings only; no implementation.
3. **Design:** propose the smallest viable design, data/API changes, security/privacy controls, migration and rollback strategy, test plan and acceptance criteria. Resolve material decisions before coding.
4. **Implement:** use one consolidated coding-agent implementation prompt for cohesive, related work where dependencies and test boundaries support batching.
5. **Verify:** automated unit/integration/regression tests, security checks, migration tests and relevant browser/deployment acceptance.
6. **Review and close:** inspect the diff and evidence, resolve material findings, merge, deploy where applicable, update this roadmap and close the Linear milestone/issue.

Efficiency rule: consolidate implementation work, not uncertainty. Do not combine unrelated features merely to create a larger coding prompt. Agents must not silently expand scope or redesign working architecture.

## 4. Roadmap milestones

| ID | Milestone | Status | Dependencies | Exit outcome |
| -- | -- | -- | -- | -- |
| BQ-R0 | Mission runtime and content baseline | Complete | None | Five merged missions visible and playable in deployed browser; deployment/data/infrastructure checks passed |
| BQ-R1 | Runtime mission discovery (<issue id="ae4edede-6924-4318-a898-8c3a5d61f5c1" label="AEG-389" href="https://linear.app/aegisinteldev/issue/AEG-389/auto-discover-newly-deployed-missions-when-the-player-refreshes-the" />) | Backlog — next | BQ-R0 | Valid newly delivered packages appear after browser refresh without runtime restart; safe validation, concurrency and active-attempt version stability demonstrated |
| BQ-R2 | Organisation and access foundation | Planned — pre-assessment after BQ-R1 | BQ-R1; architecture/security assessment | Explicit organisation boundary, user identity, authentication, role/permission model and secure participant enrolment appropriate to confirmed single-organisation-per-deployment direction |
| BQ-R3 | Game session lifecycle | Planned | BQ-R2 | Administrators can configure and operate annual seasons, participant eligibility, weekly schedule/timezone, mission allocation and session state with auditable, safe transitions |
| BQ-R4 | Player experience and progression | Planned | BQ-R2, BQ-R3 | Persistent player profile, mission history, official/practice separation, XP, levels and badges with server-side idempotent awards |
| BQ-R5 | Weekly game mechanics and competition | Planned | BQ-R3, BQ-R4 | Weekly rollover, participation/completion rules, official attempt integrity and annual leaderboard rules implemented consistently with the decision register |
| BQ-R6 | Administration, analytics and reporting | Planned | BQ-R3, BQ-R4, BQ-R5 | Administrators can monitor participation, completion, engagement and performance and export appropriately protected reports |
| BQ-R7 | Operational readiness and release hardening | Planned | BQ-R2 through BQ-R6 | Backup/restore, auditability, security/privacy review, accessibility, deployment/recovery documentation and release gates verified |

### Milestone acceptance criteria

**BQ-R0 — Mission runtime and content baseline**

* Five missions are visible in the deployed browser and can be started.
* Mission 5 has a successful browser playthrough.
* Historical attempts/scores and unrelated production services are preserved.
* Evidence is retained in the project history. Status: complete based on owner confirmation and deployment evidence.

**BQ-R1 — Runtime mission discovery**

* A valid package made available within the configured mission directory is registered without runtime restart and appears after browser refresh.
* Discovery is constrained to the configured directory and validates packages before registration.
* Invalid packages do not take down the service or hide valid missions.
* Duplicate IDs and changed versions have deterministic, documented handling.
* Active attempts retain the exact immutable package/version snapshot with which they began.
* Player API continues to exclude server-only answers and scoring rules.
* Tests cover discovery, invalid packages, duplicates/version changes, concurrency and active-attempt stability.
* Delivery workflow and operational constraints are documented.
* No authoring UI, new interaction types, scoring redesign, Redis, broker, microservices or Kubernetes.

**BQ-R2 — Organisation and access foundation**

* Pre-assessment must first establish the minimum viable identity and access model consistent with the current single-organisation-per-deployment product direction.
* Authentication, authorisation and session management are server-enforced; no trust in client-supplied role or organisation identifiers.
* Roles and permissions are explicit, deny by default and tested at API boundaries.
* Password/session/token handling follows current security best practice; secrets are not committed or logged.
* Participant enrolment and account lifecycle are auditable and privacy-minimising.
* Tests cover unauthenticated, unauthorised, privilege-escalation and cross-boundary attempts.
* No multi-tenant SaaS architecture without an explicit product decision.

**BQ-R3 — Game session lifecycle**

* Administrators can create/configure and operate a season with explicit lifecycle states and validated transitions.
* Season timezone, weekly start day/time, mission allocation and participant eligibility are persisted and auditable.
* 52-of-60 selection and fixed per-organisation/per-season allocation follow the decision register.
* Schedule changes take effect at the defined weekly boundary unless an explicitly authorised, audited exception is designed.
* Rollover preserves completed results and does not fabricate scores for unfinished attempts.
* Tests cover lifecycle transitions, timezone boundaries, rollover, invalid configuration and recovery/idempotency.

**BQ-R4 — Player experience and progression**

* Player identity/profile and progress persist across sessions and seasons as specified.
* Official attempts and practice attempts are separate; practice cannot alter competitive results or enable XP farming.
* XP awards, levels and badges are server-calculated, rule-versioned where needed and idempotent.
* Progression does not alter leaderboard ranking.
* Player-facing responses disclose only information appropriate to the authenticated player.
* Tests cover award replay, duplicate requests, season transitions and official/practice separation.

**BQ-R5 — Weekly mechanics and competition**

* One featured mission is available according to the configured weekly schedule.
* Participation, completion and score remain distinct measures.
* Annual ranking follows the decision register: participation count, then completion count, then average score across completed official attempts; unresolved ties share rank.
* Rankings are scoped to the same organisation and annual season.
* Missed missions and practice access follow the product decision register.
* Tests cover eligibility, ties, incomplete/missed attempts, rollover and replay/idempotency.

**BQ-R6 — Administration, analytics and reporting**

* Administrators can see participation, completion and performance with clear definitions and time/season scope.
* Reports exclude secrets and minimise personal data; access is permission-controlled and auditable.
* Exported results reconcile with authoritative persisted records.
* Tests cover authorisation, aggregation correctness, privacy and export integrity.

**BQ-R7 — Operational readiness and release hardening**

* Backup and restore are documented and successfully tested against a representative deployment.
* Database migrations are repeatable, tested and have a documented recovery/rollback approach.
* Security, privacy, accessibility and operational release gates are documented and passed.
* Deployment, upgrade, monitoring and recovery procedures are reproducible.
* Historical attempts/scores survive supported upgrades.
* No impact to unrelated Quantivis production services or infrastructure.

## 5. Architecture and safety constraints

* Preserve the modular-monolith architecture unless pre-assessment demonstrates a concrete need to change it.
* No microservices, Redis, message broker, Kubernetes, worker fleet or external analytics/telemetry by default.
* Preserve server-authoritative scoring and separation of player-visible and server-only mission data.
* Preserve immutable mission versions for active attempts and historical result integrity.
* Use explicit, reviewed database migrations; never destroy or recreate persistent volumes to perform routine upgrades.
* Maintain reproducible builds, deterministic content packaging where applicable, automated tests and deployment verification.
* Keep the existing Docker Compose/Caddy deployment model unless a documented assessment justifies a change.
* Never modify Quantivis production containers, volumes, networks or configuration as part of BaitQuest work.
* Security, privacy, data integrity and safe recovery are acceptance criteria, not later hardening tasks.

## 6. Scope sequencing and change control

* Mission content expansion is paused after the five-mission baseline. Resume only after platform capability priorities are reviewed.
* The next task is <issue id="ae4edede-6924-4318-a898-8c3a5d61f5c1" label="AEG-389" href="https://linear.app/aegisinteldev/issue/AEG-389/auto-discover-newly-deployed-missions-when-the-player-refreshes-the" /> pre-assessment and then its design/implementation gates.
* BQ-R2 must receive its own pre-assessment after BQ-R1 closes; do not begin identity implementation based only on this roadmap.
* Each milestone must have a corresponding Linear issue or clearly linked issue set. Add issue-level acceptance criteria and dependencies before implementation.
* Update milestone status only when evidence supports it. Record material scope/architecture changes and the reason for them in Linear.
* The existing Product Decision Register remains authoritative for confirmed product rules; open/proposed decisions must be resolved explicitly before implementation depends on them.

## 7. Current status and next actions

1. BQ-R0: complete — five missions confirmed visible in the browser.
2. BQ-R1 / <issue id="ae4edede-6924-4318-a898-8c3a5d61f5c1" label="AEG-389" href="https://linear.app/aegisinteldev/issue/AEG-389/auto-discover-newly-deployed-missions-when-the-player-refreshes-the" />: backlog — next; perform repository pre-assessment only.
3. BQ-R2: planned — next platform capability to assess after BQ-R1 closes.
4. Later milestones remain planned and are not implementation authorisations.

**Roadmap control:** this document is maintained in Linear. GitHub is used for source-controlled technical design, code, tests, implementation reports and releases. The repository README should link to the Linear roadmap rather than copy its changing status table.

---

# Document: BaitQuest MVP — Product Decision Register v1.0

- **Linear URL:** https://linear.app/aegisinteldev/document/baitquest-mvp-product-decision-register-v10-6287e8fd65a6

**Status:** Workshop baseline
**Target MVP launch:** 1 December 2026
**Project:** [BaitQuest — Security Awareness Game Platform](<https://linear.app/aegisinteldev/project/baitquest-security-awareness-game-platform-e1cf00df7835>)

Use this document as the canonical record of product decisions. Items are marked **Confirmed**, **Proposed**, or **Open** so that draft values do not become accidental requirements.

## 1. Product purpose and principles

* **Confirmed:** BaitQuest is an open-source, self-hostable cybersecurity, privacy/data-protection and fraud-awareness game platform.
* **Confirmed:** Learning is the primary goal. Competition should encourage regular engagement, not only reward top scores.
* **Confirmed:** Product themes and organisation branding may change presentation, but must not change mission content, correct answers or scoring.
* **Confirmed:** Build/refine the clickable prototype and validate UX before finalising production architecture, data schema and BDD acceptance criteria.
* **Proposed:** Public GitHub repository under `aegisintellimited/aabo`, MIT licence, separate from Quantivis.

## 2. Weekly missions and season allocation

* **Confirmed:** One featured mission per week.
* **Confirmed:** Each organisation selects 52 missions from the 60-scenario library for its annual season. Selection is randomised once and fixed for that organisation/season; do not reshuffle on each app open.
* **Confirmed:** All players in the same organisation receive the same assigned weekly mission to support comparable competition.
* **Confirmed:** Default weekly start is Thursday at 6:00 PM in the organisation's configured timezone; organisations can choose another day and time.
* **Confirmed:** Schedule changes take effect at the next weekly boundary by default, not immediately. Record the change in an audit trail.
* **Confirmed:** The annual allocation does not change when the weekly schedule changes.
* **Confirmed:** At rollover, preserve completed results. Mark unfinished official attempts incomplete/expired without fabricating a full score. Keep missed-mission learning review/practice available.
* **Open:** Daylight-saving/timezone edge-case policy and handling of exceptional administrator-requested immediate changes.

## 3. Mission gameplay and attempts

* **Confirmed:** Hybrid missions can combine interactive stories, spot-the-threat tasks, decisions, knowledge checks and meaningful branching where appropriate.
* **Confirmed:** Target 3–7 minutes, typically 3–5 meaningful interactions; this is a design target, not a time limit.
* **Confirmed:** No gameplay timer, speed bonus or time penalty.
* **Confirmed:** One official attempt per weekly mission.
* **Confirmed:** An interrupted attempt can resume during the active week; resuming does not create a new attempt.
* **Confirmed:** The completed official attempt is the immutable competitive result.
* **Confirmed:** After finishing, show question-by-question feedback for both correct and incorrect decisions, in simple English.
* **Confirmed:** Incorrect feedback explains what went wrong, why it matters, and what a better decision would be. Correct feedback explains why the decision was appropriate.
* **Confirmed:** Players who miss a mission can use practice mode later, with repeated practice subject to organisation policy. Practice cannot change official results or award retroactive competition points.
* **Confirmed:** Practice cannot be used to farm unlimited XP.
* **Confirmed:** The prototype may simulate login and persistence but must label those limitations clearly.

## 4. Participation, completion and mission score

* **Confirmed — Participation:** A player participates in an official mission after submitting at least one answer to a scored interaction. Opening the mission or reading instructions alone does not count.
* **Confirmed — Completion:** A player completes an official mission after reaching the end and successfully submitting the final response.
* **Confirmed — Mission score:** Each mission score is normalised to 0–100 using explicit, versioned scoring rules authored before the mission goes live.
* **Confirmed:** Scenario scoring must be fair across quizzes, stories, spot-the-threat and branching missions; question count alone must not inflate scores.
* **Confirmed:** Partial credit is allowed only where the scenario author defines it.
* **Confirmed:** No speed-based scoring.
* **Confirmed:** Missed missions do not receive fabricated scores of zero; record participation/completion separately from score.

## 5. Annual leaderboard

Ranking priority is **learning-first**:

1. **Participation:** greater count of eligible weekly missions meaningfully engaged with.
2. **Completion:** if participation counts are equal, greater count of official missions completed ranks higher.
3. **Mission score:** if both counts are equal, higher average score across completed official attempts ranks higher.
4. **Shared rank:** if all three criteria remain equal, players share the rank.

* **Confirmed:** Compare players within the same organisation and annual season against the same scheduled mission calendar.
* **Confirmed:** Practice does not affect competitive rankings.
* **Open:** Final eligibility treatment for season joiners/leavers and the exact denominator rules for annual averages, to ensure fair comparisons.

## 6. XP and progression

* **Confirmed:** XP and levels are personal progression, separate from leaderboard ranking.
* **Confirmed:** Lifetime XP persists across annual seasons and never resets.
* **Confirmed:** XP alone determines level; badges are not prerequisites for levels.
* **Confirmed:** Players can progress even when their mission score is low, as long as they complete eligible learning activities.
* **Confirmed:** XP awards must be server-verified and idempotent; practice cannot create unlimited repeatable XP.
* **Proposed level thresholds:**
  * Rookie: 0–199 XP
  * Scout: 200–499 XP
  * Defender: 500–999 XP
  * Guardian: 1,000–1,999 XP
  * Sentinel: 2,000–3,499 XP
  * Champion: 3,500–5,999 XP
  * Legend: 6,000+ XP
* **Proposed XP values:** participation +10 XP per official mission; completion +40 XP; first completed mission +25 XP once; five completed official missions +50 XP once; ten completed official missions +100 XP once.
* **Open:** Validate proposed XP values and thresholds against realistic player journeys before implementation.

## 7. Badges

### Five learning/engagement badges

1. **First Steps** — complete the first official mission. Proposed +25 XP bonus, once per player.
2. **Consistent Defender** — participate in four consecutive weekly missions. Recognition badge.
3. **Getting into the Groove** — complete five official missions. Proposed +50 XP bonus, once per player.
4. **BaitQuest Legend** — complete ten official missions in one annual season. Proposed +100 XP; earnable again in a later season, with history preserved.
5. **Lifelong Learner** — reach 25 completed official missions over the player's lifetime. Recognition badge.

### Two skill badges planned for launch

6. **Threat Spotter** — demonstrate sound decisions across designated phishing, suspicious-message and fraud scenarios.
7. **Privacy Protector** — demonstrate sound decisions across designated privacy and personal-data scenarios.

* **Conditional future/third skill badge:** **Secure Operator**, only if starter content supports explicit, validated criteria across secure workplace behaviour, account protection and safe information handling.
* **Confirmed:** Skill badges require evidence across multiple relevant scenarios, not one lucky answer.
* **Confirmed:** Badge criteria should be transparent; server verifies awards; practice cannot be exploited for duplicate rewards.
* **Confirmed:** Some badges may award XP while others provide recognition only.
* **Open:** Exact skill thresholds and final XP bonus values.

## 8. Visual direction and prototype

* **Confirmed:** Modern game-inspired default; friendly/corporate alternatives may be offered.
* **Confirmed:** Organisation branding and themes cannot affect content, answer keys, feedback rules or scoring.
* **Confirmed:** Prototype includes dashboard, active mission, results/feedback, missed-mission practice, leaderboard, progression/badges and appearance settings.
* **Confirmed:** Prototype interactions are illustrative; authentication and persistence are simulated until production implementation.

## 9. Architecture direction — not yet final

* **Proposed stack:** React + TypeScript + Vite, FastAPI, PostgreSQL, SQLAlchemy/Alembic, Docker Compose, Caddy, Pytest and browser E2E.
* **Proposed shape:** modular monolith, single organisation per deployment; avoid mandatory Redis, WebSockets, worker fleet and external analytics.
* **Proposed boundaries:** presentation/themes; game engine/scoring; versioned content packs; persistence.
* **Confirmed release principles:** security, privacy, integrity, backup/restore, accessibility and auditability are non-negotiable release gates.
* **Open:** Final architecture, schema and BDD acceptance criteria after prototype validation.

## 10. Required next steps

1. Refine and review the clickable SPA prototype against the confirmed player experience.
2. Validate the product decisions and close the open scoring/reward questions.
3. Finalise BDD acceptance criteria, including rollover, interruptions, duplicate submissions, concurrent cutoff/submission, content versioning and reward idempotency.
4. Finalise architecture and data model only after the UX and BDD review.
5. Create the public GitHub repository and commit this register plus governance files.
6. Delay release if mandatory security, privacy, integrity, recovery or accessibility gates fail.

---

# Document: BQ-R3.2 — Pre-Implementation Strategy & Phased Delivery Plan

- **Linear URL:** https://linear.app/aegisinteldev/document/bq-r32-pre-implementation-strategy-and-phased-delivery-plan-a2367359bed4

**Parent issue:** <issue id="d66822ac-764a-417b-baa3-81d7f0d41ec8" label="AEG-393" href="https://linear.app/aegisinteldev/issue/AEG-393/bq-r32-organisation-and-participant-management" /> — BQ-R3.2 Organisation and Participant Management
**Purpose:** Agree the target outcome, resolve the participant identity design, inspect the existing implementation constraints, and then deliver this milestone in distinct, outcome-based phases without repeated discovery or scope churn.

## 1. Product outcome

A single institution running its own BaitQuest deployment must be able to:

1. Configure its organisation.
2. Import or create its employee/participant roster.
3. Organise participants by department and business unit.
4. Invite each participant to claim their own account securely.
5. Authenticate participants and reliably associate them with the correct organisation record.
6. Control whether a participant is eligible to play.
7. Attribute mission attempts and results to the authenticated participant.
8. Retain historical results when a participant is deactivated or excluded.

The system must not rely on a participant ID supplied by the browser as proof of identity.

**Core principle:** Authentication (who is signing in) and authorisation (which organisation/participant they may act as) are separate checks. Both must succeed before a participant can start an attributed attempt.

## 2. Pre-implementation check — one bounded design gate

Before feature implementation, perform one focused inspection to verify the current repository and deployment facts against the 30 October 2026 baseline. Do not repeat broad discovery already completed.

Inspect and report only what is needed to finalise the design:

* Current SQLite schema, storage initialisation, transaction handling, foreign-key enforcement and database backup/restore behaviour.
* Existing attempt creation and the exact point where participant identity can be attached server-side.
* Existing operator bearer-token middleware and route structure.
* Current request validation framework and dependency versions.
* Existing deployment constraints: no outbound email service, no additional services, single-organisation deployment.
* Current tests and fixtures, including the 130-test baseline and any changes since inspection.
* Whether the runtime has a safe way to issue and validate high-entropy one-time tokens.
* Whether Google OpenID Connect can be added without introducing a separate identity service or unnecessary dependencies.
* Migration behaviour on a copy of the live SQLite database, including WAL handling and backup/restore.

Deliver a short decision record containing:

1. Confirmed facts and any changes since the last inspection.
2. The recommended identity and enrolment flow.
3. The minimum schema and API changes.
4. Security/privacy risks and mitigations.
5. The migration and rollback approach.
6. The phase boundaries and acceptance tests.

This is a design gate, not another open-ended discovery exercise. Resolve routine implementation choices within the agreed principles. Ask for a decision only if a material product, security, privacy or operational trade-off cannot be resolved safely.

## 3. Agreed identity and enrolment strategy

### 3.1 First-release approach: individual organisation invitations + Google sign-in

Implement a secure, invitation-based participant claim flow. Support Google sign-in as the preferred first external identity provider, while keeping the identity model provider-neutral so enterprise OIDC/Entra ID can be added later.

The intended flow:

1. An organisation administrator imports or creates participant records.
2. BaitQuest creates a unique invitation for each participant.
3. The organisation distributes the individual invitation links through its existing communication channels. BaitQuest does not need to add outbound email in this milestone.
4. The participant opens their invitation and authenticates with Google.
5. BaitQuest validates the Google OIDC response, including signature, issuer, audience, expiry, nonce and verified-email claim.
6. BaitQuest checks that the invitation is valid, unused, unexpired and bound to the intended participant. Where the invitation is tied to an email address, the verified Google email must match.
7. BaitQuest binds the provider's stable subject identifier (sub) to the participant record and consumes the invitation.
8. Future sign-ins resolve the authenticated provider identity to the already-linked participant. The browser never chooses the participant identity.
9. Before a mission attempt is created, the server checks that the participant is active, belongs to this deployment's organisation and is eligible for the relevant activity.

A forwarded invitation must not let a different person claim the participant record. Use verified identity matching or an equivalent strong binding. A domain allow-list is an additional policy check, not proof of individual identity.

### 3.2 Invitation security

* Generate cryptographically random, high-entropy invitation tokens.
* Store only a secure hash of each token.
* Make invitations single-use, expiring, revocable and individually attributable to one participant.
* Consume the invitation atomically with account linking.
* Rate-limit claim attempts and avoid leaking whether an email or participant record exists.
* Do not place participant IDs, employee numbers or personal data in invitation URLs.
* Record invitation creation, revocation, claim and failed-claim security events.
* Define a safe re-invitation/recovery process that does not permit account takeover.

### 3.3 Identity data model

Use a provider-neutral identity mapping, rather than putting Google-specific columns directly on participants.

Proposed concepts (final names may follow repository conventions):

* participants: organisation roster and lifecycle record.
* participant_identities: participant ID, provider/issuer, stable provider subject, verified identity metadata needed for policy, created/last-authenticated timestamps; unique constraint on provider + issuer + subject.
* participant_invitations: participant ID, token hash, optional target-email hash or other verified binding, expiry, consumed/revoked timestamps, created-by metadata.
* participant_id on attempts remains a server-assigned nullable foreign key for legacy anonymous attempts.

Store only the minimum identity information required. If email is needed to bind an invitation, assess whether a normalised email hash is sufficient for matching; protect any raw email that must be retained. Do not collect names, phone numbers, dates of birth, addresses or payroll data without a separately approved requirement.

### 3.4 Google and future enterprise identity

* Use Google OpenID Connect, not a hand-rolled OAuth flow.
* Identify accounts by the stable provider subject (sub), not email alone.
* Require verified email where email is used for invitation matching.
* Do not automatically enrol a person merely because they can sign in with Google or have an allowed email domain.
* Do not silently link an existing participant to a different Google account based only on matching email.
* Keep provider configuration and identity records extensible for Microsoft Entra ID / enterprise OIDC later.
* SAML, SCIM and direct on-premises Active Directory integration are explicitly deferred.

### 3.5 Deployment constraints

* No outbound email service in BQ-R3.2; administrators distribute exported individual invitation links.
* No microservices, Redis, message broker, Kubernetes or external identity broker.
* Keep the existing modular monolith and SQLite deployment.
* Single organisation per deployment remains the first-release assumption.
* Google sign-in credentials/secrets must be configured securely and must never be committed to the repository or exposed to the browser beyond public client configuration.

## 4. Data and API design requirements

The existing <issue id="d66822ac-764a-417b-baa3-81d7f0d41ec8" label="AEG-393" href="https://linear.app/aegisinteldev/issue/AEG-393/bq-r32-organisation-and-participant-management" /> schema/API proposal remains a starting point, subject to the pre-implementation check.

Required capabilities:

### Organisation

* Create and retrieve the single organisation profile.
* Configure timezone and narrowly scoped enrolment policy.
* Do not add a complex multi-tenant organisation switcher.

### Participant roster

* Create, retrieve, list and update participant records.
* Filter by status, department and business unit.
* Import CSV transactionally with row-level validation errors.
* Detect duplicates within the file and against existing records.
* Keep external employee identifiers opaque and organisation-scoped.

### Invitation and identity

* Create, export, revoke and reissue individual invitations.
* Claim invitation through verified Google sign-in.
* Link and resolve provider identity server-side.
* Provide safe handling for expired, used, revoked and mismatched invitations.
* No participant self-registration outside an authorised invitation in this milestone.

### Mission attempts

* Remove participant_id as a trusted client-supplied identity assertion.
* Resolve participant from the authenticated server-side identity/session.
* Reject inactive/excluded participants.
* Preserve anonymous historical attempts with nullable participant_id.
* Ensure retries/idempotency cannot change the participant attribution of an existing attempt.

## 5. Phased delivery — outcome-based, non-repetitive

Each phase has a clear deliverable and exit gate. Do not reopen completed phases unless a defect is found.

### Phase 0 — Pre-implementation design and risk closure

**Outcome:** One approved implementation design.

* Complete the bounded inspection in section 2.
* Confirm Google OIDC library/provider approach and secret configuration.
* Finalise schema, API contracts, invitation claim flow and session/token lifecycle.
* Threat-model account claiming, invitation forwarding, replay, account linking, session theft, CSRF, login abuse and participant deactivation.
* Define migration, backup and rollback procedure.
* Update <issue id="d66822ac-764a-417b-baa3-81d7f0d41ec8" label="AEG-393" href="https://linear.app/aegisinteldev/issue/AEG-393/bq-r32-organisation-and-participant-management" /> acceptance criteria and test plan.

**Exit:** Design decision record complete; no unresolved critical/high identity risk; implementation tasks are sequenced.

### Phase 1 — Safe schema migrations and organisation foundation

**Outcome:** Existing and new deployments can safely store organisation and participant data.

* Add lightweight versioned SQLite migrations.
* Add organisation, participant, identity and invitation schema as finalised.
* Enforce foreign keys, uniqueness and transaction boundaries.
* Test fresh database migration and upgrade of a production-like copy.
* Verify backup/restore and rollback.
* Add organisation create/read capability.

**Exit:** Fresh and existing database migration tests pass; existing attempts and records remain intact; rollback is demonstrated.

### Phase 2 — Participant roster and CSV enrolment

**Outcome:** An administrator can create and manage the employee roster.

* Participant create/read/list/update.
* Department and business-unit classification and filtering.
* CSV import with strict validation, duplicate detection and row-level error reporting.
* Transactional all-or-nothing import unless an explicitly documented alternative is approved.
* Active/inactive/excluded lifecycle.
* Operator audit events for roster changes.

**Exit:** Administrator can import, inspect, correct and manage a representative institutional roster safely.

### Phase 3 — Secure invitation and identity claim

**Outcome:** An invited employee can securely claim exactly one participant record.

* One-time invitation issuance, export, revocation and reissue.
* Google OIDC sign-in and callback validation.
* Verified invitation binding and provider-subject mapping.
* Secure participant session/token handling, logout and expiry.
* Replay, forwarding, mismatch and account-linking protections.
* No unauthorised self-registration or cross-participant linking.

**Exit:** End-to-end tests demonstrate that only the intended invited person can claim and subsequently access their participant identity.

### Phase 4 — Authenticated participation and attempt attribution

**Outcome:** Mission activity is reliably attributed to the authenticated participant.

* Resolve participant identity server-side.
* Enforce organisation and participant status on attempt creation.
* Bind participant ID immutably to the attempt.
* Preserve legacy anonymous attempts.
* Ensure idempotency and retries preserve attribution.
* Test attempts for active, inactive, excluded, unauthenticated and mismatched users.

**Exit:** No client-supplied ID can impersonate another participant; historical data and scoring remain intact.

### Phase 5 — Institutional acceptance and release

**Outcome:** BQ-R3.2 is ready for a controlled institutional pilot.

* Run complete regression suite; all existing tests remain green.
* Add comprehensive tests for migrations, roster, CSV, invitations, OIDC, identity linking, session security, status enforcement and attempt attribution.
* Run security tests and dependency checks.
* Validate backup/restore on a production-like database.
* Update operator and participant documentation.
* Produce a release/rollback runbook and evidence pack.

**Exit:** All <issue id="d66822ac-764a-417b-baa3-81d7f0d41ec8" label="AEG-393" href="https://linear.app/aegisinteldev/issue/AEG-393/bq-r32-organisation-and-participant-management" /> acceptance criteria pass and pilot operator workflow is documented.

## 6. Explicitly deferred

Do not add these to BQ-R3.2:

* Microsoft Entra ID / enterprise SSO implementation (keep architecture ready; implement later when demanded by a pilot).
* SAML, SCIM and direct Active Directory integration.
* Automated outbound email.
* Multi-organisation SaaS tenancy.
* Campaign assignment and scheduling (BQ-R3.3).
* Campaign analytics and reporting (BQ-R3.4).
* Full-featured administration portal.
* HRIS/payroll integrations.
* Collection of unnecessary employee PII.

## 7. Cross-cutting non-negotiable safeguards

* Never trust a participant ID from the browser as authentication.
* Authentication and organisation/participant authorisation must both be enforced server-side.
* No account can be claimed by merely knowing an employee number or participant UUID.
* Invitation tokens are high entropy, hashed at rest, one-time, expiring and revocable.
* Provider identity is keyed by issuer + stable subject, not email alone.
* Preserve existing attempts, submissions, idempotency records and package snapshots.
* Test migrations against a copy of the current live database before production deployment.
* Use the established backup and recovery process before any production schema migration.
* No secrets in source control, logs or reports.
* Keep the modular monolith and existing deployment model.
* Do not introduce new infrastructure unless a concrete requirement justifies it.

## 8. Definition of done

BQ-R3.2 is complete when an institution can configure its organisation, import its roster, distribute individual invitations, have employees securely claim accounts using Google sign-in, manage participant status and departments, and run missions whose attempts are reliably attributed to the authenticated participant — without compromising historical data or the existing deployment.

The system must demonstrate that one participant cannot impersonate another, claim an invitation intended for someone else, or continue participating after being deactivated.

## 9. Engineering execution rules

* Work phase by phase, but execute all tasks within a phase as one coherent milestone.
* Do not ask for approval between routine subtasks.
* Do not repeat discovery already completed; inspect only what is necessary to validate the design.
* Resolve ordinary implementation details autonomously within this decision record.
* Raise a question only for a material unresolved security, privacy, product or operational decision.
* Keep Linear updated with phase status, PRs, test evidence and decisions.
* Do not mark a phase complete without its exit criteria and evidence.
* At each phase boundary, provide a concise milestone report and begin the next approved phase unless a genuine blocker exists.

**Immediate next action:** Phase 1 — Safe schema migrations and organisation foundation. Phase 0 is complete (see evidence record below).

---

## Phase 0 — Closure evidence record (completed 2026-10-30)

**Status: COMPLETE**

### Inspection findings (accepted baseline)

* No SQLAlchemy ORM. Plain SQLite via hand-written DDL in `SQLiteAttemptStorage.__init__`.
* No Alembic or migration infrastructure. Schema built with `CREATE TABLE IF NOT EXISTS` on every startup. **Migration system is Phase 1 prerequisite.**
* Four existing tables: `attempts`, `submissions`, `idempotency_records`, `package_snapshots`.
* `attempts` has no participant identity column; all attempts are fully anonymous.
* `POST /api/missions/{id}/attempts` accepts no body and creates anonymous attempts.
* `_get_connection()` already enables `PRAGMA foreign_keys = ON` and WAL mode. Thread safety via `threading.Lock()`. Existing transaction discipline is sound.
* All routes in single `runtime/api.py`. Operator routes bear bearer-token auth via `verify_operator_token` dependency. Clean extension surface.
* 130 tests across 13 files. `test_deployment_hardening.py:247` explicitly marks participant tokens as BQ-R3.2 scope.
* No outbound email service. No Redis, no message broker, no external identity broker.
* Python 3.12, FastAPI. `httpx` available for test client. `secrets` module sufficient for invitation token generation. No Google OIDC library yet — `authlib` or `google-auth` to be added in Phase 3.

### Design decisions confirmed

1. **Migration strategy:** Lightweight versioned SQL migrations. `schema_migrations(version, description, applied_at)` control table. Files in `runtime/migrations/NNN_name.sql`. Applied at startup before other operations. All DDL uses `IF NOT EXISTS`; `ALTER TABLE ADD COLUMN` handled with duplicate-column protection in runner. No Alembic.
2. **Participant identity:** Provider-neutral `participant_identities` table (provider + issuer + stable subject). Not email. Extensible to enterprise OIDC.
3. **Invitation model:** `participant_invitations` with hashed token, optional email hash, expiry, consumed/revoked timestamps. No raw tokens in DB.
4. **Attempt attribution:** `participant_id` column added to `attempts` as nullable FK. Server resolves participant from session — browser-supplied `participant_id` is never trusted. Existing anonymous attempts remain valid.
5. **Google OIDC library:** `authlib` (deferred to Phase 3). Phase 1 does not require it.
6. **Session model:** Server-side session; secure HttpOnly cookie; CSRF mitigation. Detail finalised in Phase 3.
7. **Rollback:** All migrations idempotent via `IF NOT EXISTS`. Backup/restore via existing `VACUUM INTO` tooling before any production migration.

### Contradictions resolved in <issue id="d66822ac-764a-417b-baa3-81d7f0d41ec8" label="AEG-393" href="https://linear.app/aegisinteldev/issue/AEG-393/bq-r32-organisation-and-participant-management" /> issue description

The previous <issue id="d66822ac-764a-417b-baa3-81d7f0d41ec8" label="AEG-393" href="https://linear.app/aegisinteldev/issue/AEG-393/bq-r32-organisation-and-participant-management" /> description contained: *"POST /api/missions/{id}/attempts — accept optional participant_id in request body"*. This contradicts Section 4 of this document and has been superseded. The server resolves participant identity from the authenticated session. No browser-supplied participant_id is trusted.

### Phase 1 scope confirmed

See Phase 1 section above. Branch: `feat/bq-r3.2-phase1-migration-foundation`.

---

# Project Milestones

## BQ-R0 — Mission runtime and content baseline (100%)

Complete: five missions are merged and visible/playable in the deployed browser. Mission 5 browser acceptance confirmed; deployment preserved 109 historical attempts/scores and left Quantivis production infrastructure untouched.

## BQ-R1 — Runtime mission discovery (100%)

AEG-389: Valid new mission packages appear after browser refresh without runtime restart; safe validation, duplicate/version handling, concurrency and active-attempt snapshot stability verified. No authoring UI, new interaction types or architecture expansion.

## BQ-R2 — Organisation and access foundation (0%)

Pre-assessment required. Establish the minimum viable organisation boundary, identity, authentication, roles/permissions and participant enrolment consistent with single-organisation-per-deployment. No multi-tenant SaaS without explicit product decision.

## BQ-R3 — Game session lifecycle (0%)

Create and operate annual seasons, participant eligibility, weekly schedule/timezone, fixed mission allocation, state transitions and auditable rollover.

## BQ-R4 — Player experience and progression (0%)

Persistent player profile/history, official/practice separation, XP, levels and badges with server-side, idempotent awards.

## BQ-R5 — Weekly mechanics and competition (0%)

Weekly availability/rollover, participation and completion rules, official attempt integrity and annual leaderboard calculations consistent with the Product Decision Register.

## BQ-R6 — Administration, analytics and reporting (0%)

Permission-controlled administration, participation/completion/performance views and privacy-protective exports that reconcile to authoritative records.

## BQ-R7 — Operational readiness and release hardening (0%)

Verified backup/restore, repeatable migrations, security/privacy/accessibility gates, reproducible deployment/recovery and historical data preservation.

---

# Project Issues (14 total)

## : BQ-R3.4 — Campaign Analytics and Reporting

- **Status:** In Review | **Priority:** Urgent
- **URL:** https://linear.app/aegisinteldev/issue/AEG-395/bq-r34-campaign-analytics-and-reporting

## Objective

Provide auditable campaign summaries, departmental breakdowns, and downloadable compliance reports measuring participant learning outcomes.

## Priority

Critical

## Scope

* **Executive Summary:** Overall campaign participation rate, completion rate, average score, and risk indicators.
* **Mission-Level Insights:** Identification of common failure points and challenging interactions across missions.
* **Departmental Breakdown:** … (truncated, use `get_issue` for full description)

## : BQ-R3.2 — Organisation and Participant Management

- **Status:** In Review | **Priority:** Urgent
- **URL:** https://linear.app/aegisinteldev/issue/AEG-393/bq-r32-organisation-and-participant-management

## Phase 2 acceptance evidence — 3 November 2026

**PR #19 merged** — squash commit `4e9e3b3` on `main`.

### Remediation commits

* `cf7b965` — acceptance remediation: admin UI auth fix (`Authorization: Bearer`), safe-default CSV imports (`skip_existing`), in-file duplicate detection, email column removed from template, `mode` Form param, `test_x_operator_key_header_rejected`
* `be97ed8` — dead import cleanup (quality review)

### Acceptance cr… (truncated, use `get_issue` for full description)

## : CI: automated Caddy configuration validation

- **Status:** Done | **Priority:** Medium
- **URL:** https://linear.app/aegisinteldev/issue/AEG-398/ci-automated-caddy-configuration-validation

## Context

PR #15 added a reverse-proxy security control to `deploy/Caddyfile` that keeps `/api/operator*` and `/api/admin*` unreachable on the public cleartext listener:

```caddyfile
@operator path /api/operator* /api/admin*
respond @operator 404
```

CI does not currently look at Caddy configuration at all. The workflow runs Python tests, validates mission packages and runs `docker compose config -q`, but a Caddyfile with a syntax error, an … (truncated, use `get_issue` for full description)

## : BQ-R3.1 — Deployment and Security Hardening

- **Status:** Done | **Priority:** Urgent
- **URL:** https://linear.app/aegisinteldev/issue/AEG-392/bq-r31-deployment-and-security-hardening

## Objective

Establish a secure, repeatable, and robust deployment baseline for BaitQuest in a self-hosted single-organisation environment.

## Priority

Critical (Foundational capability)

## Scope

* **Repeatable Deployment:** Hardened Docker Compose setup with non-root runtime container and resource limits.
* **Configuration & Secret Management:** Externalised environment variables, `.env.production` templates, zero committed credentials.
* … (truncated, use `get_issue` for full description)

## : BQ-R3.6 — Pilot Acceptance and Operational Readiness

- **Status:** Backlog | **Priority:** High
- **URL:** https://linear.app/aegisinteldev/issue/AEG-397/bq-r36-pilot-acceptance-and-operational-readiness

## Objective

Execute end-to-end pilot acceptance verification in a clean deployment to prove organisational readiness prior to enterprise handover.

## Priority

High

## Scope

* **Fresh Deployment Verification:** Stand up BaitQuest from scratch on clean infrastructure using pilot documentation.
* **End-to-End Workflow Execution:**
   1. Complete deployment and HTTPS configuration.
   2. Configure pilot organisation parameters.
   3. Batch-imp… (truncated, use `get_issue` for full description)

## : BQ-R3.5 — Privacy, Retention and Auditability

- **Status:** Backlog | **Priority:** High
- **URL:** https://linear.app/aegisinteldev/issue/AEG-396/bq-r35-privacy-retention-and-auditability

## Objective

Establish privacy safeguards, data retention schedules, and administrative audit trails required for enterprise compliance and pilot governance.

## Priority

High

## Scope

* **Access & Role Boundaries:** Separation between player gameplay access and administrative/reporting operations.
* **Data Minimisation Enforcement:** Verifying no sensitive employee attributes are collected or leaked in API payloads.
* **Data Retention & Ano… (truncated, use `get_issue` for full description)

## : BQ-R3.3 — Campaign Management and Mission Assignment

- **Status:** Backlog | **Priority:** Urgent
- **URL:** https://linear.app/aegisinteldev/issue/AEG-394/bq-r33-campaign-management-and-mission-assignment

## Objective

Enable creation and administration of structured awareness campaigns that assign the five existing missions to enrolled participants or departments.

## Priority

Critical

## Scope

* **Campaign Entity:** ID, title, description, start/end dates, status (`draft`, `active`, `completed`, `archived`).
* **Mission Selection:** Binding campaigns to an explicit, fixed set of missions from the verified catalogue.
* **Audience Assignment:*… (truncated, use `get_issue` for full description)

## : BQ-R3 — Organisational Pilot Readiness

- **Status:** Backlog | **Priority:** Urgent
- **URL:** https://linear.app/aegisinteldev/issue/AEG-391/bq-r3-organisational-pilot-readiness

Deliver the minimum secure, operational and measurable capabilities required for one organisation to deploy BaitQuest, enrol a controlled participant group, run the five existing missions and obtain credible campaign results.

## : Auto-discover newly deployed missions when the player refreshes the browser

- **Status:** Done | **Priority:** Medium
- **URL:** https://linear.app/aegisinteldev/issue/AEG-389/auto-discover-newly-deployed-missions-when-the-player-refreshes-the

## Problem

New mission packages are currently discovered when the BaitQuest runtime process starts. When a new mission is merged and deployed into the runtime image, the service must be restarted/recreated before the mission appears in `GET /api/missions` and the browser's Available Missions list.

This creates an avoidable operational step for routine content additions.

## Desired behaviour

When an authorised new mission package is added to … (truncated, use `get_issue` for full description)

## : Confirm five-mission runtime baseline and Mission 5 browser acceptance

- **Status:** Done | **Priority:** Medium
- **URL:** https://linear.app/aegisinteldev/issue/AEG-390/confirm-five-mission-runtime-baseline-and-mission-5-browser-acceptance

## Outcome

Record closure of the five-mission runtime/content baseline. The product owner confirmed Mission 5 is visible in the deployed browser on 30 October 2026.

## Acceptance evidence

* All five missions are visible in the browser Available Missions catalogue: Sort the Signals, Spot the Bait, The Unknown USB, The Wrong Recipient, and Was That Really You?
* Mission 5 successful playthrough: inspect 30/30, identity verification 35/35, conta… (truncated, use `get_issue` for full description)

## : Create public BaitQuest GitHub repository and bootstrap governance files

- **Status:** Backlog | **Priority:** High
- **URL:** https://linear.app/aegisinteldev/issue/AEG-385/create-public-baitquest-github-repository-and-bootstrap-governance

## Goal

Create a separate public GitHub repository under `aegisintellimited` for BaitQuest, independent of Quantivis, with an MIT licence.

## Initial repository content

* README with product purpose, status and development principles.
* MIT LICENSE.
* CONTRIBUTING.md and CODE_OF_CONDUCT.md.
* SECURITY.md and issue/PR templates.
* Initial docs folder containing the product decision register/specification.
* Explicit note that production implem… (truncated, use `get_issue` for full description)

## : Refine the clickable BaitQuest SPA prototype against the agreed game loop

- **Status:** Backlog | **Priority:** High
- **URL:** https://linear.app/aegisinteldev/issue/AEG-383/refine-the-clickable-baitquest-spa-prototype-against-the-agreed-game

## Goal

Use the clickable SPA prototype to validate the agreed player experience before production implementation.

## Cover

* Modern game-inspired default theme plus alternate friendly/corporate themes.
* Dashboard, active weekly mission, resume interrupted attempt, post-mission results and feedback, missed-mission practice, progress/levels/badges, leaderboard.
* One official attempt; practice does not alter official results, competition poin… (truncated, use `get_issue` for full description)

## : Consolidate BaitQuest product decisions into the decision register and product specification

- **Status:** Backlog | **Priority:** High
- **URL:** https://linear.app/aegisinteldev/issue/AEG-382/consolidate-baitquest-product-decisions-into-the-decision-register-and

## Goal

Create the canonical BaitQuest product specification and decision register, clearly separating confirmed decisions, proposed values, and open questions.

## Include

* Weekly mission cadence, organisation-configurable schedule (default Thursday 6:00 PM local organisation time), and schedule changes taking effect at the next weekly boundary.
* One official attempt, resume behaviour, post-attempt plain-English feedback, and missed-mission… (truncated, use `get_issue` for full description)

## : Define scoring, XP, progression and badge acceptance criteria

- **Status:** Backlog | **Priority:** High
- **URL:** https://linear.app/aegisinteldev/issue/AEG-384/define-scoring-xp-progression-and-badge-acceptance-criteria

## Goal

Turn the workshop decisions and provisional reward values into testable rules.

## Confirmed direction

* Participation = at least one submitted answer to a scored interaction in an official mission.
* Completion = successful submission of the final response in the official mission.
* Mission score is 0–100, based on pre-defined, versioned scenario scoring.
* Annual leaderboard: participation count, then completion count, then average s… (truncated, use `get_issue` for full description)

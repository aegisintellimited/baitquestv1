# BaitQuest BQ-R3 Pilot Readiness Documentation Index

This directory and its associated documentation suites provide the implementation-ready roadmap, architectural decisions, and detailed engineering specifications for **BaitQuest Milestone BQ-R3 — Organisational Pilot Readiness**.

---

## 1. Primary Documents

| Document | Type | Description |
| :--- | :--- | :--- |
| [**BQ-R3 Pilot Readiness Roadmap**](file:///home/oluleke/baitquest-test/docs/roadmap/bq-r3-pilot-readiness.md) | Strategic Roadmap | Complete executive summary, product boundaries, in-scope/deferred capabilities, 6-milestone breakdown, and dependency ordering. |
| [**ADR-001 — Pilot Access & Data Model**](file:///home/oluleke/baitquest-test/docs/decisions/adr-001-pilot-access-and-data-model.md) | Architecture Decision Record | Six resolved foundational architectural decisions: token auth, system issuance, display aliases, department taxonomy, atomic CSV import, and lifecycle deactivation. |
| [**BQ-R3.1 — Deployment & Security Hardening**](file:///home/oluleke/baitquest-test/docs/specifications/bq-r3.1-deployment-and-security-hardening.md) | Engineering Specification | Detailed technical specification for non-root execution, Caddy automated HTTPS, operational bearer token auth, online SQLite backups (`VACUUM INTO`), and restore runbooks. |
| [**BQ-R3.2 — Organisation & Participant Management**](file:///home/oluleke/baitquest-test/docs/specifications/bq-r3.2-organisation-and-participant-management.md) | Engineering Specification | Detailed technical specification for organisation configuration, minimal participant entity, atomic CSV ingestion, line-numbered validation, and token-based player sessions. |

---

## 2. Linear Delivery Tracking

All delivery milestones, task tracking, and dependency relationships are managed in Linear:

- **Parent Epic:** [**AEG-391 — BQ-R3 — Organisational Pilot Readiness**](https://linear.app/aegisinteldev/issue/AEG-391/bq-r3-organisational-pilot-readiness) (Priority: Urgent)
  - [**AEG-392 — BQ-R3.1: Deployment and Security Hardening**](https://linear.app/aegisinteldev/issue/AEG-392/bq-r31-deployment-and-security-hardening) (Priority: Urgent)
  - [**AEG-393 — BQ-R3.2: Organisation and Participant Management**](https://linear.app/aegisinteldev/issue/AEG-393/bq-r32-organisation-and-participant-management) (Priority: Urgent)
  - [**AEG-394 — BQ-R3.3: Campaign Management and Mission Assignment**](https://linear.app/aegisinteldev/issue/AEG-394/bq-r33-campaign-management-and-mission-assignment) (Priority: Urgent)
  - [**AEG-395 — BQ-R3.4: Campaign Analytics and Reporting**](https://linear.app/aegisinteldev/issue/AEG-395/bq-r34-campaign-analytics-and-reporting) (Priority: Urgent)
  - [**AEG-396 — BQ-R3.5: Privacy, Retention and Auditability**](https://linear.app/aegisinteldev/issue/AEG-396/bq-r35-privacy-retention-and-auditability) (Priority: High)
  - [**AEG-397 — BQ-R3.6: Pilot Acceptance and Operational Readiness**](https://linear.app/aegisinteldev/issue/AEG-397/bq-r36-pilot-acceptance-and-operational-readiness) (Priority: High)

---

## 3. Dependency Graph

```text
┌────────────────────────────────────────────────────────┐
│ BQ-R3.1: Deployment and Security Hardening (AEG-392)   │
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│ BQ-R3.2: Organisation and Participant Mgmt (AEG-393)   │
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│ BQ-R3.3: Campaign Management & Assignment (AEG-394)    │
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│ BQ-R3.4: Campaign Analytics and Reporting (AEG-395)    │
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│ BQ-R3.5: Privacy, Retention & Auditability (AEG-396)   │
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│ BQ-R3.6: Pilot Acceptance & Ops Readiness (AEG-397)   │
└────────────────────────────────────────────────────────┘
```

---

## 4. Architectural Boundaries and Principles

1. **Modular Monolith Preserved:** Python 3.12 / FastAPI runtime with SQLite WAL persistence. No microservices, Celery, Redis, Kubernetes, or message brokers.
2. **Zero Ingestion of Sensitive PII:** Participants are identified only by employee identifier, canonical department, display alias, and a 256-bit access token. No personal phone numbers, physical addresses, passwords, or personal emails are stored.
3. **Atomic Safety:** Ingestion pipelines validate entirely before committing; any error triggers a complete rollback.
4. **Historical Audit Preservation:** Deactivation locks out access immediately without erasing completed historical attempts or score logs.

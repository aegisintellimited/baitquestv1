# BaitQuest — BQ-R3 Organisational Pilot Readiness Roadmap

## 1. Executive Summary

- **Roadmap Identifier:** BQ-R3
- **Linear Parent Issue:** [AEG-391 — BQ-R3 — Organisational Pilot Readiness](https://linear.app/aegisinteldev/issue/AEG-391/bq-r3-organisational-pilot-readiness)
- **Target Audience:** Regulated financial institutions, compliance officers, and enterprise deployment engineers.
- **Architectural Paradigm:** Self-hosted modular monolith (Python 3.12 / FastAPI runtime, SQLite WAL ACID persistence, Docker Compose, Caddy 2 reverse proxy, content-engine separation via versioned mission packages).
- **Core Mission:** Deliver the minimum secure, operational, and measurable capabilities required for an organisation to deploy BaitQuest on-premises, enrol a controlled participant cohort, run the five starter awareness missions in a structured campaign, and measure learning outcomes without external cloud dependencies.

---

## 2. Product Direction & Scope Boundaries

### 2.1 In Scope (Pilot MVP)

1. **Single-Organisation Deployment:** Zero multi-tenant complexity; dedicated instance per organisation.
2. **Hardened Operations & Security:** Externalised configuration, non-root execution, resource constraints, HTTPS readiness via Caddy, and protected administrative/operational endpoints.
3. **Automated Non-Blocking Backup & Recovery:** Consistent SQLite snapshots via online backup APIs without downtime, volume deletion, or attempt data loss.
4. **Organisation & Participant Management:** Minimal viable participant records, pseudonymous identifiers, departmental grouping, lifecycle states (`active`, `inactive`, `excluded`), and atomic CSV batch imports with duplicate rejection.
5. **Campaign Management:** Time-bounded campaigns, mission assignment, participant attribution, attempt lifecycle (`started`, `completed`, `abandoned`), and immutable mission version pinning.
6. **Campaign Reporting & Reconciliation:** Executive summary, mission difficulty diagnostics, departmental breakdowns, auditable individual results, and downloadable CSV exports mathematically reconciled against underlying attempt rows.
7. **Compliance & Auditability:** Operational audit trails for admin actions, data minimisation, retention schedules, and secure deletion runbooks.
8. **End-to-End Pilot Acceptance:** Documented, reproducible verification workflow proving complete operational readiness.

### 2.2 Explicitly Deferred (Post-Pilot)

To maintain focus and avoid architectural over-engineering, the following capabilities are explicitly deferred from the pilot MVP:

| Deferred Capability | Justification & Pilot Alternative |
| :--- | :--- |
| **Multi-Organisation SaaS Tenancy** | High complexity; enterprise financial institutions mandate single-tenant self-hosting for regulatory compliance. |
| **Enterprise SSO (SAML 2.0 / OIDC / Azure AD / Okta)** | Integration requires identity provider federation and tenant-specific trust configuration. The pilot uses controlled participant access codes and bearer tokens. |
| **Automated Email Dispatch Engine** | Requires SMTP relay integration, SPF/DKIM/DMARC whitelisting, and delivery tracking. Pilot operators distribute access links out-of-band via standard corporate communications. |
| **Complex Administrative Web Portal** | Building an interactive admin frontend distracts from engine core. Pilot administration is performed via secure REST API endpoints and CLI utility scripts. |
| **Active Directory / LDAP Sync** | Background sync daemons introduce partial failure states. Batch CSV import provides explicit, auditable operator control. |
| **Advanced Learning Analytics / ML Scoring** | Simple, auditable participation, completion, and score reconciliation is required for compliance audit trails. |
| **Microservices / Redis / Message Brokers** | Existing SQLite WAL architecture handles 10,000+ interactions/hour with sub-millisecond latency on modest VPS hardware. |

---

## 3. Milestone Breakdown & Work Packages

The BQ-R3 delivery roadmap is organized into six sequenced work packages in Linear:

```mermaid
flowchart TD
    subgraph Foundation
        R31["BQ-R3.1: Deployment & Security Hardening (AEG-392)"]
    end

    subgraph Enrolment & Campaigns
        R32["BQ-R3.2: Organisation & Participants (AEG-393)"]
        R33["BQ-R3.3: Campaigns & Assignment (AEG-394)"]
    end

    subgraph Analytics & Governance
        R34["BQ-R3.4: Analytics & Reporting (AEG-395)"]
        R35["BQ-R3.5: Privacy & Auditability (AEG-396)"]
    end

    subgraph Verification
        R36["BQ-R3.6: Pilot Acceptance (AEG-397)"]
    end

    R31 --> R32
    R31 --> R33
    R32 --> R33
    R32 --> R34
    R33 --> R34
    R34 --> R35
    R35 --> R36
```

### Milestone Summary Table

| Milestone | Linear Issue | Priority | Target Scope | Key Deliverables |
| :--- | :--- | :--- | :--- | :--- |
| **BQ-R3.1** | [AEG-392](https://linear.app/aegisinteldev/issue/AEG-392) | **Critical** | Deployment & Security Hardening | Hardened Compose, non-root user, Caddy HTTPS, API token auth, SQLite online backup/restore script, operator health logs. |
| **BQ-R3.2** | [AEG-393](https://linear.app/aegisinteldev/issue/AEG-393) | **Critical** | Organisation & Participants | Single-org config, participant schema, atomic CSV batch import, duplicate rejection, department taxonomy, active/inactive states. |
| **BQ-R3.3** | [AEG-394](https://linear.app/aegisinteldev/issue/AEG-394) | **Critical** | Campaigns & Mission Assignment | Campaign entity, date bounds, mission filtering, attempt-to-campaign attribution, started/completed/abandoned states. |
| **BQ-R3.4** | [AEG-395](https://linear.app/aegisinteldev/issue/AEG-395) | **Critical** | Campaign Analytics & Reporting | Executive overview, department summaries, participation vs. completion metrics, auditable CSV export with SQLite reconciliation. |
| **BQ-R3.5** | [AEG-396](https://linear.app/aegisinteldev/issue/AEG-396) | **High** | Privacy, Retention & Auditability | Role boundaries, data minimisation verification, operational audit log table, participant deletion/anonymisation scripts. |
| **BQ-R3.6** | [AEG-397](https://linear.app/aegisinteldev/issue/AEG-397) | **High** | Pilot Acceptance & Readiness | Clean deployment walkthrough, end-to-end rehearsal, 5-mission campaign execution, backup recovery proof, acceptance sign-off. |

---

## 4. Cross-Cutting Engineering Constraints

1. **Modular Monolith Preservation:** All capabilities must reside within the existing single-process FastAPI service and SQLite database. No Redis, RabbitMQ, Celery, or external sidecars.
2. **Tenant Isolation:** No modifications to Quantivis containers (`aeg8-portal-*`), networks, or databases.
3. **Persistence Safety:** Never run `docker compose down -v` or delete persistent volume `baitquest-data`.
4. **Historical Attempt Immutability:** Existing attempts (116+ records) and canonical package snapshots in SQLite must remain valid and replayable.
5. **Deterministic Schema Migration:** Additions must use backward-compatible SQLite DDL migrations with transactional schema version tracking.
6. **No Phoning Home:** BaitQuest is completely offline-capable and privacy-preserving; zero telemetry, tracking beacons, or external calls.

---

## 5. Document Index

- **Roadmap Overview:** [`docs/roadmap/bq-r3-pilot-readiness.md`](file:///home/oluleke/baitquest-test/docs/roadmap/bq-r3-pilot-readiness.md)
- **BQ-R3.1 Engineering Specification:** [`docs/specifications/bq-r3.1-deployment-and-security-hardening.md`](file:///home/oluleke/baitquest-test/docs/specifications/bq-r3.1-deployment-and-security-hardening.md)
- **BQ-R3.2 Engineering Specification:** [`docs/specifications/bq-r3.2-organisation-and-participant-management.md`](file:///home/oluleke/baitquest-test/docs/specifications/bq-r3.2-organisation-and-participant-management.md)
- **Architecture Decision Record (ADR-001):** [`docs/decisions/adr-001-pilot-access-and-data-model.md`](file:///home/oluleke/baitquest-test/docs/decisions/adr-001-pilot-access-and-data-model.md)

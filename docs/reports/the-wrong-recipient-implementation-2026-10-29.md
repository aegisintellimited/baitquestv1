# The Wrong Recipient — Mission Implementation & Acceptance Report

## 1. Metadata & Scope

- **Mission ID:** `the-wrong-recipient`
- **Version:** `1.0.0`
- **Contract Schema Version:** `0.1`
- **Baseline Git Commit:** `02ec04b42e0450010cc077d1c14ddbf3afd7311e` (PR #10 merge commit on `main`)
- **Feature Branch:** `feat/wrong-recipient`
- **Canonical Package SHA-256:** `8f5661ba67290f6189459810cc91e47ba0d14026b5a0b732f5c5d7d093c915b9`
- **Archive File SHA-256:** `1f5df10f252585498fed430eee3e97ced0d7749fe7e0cad81d5b1d6db2d0368b`
- **Content Licence:** `CC-BY-4.0`
- **Engine Licence:** `Apache-2.0`
- **Target Audience:** Employees of Nigerian financial institutions, fintechs, and regulated organisations handling sensitive customer personal and financial data.
- **Scope:** Delivery of a complete, standalone data protection and privacy awareness simulation scenario teaching employees how to recognize accidental disclosure of customer personal records caused by email autocomplete error, treat it as a potential data breach, and take approved containment and reporting steps without modifying game engine or player code.

---

## 2. Scenario Design & Pedagogical Principles

### Narrative Context
At Apex Trust Bank (Commercial Banking Division), Kemi Adeyemi, a Senior Relationship Manager under pressure to meet an urgent Credit Committee deadline, uses email client autocomplete to forward a customer's loan dossier. Immediately after clicking **Send**, she notices the email was dispatched to an external vendor (`tunde.bakare@logisticspartners.com`) rather than her internal colleague in Credit Risk (`tunde.bakare@apextrustbank.ng`). Attached to the email is an unencrypted PDF containing fictional customer financial information (customer name Chidi Okafor, account number, masked BVN `222****891`, and audited financial statements).

### Learning Objectives
1. **Accidental Disclosure Recognition:** Identify how email autocomplete errors can inadvertently expose confidential customer information across corporate boundaries.
2. **Potential Breach Identification:** Understand that sending personal or confidential financial data to an unintended external recipient constitutes a potential data breach under applicable data protection regulations (such as NDPR/NDPA) and corporate policy, regardless of whether the error was accidental.
3. **Approved Workplace Containment & Reporting:** Report the incident immediately through the organisation's designated reporting channel (Information Security and the Data Protection Officer) and preserve email headers, timestamps, and recipient information.
4. **Avoid Unauthorised Resolution & Concealment:** Recognise that email recall across external mail domains fails silently and cannot be relied upon, that attempting to conceal the disclosure violates policy and law, and that informal private negotiations with the external recipient without DPO guidance compromise incident response.

### Interaction Structure
1. **Interaction 1 (`identify-disclosure-evidence` — Inspect):**
   - **Hotspot 1 (`unintended-external-recipient`):** External domain (`@logisticspartners.com`) selected by autocomplete instead of internal corporate bank domain (`@apextrustbank.ng`).
   - **Hotspot 2 (`sensitive-customer-data`):** Attached unencrypted PDF dossier containing fictional customer BVN, account balances, and credit details.
   - **Scoring:** 30 raw points (`mode: all_required`), with partial credit enabled (15 raw points per item).
2. **Interaction 2 (`choose-containment-action` — Single Choice):**
   - **Option A (`recall-and-conceal`):** Trigger 'Recall Message' in mail client and assume resolution without alerting security (unsafe, silent external recall failure).
   - **Option B (`informal-vendor-request`):** Privately contact vendor asking for deletion and promising not to escalate (unsafe informal negotiation bypassing DPO/legal breach triage).
   - **Option C (`report-infosec-dpo`):** Immediately report incident to Information Security / DPO via approved channels, preserve transmission records, and await instructions (**Correct**, 70 points).
   - **Option D (`delete-sent-trail`):** Delete email from Outbox and Trash to purge records from workstation (unsafe destruction of audit evidence).
   - **Scoring:** 70 raw points (`mode: single_correct`).

**Total Maximum Raw Score:** 100 points  
**Normalization:** Linear to 100  

---

## 3. Package Validation & Verification Evidence

All mission assets and schemas were verified using the BaitQuest CLI tools:

```bash
# 1. Validation
python -m tools.mission_cli validate examples/missions/the-wrong-recipient --json
# Output:
# {
#   "valid": true,
#   "target": "/home/oluleke/baitquest-test/examples/missions/the-wrong-recipient",
#   "canonical_package_sha256": "8f5661ba67290f6189459810cc91e47ba0d14026b5a0b732f5c5d7d093c915b9",
#   "errors": []
# }

# 2. Deterministic Packaging
python -m tools.mission_cli package examples/missions/the-wrong-recipient -o dist/the-wrong-recipient-1.0.0.zip --json
# Output:
# {
#   "success": true,
#   "mission_id": "the-wrong-recipient",
#   "mission_version": "1.0.0",
#   "archive_path": "/home/oluleke/baitquest-test/dist/the-wrong-recipient-1.0.0.zip",
#   "canonical_package_sha256": "8f5661ba67290f6189459810cc91e47ba0d14026b5a0b732f5c5d7d093c915b9",
#   "archive_file_sha256": "1f5df10f252585498fed430eee3e97ced0d7749fe7e0cad81d5b1d6db2d0368b",
#   "files_count": 5
# }

# 3. Archive Inspection
python -m tools.mission_cli inspect dist/the-wrong-recipient-1.0.0.zip --json
# Output:
# {
#   "valid": true,
#   "archive_path": "/home/oluleke/baitquest-test/dist/the-wrong-recipient-1.0.0.zip",
#   "mission_id": "the-wrong-recipient",
#   "mission_version": "1.0.0",
#   "title": "The Wrong Recipient",
#   "estimated_minutes": 4,
#   "max_raw_score": 100,
#   "scenes_count": 2,
#   "interactions_count": 2,
#   "assets_count": 1,
#   "canonical_package_sha256": "8f5661ba67290f6189459810cc91e47ba0d14026b5a0b732f5c5d7d093c915b9",
#   "archive_file_sha256": "1f5df10f252585498fed430eee3e97ced0d7749fe7e0cad81d5b1d6db2d0368b"
# }
```

---

## 4. Automated Regression Testing

The complete test suite passed with zero regressions (78 tests total):

- **Mission Validator Tests:** 27 / 27 passed
- **Runtime Service & Storage Evaluation Tests:** 38 / 38 passed
- **CLI Packaging & Scaffolding Tests:** 13 / 13 passed

All existing reference missions (*Spot the Bait*, *Sort the Signals*, and *The Unknown USB*) validate and execute cleanly.

---

## 5. Isolated Test Runtime Playthrough Evidence

The mission was imported and evaluated in an isolated runtime instance using `runtime.service.MissionRuntimeService` and FastAPI `TestClient`:

1. **Discovery & Sanitization:** `GET /api/missions` returned `the-wrong-recipient` with public metadata. Verified that server-only keys (`correct_option_id`, `required_evidence_ids`, scoring rules) are completely stripped from client responses.
2. **Asset Streaming:** `GET /api/missions/the-wrong-recipient/assets/email-autocomplete-error` returned HTTP 200 with media type `image/svg+xml` (4,832 bytes).
3. **Correct Playthrough Path:**
   - Attempt initialized (`status: active`).
   - `identify-disclosure-evidence`: submitted `["unintended-external-recipient", "sensitive-customer-data"]` -> awarded 30.0 / 30.0 raw points (`is_correct: true`).
   - `choose-containment-action`: submitted `"report-infosec-dpo"` -> awarded 70.0 / 70.0 raw points (`is_correct: true`).
   - Final status: `completed`, raw score: 100.0, normalized score: 100.0.
4. **Partial Credit Path:**
   - Submitted only `["unintended-external-recipient"]` for inspect interaction -> awarded 15.0 / 30.0 raw points (`is_correct: false`, `is_partial: true`) with targeted partial feedback.
5. **Incorrect Path:**
   - Submitted `"recall-and-conceal"` -> awarded 0.0 points (`is_correct: false`) with remediation feedback explaining the risks of email recall failure and concealment.
6. **Idempotency & Replay Consistency:**
   - Repeated submission with identical payload returned `replayed: true` with cached evaluation results.
   - Submission with conflicting payload on identical idempotency key returned HTTP 409 conflict.

---

## 6. Live Infrastructure & Non-Interference Verification

- **Production Services:** All Quantivis production containers (`aeg8-portal-frontend-1`, `aeg8-portal-backend-1`, `aeg8-portal-db-1`, `aeg8-portal-caddy-1`) were verified via `docker ps` and have remained uninterrupted with 5–7 weeks continuous uptime.
- **Test Deployment Safety:** In accordance with constraints, the mission was tested strictly in an isolated test harness without modifying the live deployment containers (`baitquest-runtime`, `baitquest-caddy`) or altering their persistent SQLite volumes.

---

## 7. Engine & Architecture Adherence

- **Engine Modifications:** 0 lines changed. No changes made to `runtime/`, `tools/mission-validator/`, `tools/mission-cli/`, or `deploy/`.
- **Contract Schema Version:** Strictly compliant with `v0.1`.
- **Interaction Types:** Exclusively uses existing, supported interaction types (`inspect` and `single_choice`).

---

## 8. Closure & Merging Recommendation

Mission package `the-wrong-recipient` is fully valid, deterministic, and pedagogically sound. It is ready for pull request submission and merging into `main`.

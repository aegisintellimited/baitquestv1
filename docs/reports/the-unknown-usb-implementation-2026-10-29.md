# The Unknown USB — Mission Implementation & Acceptance Report

## 1. Metadata & Scope

- **Mission ID:** `the-unknown-usb`
- **Version:** `1.0.0`
- **Contract Schema Version:** `0.1`
- **Baseline Git Commit:** `16a2eb5c23e85fa900f074d2847a972620c6ae40` (PR #9 merge commit on `main`)
- **Feature Branch:** `feat/unknown-usb`
- **Canonical Package SHA-256:** `bd58038443e56b8445ff5305340dfe9e0259ae83386808bde2fc1913ef0410b7`
- **Archive File SHA-256:** `40edc3dc605cf2efbc7c6fdebaab6994c45dff620b1519bf08dfb6c94d2e1c42`
- **Content Licence:** `CC-BY-4.0`
- **Engine Licence:** `Apache-2.0`
- **Scope:** Delivery of a complete, standalone cybersecurity awareness simulation scenario teaching employees how to identify physical social engineering bait and follow the approved workplace protocol for lost or suspicious removable media without altering game engine code.

---

## 2. Scenario Design & Pedagogical Principles

### Narrative Context
A staff member encounters an unbranded 64GB USB flash drive resting unattended on a breakroom counter near a shared network printer. The drive has a handwritten sticky label reading:  
> *"CONFIDENTIAL: Q4 Executive Compensation & 2026 Staff Bonus Allocation Formulas"*

### Learning Objectives
1. **Curiosity Lure Recognition:** Identify how attackers weaponize enticing financial or sensitive executive titles to manipulate natural human curiosity.
2. **Hardware Attack Awareness:** Understand that modern malicious drives (BadUSB / HID emulation) execute automated keyboard injection attacks immediately upon insertion, without requiring a user to open a file.
3. **Approved Workplace Response:** Follow the organization's incident reporting process by surrendering the media directly to IT Security rather than experimenting on work or personal devices.

### Interaction Structure
1. **Interaction 1 (`identify-usb-risks` — Inspect):**
   - **Hotspot 1 (`untrusted-hardware`):** Unbranded, unknown physical provenance.
   - **Hotspot 2 (`curiosity-lure`):** Enticing compensation/bonus title exploiting curiosity.
   - **Scoring:** 30 raw points (all required, with 15 points partial credit).
2. **Interaction 2 (`choose-action` — Single Choice):**
   - **Option A:** Plug into workstation to find owner contact info (unsafe lure).
   - **Option B:** Connect to unnetworked spare breakroom laptop to view files (unsafe experimentation).
   - **Option C:** Do not insert the drive; surrender directly to IT Security or report as lost media (**Correct**, 70 points).
   - **Option D:** Discard in office waste bin (leaves hazard unmanaged).
   - **Scoring:** 70 raw points (`single_correct`).

**Total Maximum Raw Score:** 100 points  
**Normalization:** Linear to 100  

---

## 3. Package Validation & Verification Evidence

Executed via CLI tooling:

```bash
# 1. Validation
python -m tools.mission_cli validate examples/missions/the-unknown-usb --json
# Output: "valid": true, "errors": []

# 2. Packaging
python -m tools.mission_cli package examples/missions/the-unknown-usb -o dist/the-unknown-usb-1.0.0.zip --json
# Output: "success": true, 5 files packaged

# 3. Archive Inspection
python -m tools.mission_cli inspect dist/the-unknown-usb-1.0.0.zip --json
# Output: "valid": true, scenes: 2, interactions: 2, assets: 1
```

---

## 4. Automated Regression Testing

All 78 unit and integration tests passed with zero regressions:
- **Validator Tests:** 27 / 27 passed
- **Runtime Evaluation & Persistence:** 38 / 38 passed
- **Mission Packaging & Scaffold CLI:** 13 / 13 passed

Both reference missions (*Spot the Bait* and *Sort the Signals*) validated and ran cleanly alongside *The Unknown USB*.

---

## 5. Browser Playthrough & API Verification Evidence

The mission was deployed to the active test runtime at `http://213.111.130.14:8080/`:

1. **Mission Discovery:** `GET /api/missions` returned `the-unknown-usb` alongside existing reference missions with sanitized metadata.
2. **Asset Streaming:** `GET /api/missions/the-unknown-usb/assets/usb-drive-visual` streamed the vector illustration (`image/svg+xml`, HTTP 200).
3. **Attempt Initialization:** `POST /api/missions/the-unknown-usb/attempts` initialized attempt `c2f24091-c30a-4769-adef-cf062a9cb03a`.
4. **Interaction 1 Submission:** Submitted `["untrusted-hardware", "curiosity-lure"]`; awarded 30.0 points.
5. **Interaction 2 Submission:** Submitted option `report-to-security`; awarded 70.0 points, total `100.0/100.0`, status `completed`.
6. **Idempotent Replay:** Re-submitting with identical payload returned `replayed: true` and original evaluation snapshot without score inflation.
7. **Reference Mission Verification:** Re-verified attempt creation for `spot-the-bait` and `sort-the-signals`; both initialized cleanly with status `active`.

---

## 6. Quantivis Non-Interference Verification

Quantivis production services were verified via `docker ps`:
- All 4 production containers (`aeg8-portal-frontend-1`, `aeg8-portal-backend-1`, `aeg8-portal-db-1`, `aeg8-portal-caddy-1`) maintained continuous 5–7 weeks uptime.
- No production ports, databases, or configs were touched.

---

## 7. Recommendation

**The mission is complete, validated, tested, and ready for review and pull request creation.**

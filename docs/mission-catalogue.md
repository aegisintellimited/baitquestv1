# BaitQuest Mission Catalogue (15 Missions)

This catalogue documents all **15 verified mission packages** under `examples/missions/`. All packages conform to **Mission Package Contract v0.1** (`docs/mission-package-contract-v0.1.md`), keeping `mission.yaml` strictly player-facing and storing all scoring rules, correct answers, and feedback exclusively in `server.yaml`.

> **Contract Compliance Note:** `difficulty` and `department` are **not** supported fields in `mission.yaml` under Contract v0.1. They are documented exclusively in this catalogue, the root `README.md`, and each mission package's `README.md`.
>
> **Fictional Entities & Regulatory Hygiene:** All banks, fintechs, merchants, vendors, staff names, domains, phone numbers, and account numbers across the catalogue are strictly fictional (e.g. *Apex Trust Bank*, *ZumaPay*, *KoraRidge Microfinance Bank*, *Vanguard Trade & Supply Ltd*, *First Meridian Bank*, *Horizon Commercial Bank*, *MetroBank*). No unverified statutes, regulatory circulars, or statutory fine amounts are cited as fact.

---

## Complete 15-Mission Catalogue

| # | Mission ID | Title | Origin | Nigerian Context | Primary Department | Secondary Department | Difficulty | Interaction Types | Est. Time | Min / Max Score* |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `spot-the-bait` | Spot the Bait | Preserved | General banking phishing | Operations | IT & InfoSec | Beginner | `inspect`, `single_choice` | 4 min | 15 / 100 |
| 2 | `sort-the-signals` | Sort the Signals | Preserved | General workplace triage | Operations | Human Resources | Beginner | `drag_and_drop` | 3 min | 0 / 100 |
| 3 | `the-unknown-usb` | The Unknown USB | Preserved | Physical security / branch lobby | IT & InfoSec | Operations | Beginner | `inspect`, `single_choice` | 4 min | 15 / 100 |
| 4 | `the-wrong-recipient` | The Wrong Recipient | Preserved | **Yes** (Apex Trust Bank, BVN/customer data) | Risk & Compliance | Customer Service | Intermediate | `inspect`, `single_choice` | 4 min | 15 / 100 |
| 5 | `was-that-really-you` | Was That Really You? | Preserved | **Yes** (Apex Trust Bank, ₦45.5M WhatsApp audio BEC) | Finance & Treasury | Executive Management | Intermediate | `inspect`, `single_choice` (2 stages) | 4 min | 10 / 100 |
| 6 | `fake-credit-alert-release` | Alert Received, Money Missing? | New | **Yes** (Fake credit alert SMS/WhatsApp screenshot at Lagos branch/merchant desk) | Branch Banking & Agency Banking | Operations | Intermediate | `hotspot`, `single_choice` | 4 min | 15 / 100 |
| 7 | `pos-agent-reversal-scam` | The Double-Debit Reversal | New | **Yes** (ZumaPay POS terminal double-debit reversal & agent banking scam) | Branch Banking & Agency Banking | Customer Service | Intermediate | `inspect`, `single_choice` (2 stages) | 5 min | 12 / 100 |
| 8 | `bvn-nin-impersonation-call` | Verify Your BVN to Unblock | New | **Yes** (Head Office KYC impersonation requesting BVN, NIN & live OTP on WhatsApp) | Customer Service | Risk & Compliance | Beginner | `hotspot`, `single_choice` | 4 min | 20 / 100 |
| 9 | `ussd-authorisation-trap` | Dial to Cancel the Charge | New | **Yes** (KoraRidge USSD `*774*2*380000*0148892014#` disguised as cancellation code) | IT & InfoSec | Customer Service | Intermediate | `inspect`, `single_choice` | 4 min | 15 / 100 |
| 10 | `whatsapp-executive-rush` | MD on WhatsApp: Urgent Settlement | New | **Yes** (WhatsApp executive impersonation of Managing Director for ₦18.5M transfer) | Executive Management | Finance & Treasury | Beginner | `hotspot`, `single_choice` | 4 min | 15 / 100 |
| 11 | `vendor-account-switch` | Revised Supplier Bank Mandate | New | **Yes** (Vanguard Trade & Supply ATM maintenance vendor bank-mandate switch) | Procurement | Finance & Treasury | Intermediate | `inspect`, `single_choice` (2 stages) | 5 min | 12 / 100 |
| 12 | `payroll-data-harvest` | Urgent HR Payroll Verification | New | **Yes** (Salary-week payroll & employee BVN/bank account request triage) | Human Resources | Finance & Treasury | Intermediate | `drag_and_drop` | 5 min | 0 / 100 |
| 13 | `fake-audit-compliance-notice` | Unscheduled Audit Data Demand | New | **Yes** (Spoofed external audit/regulatory inspection portal demanding loan & KYC dumps) | Internal Audit | Risk & Compliance | Advanced | `inspect`, `single_choice` | 5 min | 15 / 100 |
| 14 | `internal-it-staff-impersonation` | The Head Office IT Upgrade Call | New | **Yes** (Bank IT impersonator requesting AnyDesk install & hardware token OTP) | IT & InfoSec | Operations | Intermediate | `hotspot`, `single_choice` | 4 min | 15 / 100 |
| 15 | `data-handling-channel-triage` | Where Does This File Belong? | New | **Yes** (Handling BVN/NIN spreadsheets, audit logs & customer complaints across channels) | Risk & Compliance | Internal Audit | Beginner | `drag_and_drop` | 4 min | 0 / 100 |

*\*Minimum score reflects the lowest possible completed playthrough when submitting valid non-empty responses (`inspect`/`hotspot` tasks require selecting at least one indicator and award partial credit per required indicator; unanswered policy is `0`).*

---

## Department-by-Mission Coverage Matrix

Legend: **P** = Primary Department, **S** = Secondary Department.

| Mission ID | IT & InfoSec | Operations | Finance & Treasury | Human Resources | Procurement | Risk & Compliance | Customer Service | Internal Audit | Executive Mgmt | Branch & Agency Banking |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `spot-the-bait` | S | **P** | — | — | — | — | — | — | — | — |
| `sort-the-signals` | — | **P** | — | S | — | — | — | — | — | — |
| `the-unknown-usb` | **P** | S | — | — | — | — | — | — | — | — |
| `the-wrong-recipient` | — | — | — | — | — | **P** | S | — | — | — |
| `was-that-really-you` | — | — | **P** | — | — | — | — | — | S | — |
| `fake-credit-alert-release` | — | S | — | — | — | — | — | — | — | **P** |
| `pos-agent-reversal-scam` | — | — | — | — | — | — | S | — | — | **P** |
| `bvn-nin-impersonation-call` | — | — | — | — | — | S | **P** | — | — | — |
| `ussd-authorisation-trap` | **P** | — | — | — | — | — | S | — | — | — |
| `whatsapp-executive-rush` | — | — | S | — | — | — | — | — | **P** | — |
| `vendor-account-switch` | — | — | S | — | **P** | — | — | — | — | — |
| `payroll-data-harvest` | — | — | S | **P** | — | — | — | — | — | — |
| `fake-audit-compliance-notice` | — | — | — | — | — | S | — | **P** | — | — |
| `internal-it-staff-impersonation` | **P** | S | — | — | — | — | — | — | — | — |
| `data-handling-channel-triage` | — | — | — | — | — | **P** | — | S | — | — |
| **Total Primary / Secondary** | **3P / 1S** | **2P / 3S** | **1P / 3S** | **1P / 1S** | **1P / 0S** | **2P / 2S** | **1P / 3S** | **1P / 1S** | **1P / 1S** | **2P / 0S** |

---

## Interaction Type Distribution

All four Contract v0.1 interaction types are represented across the 15-mission catalogue:

- **`inspect` (`evidence_ids`, `all_required`):** 8 missions (`spot-the-bait`, `the-unknown-usb`, `the-wrong-recipient`, `was-that-really-you`, `pos-agent-reversal-scam`, `ussd-authorisation-trap`, `vendor-account-switch`, `fake-audit-compliance-notice`)
- **`hotspot` (`hotspot_ids`, `hotspot_selection`):** 4 missions (`fake-credit-alert-release`, `bvn-nin-impersonation-call`, `whatsapp-executive-rush`, `internal-it-staff-impersonation`)
- **`single_choice` (`option_id`, `single_correct`):** 12 missions (including 3 multi-stage missions with 2 sequential decision stages: `was-that-really-you`, `pos-agent-reversal-scam`, `vendor-account-switch`)
- **`drag_and_drop` (`item_zone_map`, `per_item_correct_placement`):** 3 missions (`sort-the-signals`, `payroll-data-harvest`, `data-handling-channel-triage`)

---

## Asset Provenance Summary

Every mission asset is declared in its package `asset-manifest.yaml` with exact SHA-256 checksums, licence, source creation method, and attribution:

| Mission Set | Creation Method | Licence | Attribution |
|---|---|---|---|
| Preserved reference missions (`spot-the-bait`, `sort-the-signals`) | Original fictional training artwork created for the BaitQuest reference package | `CC-BY-4.0` | BaitQuest reference package |
| Preserved Nigerian/workplace missions (`the-unknown-usb`, `the-wrong-recipient`, `was-that-really-you`) | Original BaitQuest vector artwork | `CC-BY-4.0` | AegisIntel Limited |
| 10 new Nigerian financial-services & workplace missions | Created manually as original programmatic SVG vector artwork for the BaitQuest Nigerian financial-services mission catalogue (fictional organisations only; no third-party or AI-generated external assets) | `CC-BY-4.0` | BaitQuest Mission Authoring Team (`CC-BY-4.0`) |

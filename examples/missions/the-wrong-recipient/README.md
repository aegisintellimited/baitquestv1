# The Wrong Recipient

**The Wrong Recipient** is an interactive BaitQuest data protection and privacy awareness simulation mission conforming to package contract v0.1.

## Learning Objectives
- Recognise accidental disclosure of personal or confidential customer information.
- Understand that an email sent to the wrong recipient is a potential data breach, even when caused accidentally by email autocomplete.
- Apply the approved workplace incident reporting process (InfoSec / DPO) immediately rather than concealing the error, relying on email recall, or negotiating informally.

## Scenario Outline
- **Setting:** Apex Trust Bank, Commercial Banking division.
- **Trigger:** A Relationship Manager under deadline pressure uses email autocomplete and mistakenly dispatches a customer credit application file (containing fictional customer name, account number, BVN, and financial records) to an external logistics vendor (`logisticspartners.com`) instead of an internal Credit Risk colleague (`apextrustbank.ng`).
- **Interactions:**
  1. `identify-disclosure-evidence` (Inspect): Identify the key warning signs (external recipient domain error and sensitive customer financial attachment).
  2. `choose-containment-action` (Single Choice): Make the authoritative incident response decision (report immediately to InfoSec / DPO and preserve transmission evidence).

## Licensing & Attribution
- **Content Licence:** CC BY 4.0 for scenario text and SVG assets.
- **Engine Licence:** Apache 2.0 (software engine and mission content licences are separate).
- **Asset Attribution:** Original vector layout created for BaitQuest / AegisIntel Limited.

## Validation & Packaging
```bash
python -m tools.mission_cli validate examples/missions/the-wrong-recipient
python -m tools.mission_cli package examples/missions/the-wrong-recipient -o dist/the-wrong-recipient-1.0.0.zip
```

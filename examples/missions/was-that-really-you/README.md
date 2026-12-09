# Was That Really You?

**Was That Really You?** is an interactive BaitQuest cybersecurity and payment fraud awareness simulation mission conforming to package contract v0.1.

## Learning Objectives
- Recognise business email compromise (BEC), lookalike domains, and executive impersonation indicators.
- Understand that familiar names, profile photographs, caller IDs, and AI-synthesized voices do not independently establish identity.
- Independently verify sensitive financial requests through out-of-band corporate channels before altering payment instructions.
- Enforce mandatory dual-control approvals and report payment fraud attempts promptly.

## Scenario Outline
- **Setting:** Apex Trust Bank, Finance Operations / Treasury Department.
- **Trigger:** An urgent payment directive arrives in the inbox from `funke.adeyemi@apextrust-finance.com` (spoofed CFO identity), demanding an immediate wire of ₦45,500,000 to a revised beneficiary bank account before 4:00 PM. The sender instructs staff to bypass normal dual-signoff committee approvals under strict executive secrecy, supported by a synthetic AI voice note sent via WhatsApp.
- **Interactions:**
  1. `identify-fraud-indicators` (Inspect): Identify the 3 critical indicators of fraud (lookalike sender domain, unverified beneficiary change, and directive to bypass dual approval).
  2. `verify-executive-identity` (Single Choice): Establish how to authenticate executive identity (out-of-band callback using trusted internal corporate directory channels, never using numbers in the message).
  3. `respond-to-payment-request` (Single Choice): Enforce financial controls (withhold payment, require vendor callback and dual sign-off, and report the BEC incident).

## Licensing & Attribution
- **Content Licence:** CC BY 4.0 for scenario text and SVG assets.
- **Engine Licence:** Apache 2.0 (software engine and mission content licences are separate).
- **Asset Attribution:** Original vector layout created for BaitQuest / AegisIntel Limited.

## Validation & Packaging
```bash
python -m tools.mission_cli validate examples/missions/was-that-really-you
python -m tools.mission_cli package examples/missions/was-that-really-you -o dist/was-that-really-you-1.0.0.zip
```

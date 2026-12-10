# Dial to Cancel the Charge

**Mission ID:** `ussd-authorisation-trap`  
**Version:** `1.0.0`  
**Difficulty:** Intermediate *(recorded in documentation only — not a `mission.yaml` v0.1 field)*  
**Primary Department:** Information Technology and Information Security  
**Secondary Department:** Customer Service  
**Interaction Types:** inspect, single_choice  
**Estimated Time:** 4 minutes  
**Content Licence:** CC-BY-4.0  

## Scenario Context

Analyse a deceptive USSD string disguised as a "reversal reference code" designed to authorise a ₦380,000 transfer.

**Workplace Context:** Nigerian banking USSD string social engineering (*bankcode*amount*account#) disguised as a transaction cancellation code. All institutions, staff names, phone numbers, domains, and account numbers in this package are strictly fictional. No unverified laws, regulatory circulars, or statutory fines are cited.

## Learning Objectives

- Decode how malicious USSD dial strings embed transfer amounts and beneficiary accounts as fake "cancellation codes"
- Recognise why entering a USSD PIN on a caller-dictated dial string authorises an irreversible debit
- Use official bank hotlines or official mobile apps to verify and block suspicious account activity

## Asset Provenance

- `assets/ussd-trap-screen.svg` (`ussd-trap-screen`): Created manually as original programmatic SVG vector artwork for BaitQuest. Licensed under `CC-BY-4.0`. SHA-256 recorded in `asset-manifest.yaml`.

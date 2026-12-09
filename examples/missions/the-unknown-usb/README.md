# The Unknown USB

**The Unknown USB** is an interactive BaitQuest cybersecurity awareness simulation mission conforming to package contract v0.1.

## Learning Objectives
- Recognise social engineering curiosity lures on physical media
- Identify the risks of connecting untrusted removable storage devices (BadUSB, automated keystroke injection, electrical damage)
- Apply the approved incident reporting process for lost or suspicious media

## Scenario Outline
- **Setting:** 3rd floor office breakroom near a shared network printer.
- **Trigger:** An unbranded 64GB USB drive with an enticing handwritten label: *"CONFIDENTIAL: Q4 Executive Compensation & 2026 Staff Bonus Allocation Formulas"*.
- **Interactions:**
  1. `identify-usb-risks` (Inspect): Identify the physical warning signs (untrusted hardware origin and social engineering lure).
  2. `choose-action` (Single Choice): Make the authoritative workplace decision (surrender to IT Security without plugging in).

## Licensing & Attribution
- **Content Licence:** CC BY 4.0 for the scenario text and SVG asset.
- **Engine Licence:** Apache 2.0 (software engine and mission content licences are separate).
- **Asset Attribution:** Original vector layout created for BaitQuest / AegisIntel Limited.

## Validation & Packaging
```bash
python -m tools.mission_cli validate examples/missions/the-unknown-usb
python -m tools.mission_cli package examples/missions/the-unknown-usb -o dist/the-unknown-usb-1.0.0.zip
```

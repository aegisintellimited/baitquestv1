# Mission Package Contract v0.1 — fixture and contract review

**Status:** Static fixture review plus a first executable package validator. The validator implementation is under review; package import, runtime API isolation and browser accessibility are not yet implemented.

## Fixtures reviewed

1. `examples/missions/spot-the-bait` — investigation with evidence discovery and single-choice assessment.
2. `examples/missions/sort-the-signals` — visual drag-and-drop classification with per-item partial credit.

## Static fixture review

| Check | Spot the Bait | Sort the Signals | Result |
|---|---|---|---|
| Required package files present | Yes | Yes | Pass |
| Mission ID/version agrees with server rules | Yes | Yes | Pass |
| Start scene exists | Yes | Yes | Pass |
| Scene transitions point to existing scenes | Yes | Yes | Pass |
| Terminal scene exists | Yes | Yes | Pass |
| Interaction IDs have server assessment rules | Yes | Yes | Pass |
| Maximum raw score equals maximum interaction points | 30 + 70 = 100 | 50 × 2 = 100 | Pass |
| Visible option/item/zone IDs referenced by assessment exist | Yes | Yes | Pass |
| Asset IDs and paths appear in the manifest | Yes | Yes | Pass |
| SHA-256 digests match the committed SVG bytes | Computed for fixture bytes | Computed for fixture bytes | Pass |
| No executable code included in package definitions | Yes | Yes | Pass |

## Executable validator coverage

The initial validator test suite covers the following cases:

- Both reference packages validate successfully.
- The response-body schema accepts all four declared response shapes and rejects client-supplied scores, duplicate evidence IDs and invalid identifier shapes.
- A scoring total that differs from the declared maximum is rejected.
- Missing scene references and duplicate scene IDs are rejected.
- Unknown correct-option IDs, unknown drag-and-drop zones, and excessive partial-credit totals are rejected.
- A tampered asset whose digest no longer matches its manifest is rejected.
- Player-facing content containing a protected assessment field is rejected.
- Unsafe path traversal is rejected.
- SVG containing script, style or foreignObject elements is rejected.
- Duplicate hotspot IDs, assessment references to undeclared hotspots, and interaction/response-type mismatches are rejected.
- Symlinks and undeclared package files are rejected.

The validator is a static package check. Passing it is not proof that an engine/API implementation is secure or that a mission has been rendered accessibly.

## Contract decisions now formalised

The contract now defines the logical response body for each v0.1 interaction:

- `inspect`: `evidence_ids` array.
- `single_choice`: one `option_id`.
- `hotspot`: `hotspot_ids` array.
- `drag_and_drop`: `item_zone_map` object.

It also defines rejection of malformed response shapes, unknown IDs and duplicate IDs where applicable; keeps scoring and progression decisions server-authoritative; requires repeated official submissions to be idempotent; and defines two feedback release moments: after interaction or at mission completion.

The canonical package hash is specified independently of ZIP metadata and is now implemented by the validator. It is calculated from sorted, normalised relative paths and SHA-256 digests of exact file bytes. Tests cover identical copies, content changes and path changes. The CLI reports the hash only when static validation succeeds.

## Remaining gaps and next acceptance work

1. **Align the machine-readable schema and validator with the contract.** Check whether the validator schema covers the precise response and assessment constraints. Do not imply runtime/API requirements are validated by the package CLI.
2. **Strengthen canonical-hash coverage.** Current tests verify repeatability across identical directory copies and sensitivity to content/path changes. Add a ZIP-level test showing archive timestamps, compression and entry order do not affect the digest once safely unpacked.
3. **Expand negative fixtures.** Add duplicate IDs, missing references, malformed response shapes, unknown evidence/hotspot/option IDs, invalid item/zone mappings, invalid partial-credit totals, symlinks and undeclared files.
4. **Define drag-and-drop semantics fully.** Decide whether every item is required, whether a zone can accept multiple items, and how an omitted placement is scored.
5. **Add runtime/API isolation tests.** Assert that player payloads never expose answer keys, expected placements, scoring rules or unreleased feedback.
6. **Add submission idempotency tests.** Replaying a request must not duplicate scores, XP, achievements or leaderboard changes.
7. **Add browser accessibility tests.** Verify keyboard and touch alternatives, focus order, hotspot labels, responsive geometry, and safe inert asset rendering.

## Recommended sequence

1. Review the validator and schema against this contract, including the response constraints the CLI can validate statically.
2. Run CI with the canonical-hash and undeclared-file tests; resolve any failures before merging.
3. Treat the fixtures as validated only for the static checks the validator actually performs.
4. Build runtime import and rendering against the contract; add API isolation and browser tests before claiming end-to-end package safety.

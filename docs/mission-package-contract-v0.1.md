# BaitQuest Mission Package Contract v0.1

**Status:** Draft baseline for MVP engineering. This document defines the package boundary; runtime API details remain subject to the acceptance tests below.

## Core principles

1. Authors define content; the engine renders it; the server assesses it.
2. Packages are declarative data. They must not contain executable JavaScript, arbitrary HTML or code plugins.
3. Player-facing content and server-only assessment rules are stored separately and exposed through separate runtime paths.
4. Imported package versions are immutable. Each official attempt records mission ID, mission version, schema version and canonical package hash.
5. Themes may change visual styling, but never answers, mission meaning, scoring or feedback rules.
6. Preview uses the same renderer as gameplay but cannot create official attempts, scores, XP or leaderboard changes.
7. The client submits player choices and identifiers only. The server validates the response and calculates assessment results.
8. Validation failure must not leave a partially imported package or partially created official result.

## Package layout

```text
<mission-id>/
├── mission.yaml          # player-facing definition
├── server.yaml           # server-only assessment rules
├── asset-manifest.yaml   # asset metadata, provenance and integrity
├── assets/               # approved local media
└── README.md             # author notes and package-specific licence
```

Paths must be package-relative. Reject absolute paths, `..` traversal, symlinks, duplicate paths and undeclared files except explicitly permitted package metadata. Archive extraction must enforce compressed-size, expanded-size, file-count and nesting limits before parsing.

## Required metadata and versioning

- `id`: stable lowercase kebab-case identifier.
- `version`: mission content/rules version using SemVer syntax.
- `content_schema_version`: package-format version, independent of mission version.
- `title`, `description`, `estimated_minutes`, `learning_objectives`, `start_scene_id` and `content_license` are required.
- Scene and interaction IDs are stable and unique within their namespaces.
- Content or rules changes require a new mission version. Format changes require a schema version change.
- An imported version is immutable. Updating a mission creates a new version; it must not rewrite historical attempts or scores.

## `mission.yaml`: player-facing contract

Allowed content includes titles, instructions, scene text, visible options, layout hints, asset IDs, interaction definitions, transitions and accessibility text. It must not contain correct-answer markers, scoring weights, private feedback, hidden branches or assessment secrets.

Supported v0.1 interactions:

- `inspect`: examine declared evidence regions; submit evidence IDs, never client-calculated points.
- `single_choice`: choose one visible option ID.
- `hotspot`: select declared regions in an image; server rules define assessment.
- `drag_and_drop`: map draggable item IDs to permitted drop-zone IDs; server rules define expected placements and scoring.

Supported scene types: `investigation`, `challenge` and `terminal`. Transitions must reference existing scene IDs. Every playable path must reach a terminal scene. Loops are rejected in v0.1.

Visual regions use normalised 0–100 coordinates relative to the asset view box. Renderer behaviour must be consistent across pointer, touch and keyboard input.

## `server.yaml`: private assessment contract

Contains the matching mission ID/version, maximum raw score, normalisation policy, per-interaction scoring mode and points, partial-credit rules, correct option IDs, expected placements, accepted evidence IDs, private feedback and unanswered-response policy.

Validate that scoring rules refer to real interactions/options, points are non-negative, and the sum of maximum interaction points equals `max_raw_score`. Reject undeclared answer IDs, missing scoring rules for scored interactions and contradictory rules. A declared maximum must be derived from the scoring rules rather than trusted as an independent source of truth.

### Interaction response contract

The following are the logical response shapes for v0.1. The machine-readable body-shape schema is `tools/mission-validator/schema/interaction-response-0.1.schema.json`. The eventual HTTP/API envelope may add request metadata, but must not change these meanings. The schema checks shape only; the server must still verify each identifier against the interaction attached to the attempt.

| Interaction | Client response body | Validation rules |
|---|---|---|
| `inspect` | `{"evidence_ids":["sender","urgent-text"]}` | Must be an array of strings. Every ID must be a declared evidence/hotspot ID for this interaction. Duplicate IDs and unknown IDs are rejected. |
| `single_choice` | `{"option_id":"verify-independently"}` | Must contain exactly one string ID that is an option declared for this interaction. Unknown IDs are rejected. |
| `hotspot` | `{"hotspot_ids":["sender"]}` | Must be an array of strings referring only to hotspots declared for this interaction. Duplicate IDs and unknown IDs are rejected. |
| `drag_and_drop` | `{"item_zone_map":{"email-a":"suspicious","email-b":"legitimate"}}` | Must be an object mapping declared item IDs to permitted zone IDs. Unknown items/zones and duplicate item assignments are rejected. Required/optional placements and whether zones accept multiple items must be defined by the interaction. |

General response rules:

- Reject malformed JSON, the wrong response shape, unknown identifiers, invalid types and values outside declared constraints. Do not silently coerce invalid values.
- A response may not contain a score, correctness flag, XP amount, server decision, arbitrary next-scene ID or assessment rule.
- The server must validate the interaction and response against the immutable version attached to the attempt, not a newer package version.
- For an unanswered interaction, apply the package's declared unanswered policy. The v0.1 reference policy is zero points for an unanswered scored interaction.
- For scored interactions, define scoring and partial-credit behaviour explicitly in `server.yaml`. Never infer scoring from labels, layout or client behaviour.
- For evidence selection, the score cannot exceed the interaction maximum. The v0.1 default is to reject duplicate/unknown IDs; valid but non-required evidence receives no points unless an explicit rule says otherwise.
- Repeated network delivery of the same official submission must not award score, XP or leaderboard changes more than once. Runtime submissions need an idempotency key or equivalent unique submission identity.

### Assessment result and feedback release

The server is the authority for correctness, points, feedback and progression. A result response may expose only information permitted by the mission's feedback-release policy.

For v0.1, a mission must use one of these release moments in its runtime configuration:

- **After interaction:** release feedback for that interaction after the server has accepted and assessed the response.
- **At mission completion:** hold assessment feedback until the attempt reaches its terminal state.

Until feedback is released, player-facing payloads must not include correct answers, expected placements, scoring rules, unrevealed feedback or private assessment fields. If the runtime cannot safely enforce the selected policy, it must fail closed and withhold the protected fields.

## Asset manifest and safe media

Every asset entry requires a unique ID, relative path, media type, SHA-256 digest, licence, source/provenance, attribution, alt text and decorative flag. Reject missing, duplicate, unreferenced or mismatched assets. Enforce allowlisted media types and file-size limits.

SVG must be sanitised and rendered as a non-executable image, never inserted as an active inline document. Reject scripts, event-handler attributes, `foreignObject`, embedded HTML, unsafe data URLs and external references. Hotspot geometry belongs in mission data, not SVG event handlers. Package text is rendered as text, never interpreted as HTML.

## Interaction and accessibility rules

- Define response shape, whether the interaction is scored and behaviour for incomplete/unanswered responses.
- Partial credit is explicit and never inferred by the renderer.
- Drag-and-drop must have a keyboard equivalent, such as selecting an item then selecting a target zone, and touch-friendly controls.
- Hotspots must be keyboard reachable, labelled and selectable without a pointer.
- Required assets have useful alt text unless explicitly decorative.
- Speed and elapsed time never alter scores.
- Feedback is returned only when the submission policy allows it.
- Repeated submissions must not duplicate official scoring or progression effects.

## Canonical package hash

The canonical package hash identifies the exact imported package version, not just the ZIP archive that carried it. ZIP timestamps, compression choices and archive entry order must not affect the result.

1. Reject unsafe paths, symlinks, duplicate paths and undeclared files before hashing.
2. Enumerate every accepted regular file in the package, including the three YAML files, assets and package README.
3. Represent each path as a package-relative POSIX path using forward slashes. Reject absolute paths, traversal segments, ambiguous duplicate names and paths that collide after normalisation.
4. Calculate SHA-256 over the exact bytes of each file; do not rewrite or re-serialise YAML before hashing.
5. Sort file records by their normalised UTF-8 path bytes in ascending byte order.
6. For each record, append the UTF-8 path, one NUL byte, the lowercase hexadecimal file SHA-256, and one newline byte. Concatenate records in sorted order.
7. Calculate SHA-256 over the concatenated record bytes. Store the resulting lowercase hexadecimal digest with the immutable imported version.

This algorithm must be implemented once as shared code and covered by tests proving that file ordering and ZIP metadata do not change the digest, while any accepted file-content or path change does. The package hash is an integrity/version identifier; it does not prove the author owns the content or that the package is safe without validation.

## Import and runtime requirements

1. Safely unpack with compressed/expanded size, file-count and nesting limits.
2. Parse YAML with a safe loader that disables custom tags/object construction.
3. Validate structure, schema, IDs, transitions, response shapes, asset references/hashes/licences and scoring consistency.
4. Verify all paths remain inside the package root.
5. Calculate the canonical package hash as defined above and store an immutable version.
6. Return actionable validation errors without partially importing a package.
7. Keep private assessment rules out of player-facing API payloads by construction; do not rely on the UI to hide them.

At runtime, load the validated stored version, not a mutable directory. Each official attempt must be bound to the exact mission ID, mission version, schema version and canonical package hash it started with. Player APIs return only fields required for the current state. Server-only rules and future answers are never serialised into player payloads.

## Licensing

Software and content licences are separate. Each package declares its content licence. Third-party assets retain their own licences and attribution obligations. Authors must confirm rights before publication.

## Acceptance tests

- Valid reference packages import and render.
- Missing scene, interaction or asset references are rejected.
- Mission ID/version mismatch between files is rejected.
- A scoring total that differs from the derived maximum is rejected.
- Each interaction accepts only its defined response shape.
- Unknown and duplicate evidence/hotspot IDs, unknown options, and invalid item/zone mappings are rejected.
- Client-supplied scores, correctness flags, XP and next-scene decisions are rejected or ignored as invalid input; they are never authoritative.
- Correct answers/private feedback are absent from player payloads before the configured release moment.
- Malicious SVG and unsafe paths are rejected.
- Incorrect asset hashes are rejected.
- The canonical hash is stable across ZIP metadata and file ordering, but changes when accepted file content or paths change.
- Drag-and-drop works with pointer, touch and keyboard.
- Repeated official submissions cannot duplicate score, XP or leaderboard changes.
- Historical attempts remain tied to the original version and hash.
- Preview creates no official results, XP or leaderboard changes.

## Known v0.1 limits

The package validator checks package structure and static semantics; it does not by itself prove that the runtime API never leaks assessment data, that submission idempotency works, or that browser interactions are accessible. Those require runtime/API and browser acceptance tests. Extend branching and partial-credit models only when a real mission requires them.

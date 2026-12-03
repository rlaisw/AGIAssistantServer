# Data Model: "Install AGI Client" header icon (spec 055)

**Date**: 2026-12-01 | **Derived from**: `spec.md` FR-001…FR-005

## Entities

### Header install button (UI element)

| Field | Type | Rules |
|---|---|---|
| `position` | literal | Header order: `… PdfExport → Share → **Install AGI Client** → theme(Dark mode) …` — FR-001; identical at all breakpoints |
| `control` | literal | Anchor styled as the header icon button (`ghost` / `icon-sm` family), icon-only + `aria-label="Install AGI Client"` + `title` with the run hint — FR-003 |
| `target` | URL | The existing spec-054 download route; served artifact = the repo installer byte-for-byte (FR-002, SC-002) |
| `activation` | literal | Native anchor semantics: click/middle-click/keyboard Enter → download as attachment; nothing executes (Assumptions) |
| `failure` | literal | The route's honest 404/502 surfaces via the browser's download-failure UI; the button never silences an error (FR-004) |

### Served artifact (borrowed — spec 054)

Unchanged entity from `specs/054-client-app-installer/data-model.md` (`Download route`): headers, byte-identity, no credentials. This feature adds **no new server surface** (FR-005) — `relationship: consumes`.

## Validation rules

- DOM order assertion source: the button's accessible name is unique in the header ("Install AGI Client") — placement checks key on it, not on icon glyph classes.
- No state: the button holds no local/session state; visibility is unconditional (signed-in and signed-out identical — SC-003).
- No mutation: the button performs no authenticated call; the artifact is credential-free by construction (spec-054 FR-006).
# Implementation Plan: "Install AGI Client" header icon

**Branch**: `055-install-client-icon` | **Date**: 2026-12-01 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/055-install-client-icon/spec.md` — permanent header affordance for the spec-054 client installer.

## Summary

An icon-only anchor button in the Chat UI header — accessible name "Install AGI Client" — placed between the Share button and the theme (Dark mode) dropdown trigger, linking to the existing spec-054 download route. Zero new logic, zero new server surface: declarative markup reusing a live, contract-tested route. Research in [research.md](research.md) (R1–R4); contract in [contracts/header-button.md](contracts/header-button.md).

## Technical Context

**Language/Version**: TypeScript (React client component), Next.js 16 app route (existing).

**Primary Dependencies**: none new — `lucide-react` (already the icon set), the header `Button` component (existing), the spec-054 download route (existing).

**Storage**: none (stateless markup; the artifact is the repo file served by the route).

**Testing**: CDP acceptance script `scripts/install-client-check.mjs` (placement, download identity, mobile order); existing `pnpm test`/`typecheck`/`lint` stay green (R4).

**Target Platform**: the Chat UI at desktop + mobile header widths.

**Project Type**: web-app UI addition.

**Performance Goals**: n/a (one static anchor).

**Constraints**: FR-001 placement (between Share and theme, all breakpoints); FR-003 a11y (aria-label, native anchor semantics); no new dependency (Constitution III).

**Scale/Scope**: one component edit (`app/page.tsx` header block), one acceptance script.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Verdict | Notes |
|---|---|---|
| I. Contract Preservation | **PASS** | No contract change — consumes the spec-054 route verbatim (FR-005); additive UI only. |
| II. Tests-First | **PASS (plan)** | The acceptance script lands before/with the markup (R4); existing suites must stay green. |
| III. Minimal Dependencies | **PASS** | Zero new dependencies; plain anchor over the existing route (R1/R3 — explicitly rejected a toast lib). |
| IV. Honest Answers | **PASS** | FR-004 via the route's honest 404/502 + native download-failure affordance; nothing fabricated, nothing silenced. |
| V. Spec-Driven Replacement | **n/a** | Nothing superseded. |

No violations → no Complexity Tracking entries.

## Project Structure

### Documentation (this feature)

```text
specs/055-install-client-icon/
├── plan.md              # This file
├── research.md          # Phase 0 output (R1–R4)
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── header-button.md # Phase 1 output
└── tasks.md             # Phase 2 output (/speckit.tasks)
```

### Source Code (repository root)

```text
ai-chat-landing/
├── app/page.tsx                            # header block: + Install AGI Client anchor (icon-only, aria-label)
└── scripts/install-client-check.mjs        # CDP acceptance (placement, download identity, mobile order)
```

**Structure Decision**: single-file UI edit + one acceptance script — no new components (the header is inline in `app/page.tsx`; an extracted one-off component would be scaffolding).

## Complexity Tracking

> None — Constitution Check passed with no violations.

## Phases 0/1 outputs

- Phase 0: [research.md](research.md) — R1–R4 decided (anchor not fetch; icon-only + aria-label; no toast — native honest failure; CDP acceptance as the test layer).
- Phase 1: [data-model.md](data-model.md), [contracts/header-button.md](contracts/header-button.md), [quickstart.md](quickstart.md).
- Constitution re-check post-design: **PASS** — the design consumes existing contracts, adds no dependency, and encodes honest failure.
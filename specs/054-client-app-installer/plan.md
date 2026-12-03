# Implementation Plan: AGI Assistant Client App — one-click installer

**Branch**: `054-client-app-installer` | **Date**: 2026-12-01 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/054-client-app-installer/spec.md`; owner addenda: **unit + end-to-end test cases** and **error handling** (2026-12-01).

## Summary

A single self-contained PowerShell installer (`windows/client-install.ps1`) that a remote-Windows user downloads via a clickable link in the chat answer and runs once elevated; it installs or verifies every client-side component of the remote fleet (WindowsMCP :8800, OfficeMCP :8888, the spec-053 port bridge :18800/:18888, host-scoped firewall rules, the pinned health-check script) with per-component PASS/REPAIRED/FAIL/SKIP reporting, hidden-window starts (FR-011), fail-closed pin verification, idempotent re-run/upgrade, and a credential-free registration snippet. The Chat UI serves the artifact via `GET /api/client-app/install.ps1`. Research decisions in [research.md](research.md) (R1–R9); contracts in [contracts/](contracts/).

## Technical Context

**Language/Version**: PowerShell 5.1+ (installer, Windows client); TypeScript/Next.js route handler (Chat UI); Python 3.11 (deploy pin regeneration + contract tests).

**Primary Dependencies**: none new — schtasks/NetSecurity (OS), Python stdlib asyncio (existing `bridge.py`), Next route handler pattern (existing), pytest + vitest (existing).

**Storage**: files only — `windows/client-install.ps1` (repo, served verbatim); staged artifacts at fixed client paths (`C:\ProgramData\agentic-rag\{bridge,health}\`).

**Testing**: `tests/unit/test_client_installer_script.py` (source-level asserts), `tests/contract/test_client_installer_contract.py` (pin drift), `ai-chat-landing/app/api/client-app/*.test.ts` (route), `ai-chat-landing/scripts/client-install-check.mjs` (CDP E2E, owner-gated).

**Target Platform**: org-managed Windows 11 clients (PowerShell 5.1+, Python 3.9+ via `py`); Next.js host for the download route.

**Project Type**: ops script + web route + fleet contract.

**Performance Goals**: clean install < 10 min (SC-002); re-run < 2 min (SC-003); download route trivial (single file).

**Constraints**: no visible windows (FR-011/SC-007); no credentials in artifact or summary (FR-006); never uninstall-to-repair (R5); browser executes nothing automatically (assumption).

**Scale/Scope**: one artifact, one route, ~5 components; fleet scale = registry scale (existing).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Verdict | Notes |
|---|---|---|
| I. Contract Preservation | **PASS** | No MCP tool schema or `ask` field changes; the download route is a new Chat UI surface (additive); no consumer breaks. |
| II. Tests-First | **PASS (plan)** | Every behavior task in tasks.md will be test-first: unit (installer source), contract (pins), route unit, live E2E script — R8. |
| III. Minimal Dependencies | **PASS** | Zero new dependencies: schtasks/NetSecurity/PS + stdlib bridge + existing Next patterns; no Pester (deferred, R8 alternatives). |
| IV. Honest Answers | **PASS (load-bearing)** | FR-005/008/009/010 + Story 4 encode it: fail-closed pins, named failures, SKIP propagation, no unverified PASS, non-zero exit. |
| V. Spec-Driven Replacement | **n/a** | Nothing superseded; the runbook's manual procedure remains authoritative for operators, the installer packages it. |

No violations → **no Complexity Tracking entries**.

## Project Structure

### Documentation (this feature)

```text
specs/054-client-app-installer/
├── plan.md              # This file
├── research.md          # Phase 0 output (R1–R9)
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output
│   ├── installer-artifact.md
│   ├── installer-pins.md
│   └── download-route.md
└── tasks.md             # Phase 2 output (/speckit.tasks — NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
windows/
└── client-install.ps1                 # THE installer (pin table embedded)

ai-chat-landing/
├── app/api/client-app/
│   └── [file]/route.ts                # GET install.ps1 (attachment, no-store)
│   └── [file]/route.test.ts           # route unit tests
└── scripts/client-install-check.mjs   # CDP E2E acceptance (owner-gated)

src/agentic_rag_mcp/deploy/
└── host_assets.py                     # + stage_client_installer (pin regeneration)

tests/unit/test_client_installer_script.py       # installer source asserts
tests/contract/test_client_installer_contract.py # pin drift guard
```

**Structure Decision**: single project (repo-native layout) — the installer joins `windows/` beside `health-check.ps1`; the route joins the existing `app/api/` proxy family; deploy integration extends `host_assets.py` (the proven spec-048 staging module).

## Complexity Tracking

> None — Constitution Check passed with no violations.

## Test plan (owner addenda: unit + E2E + error handling)

**Unit (`tests/unit/test_client_installer_script.py`)** — source-level, Linux-runnable:
- pin table present, hex-64 format, health SHA == `HEALTH_SCRIPT_SHA256` constant;
- all 5 FR-002 components have install + verify + summary steps (regex/structure);
- all 3 autostart task actions carry `-WindowStyle Hidden` (FR-011) + onstart persistence;
- firewall rule strings carry the host-only `RemoteAddress`, never `Any`;
- no credential/token patterns in the source or the summary template (FR-006 gate);
- exit-code logic: `RESULT: OK` ⇔ exit 0.

**Route unit (`route.test.ts`)**: 200 + headers (attachment/no-store/content-type); served bytes hash == repo file hash; 404 on traversal/unknown; no-store on error paths.

**Contract (`test_client_installer_contract.py`)**: installer pins == live repo constants (bridge sha256, health sha) — the deploy re-pin drift guard.

**E2E (`client-install-check.mjs`, owner-gated)**: chat link → download → elevated run → summary all-PASS (SC-001) → host-side probes of 18800/18888 → reboot → re-probe (SC-007) → re-run idempotency (SC-003) → stale-pin upgrade drill (SC-004) → no-elevation refusal + source-down failure drill (error handling) → the existing remote battery incl. 3× health-check (SC-005).

**Error handling invariants (all layers)**: refusal before mutation (elevation/build/source); per-component FAIL names the component + one-line reason; SKIP propagation to dependents only; `RESULT:` line + exit code agree; nothing unverified reports PASS.

## Error handling design (owner addendum)

Boundary-first: elevation → OS/PS build → `py` availability → source reachability, each refusing honestly before any mutation. Per-component try/catch with sanitized one-line reasons; dependency-aware SKIP (bridge→services, firewall→bridge); independent components continue. Summary + registration snippet are credential-free and chat-pasteable. Resumable by construction: re-run repairs only what FAILed (idempotent keys: task names, rule DisplayNames, fixed paths). Full contract: [contracts/installer-artifact.md](contracts/installer-artifact.md) §Error handling.

## Phases 0/1 outputs

- Phase 0: [research.md](research.md) — R1–R9 all decided, 0 open markers.
- Phase 1: [data-model.md](data-model.md), [contracts/installer-artifact.md](contracts/installer-artifact.md), [contracts/installer-pins.md](contracts/installer-pins.md), [contracts/download-route.md](contracts/download-route.md), [quickstart.md](quickstart.md).
- Constitution re-check post-design: **PASS** (no new surface violates I–V; IV is strengthened by the contract's explicit refusal paths).
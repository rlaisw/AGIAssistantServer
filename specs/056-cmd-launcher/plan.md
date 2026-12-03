# Implementation Plan: install-agi-client.cmd — double-click UAC launcher

**Branch**: `056-cmd-launcher` | **Date**: 2026-12-01 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/056-cmd-launcher/spec.md` — owner-decided (2026-12-01): `.cmd` launcher + fetch-fresh, `.exe` conversion rejected.

## Summary

A tiny static batch launcher (`windows/install-agi-client.cmd`, ~15 lines) that turns the manual elevated-PowerShell recipe into **double-click → UAC → fetch-fresh run**: the unelevated leg self-relaunches via `-Verb RunAs`, the elevated leg downloads the current `install.ps1` from the served route into `%TEMP%` and runs it with the per-invocation policy bypass. A second static Chat UI route serves the launcher; the spec-055 header icon and the Hermes-lane link retarget to it; spec 054's installer and `.ps1` route are untouched. Research in [research.md](research.md) (R1–R4); contracts in [contracts/](contracts/).

## Technical Context

**Language/Version**: static batch (cmd.exe) + one existing Next.js route pattern (TypeScript, Node runtime) + Python contract tests.

**Primary Dependencies**: none new — cmd.exe, `powershell.exe` (on every Windows client), the existing `.ps1` route, pytest/vitest (existing).

**Storage**: `windows/install-agi-client.cmd` (static, never regenerated); `%TEMP%\agi-install.ps1` (transient fetch target).

**Testing**: `tests/contract/test_client_launcher_contract.py` (content whitelist, size, byte-stability); `app/api/client-app/install-agi-client.cmd/route.test.ts` (headers/hash/404/502); `scripts/install-client-check.mjs` (href retarget + launcher download); owner-gated live drills per [quickstart.md](quickstart.md).

**Target Platform**: org Windows 11 clients (double-click + UAC + cmd.exe); the Chat UI host serves both routes.

**Project Type**: ops launcher + web route addition.

**Performance Goals**: n/a (static file, one fetch).

**Constraints**: FR-002 UAC consent (never silent elevation); FR-003/004 fetch-fresh only (no local execution path); FR-005 < 1 KB plain text, no secrets, no installer content; FR-006 window held for readability; FR-007 honest failures; FR-008 installer behavior untouched.

**Scale/Scope**: one static file, one route, three one-line retargets (icon href, DSL sentence, docs pointers), three test files touched.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Verdict | Notes |
|---|---|---|
| I. Contract Preservation | **PASS** | Additive surface: new route + one-line retargets; the 054 `.ps1` route and installer contracts byte-untouched; the 055 icon contract changes only its `target` (a pointer line in its docs — the spec explicitly scopes this). |
| II. Tests-First | **PASS (plan)** | Launcher contract + route tests land before/with the artifact (R4); the acceptance script's href assertion changes with the retarget. |
| III. Minimal Dependencies | **PASS** | Zero new dependencies — cmd.exe + existing patterns; no ps2exe, no signing toolchain (that was the rejected method). |
| IV. Honest Answers | **PASS (load-bearing)** | FR-002/006/007: UAC decline, fetch failure, and window-close are all named, zero-mutation, never-silent paths; the launcher never claims success — the installer's `RESULT:` line is the only evidence. |
| V. Spec-Driven Replacement | **n/a** | Nothing superseded (the manual recipe remains valid — explicitly kept). |

No violations → no Complexity Tracking entries.

## Project Structure

### Documentation (this feature)

```text
specs/056-cmd-launcher/
├── plan.md              # This file
├── research.md          # Phase 0 output (R1–R4)
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   ├── launcher-artifact.md
│   └── launcher-route.md
└── tasks.md             # Phase 2 output (/speckit.tasks — NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
windows/
└── install-agi-client.cmd                          # THE launcher (static, ~15 lines)

ai-chat-landing/
├── app/api/client-app/install-agi-client.cmd/
│   ├── route.ts                                    # GET launcher (attachment, no-store)
│   └── route.test.ts                               # route unit tests
├── app/page.tsx                                    # header icon href → launcher route (one line)
└── scripts/install-client-check.mjs                # href target + launcher download assertions

dify/AGIAssistant/AGI_Assistant.yml                 # REMOTE CLIENT SETUP link → launcher route (one line)

tests/contract/test_client_launcher_contract.py     # launcher content contract
AGENTS.md / DEPLOY.md / specs/054,055 docs          # one-line pointers
```

**Structure Decision**: single project, repo-native layout — the launcher joins `windows/` (beside `client-install.ps1`); the route joins the `app/api/client-app/` family as a literal-path sibling of the `.ps1` route (same pattern, name-exact 404s).

## Complexity Tracking

> None — Constitution Check passed with no violations.

## Test plan

**Contract (`tests/contract/test_client_launcher_contract.py`)**: repo `.cmd` is plain text < 1 KB; contains the fetch URL, `-Verb RunAs`, `-ExecutionPolicy Bypass`, the manual-recipe fallback; contains **no** pin/base64 installer content and **no** credential-shaped literals; byte-stable (hash asserted against the recorded evidence value).

**Route (`route.test.ts`)**: 200 + `attachment`/`no-store`/content-type; served bytes hash-equal the repo `.cmd`; 404 unknown/traversal/query; 502 missing file.

**Acceptance (`install-client-check.mjs`)**: the header icon's `href` now targets the launcher route; the launcher downloads 200/attachment; placement between Share and theme unchanged.

**Live (owner-gated, quickstart §Validate)**: fresh-VM double-click → UAC → `RESULT: OK`; UAC-decline and unreachable-server drills; freshness drill across a re-pin.

**Error handling invariants (all layers)**: UAC decline = zero-mutation named abort; fetch failure = named + manual recipe + exit 1; no code path executes any local `.ps1`; success is only ever the installer's own `RESULT:` line.

## Error handling design

Boundary-first launcher: elevation probe before anything; UAC consent is the only elevation path (FR-002). Fetch failure is named with the manual fallback (FR-007) — never a silent no-op and never a local-file fallback. The elevated console is held open (`pause`) until the final `RESULT:` line is read (FR-006). All installer-side behavior (pins, components, hidden starts, mutex, OS/build/py/uv boundaries) is spec 054's, unchanged (FR-008) — today's live-debugged hardening carries through untouched.

## Phases 0/1 outputs

- Phase 0: [research.md](research.md) — R1–R4 decided (repo+route placement; the launcher content with all six FR mechanics; icon/link retarget; the four-layer test strategy), 0 open markers.
- Phase 1: [data-model.md](data-model.md), [contracts/launcher-artifact.md](contracts/launcher-artifact.md), [contracts/launcher-route.md](contracts/launcher-route.md), [quickstart.md](quickstart.md).
- Constitution re-check post-design: **PASS** — additive surface, zero new deps, honest-failure contract complete (UAC/fetch/read paths all named).
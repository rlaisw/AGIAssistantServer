# Research: install-agi-client.cmd — double-click UAC launcher (spec 056)

**Date**: 2026-12-01 | **Status**: complete | **Markers resolved**: 0 (spec carried none)

## R1 — Where the launcher lives and how it's served

**Decision**: `windows/install-agi-client.cmd` in the repo (beside `client-install.ps1`), served by a new sibling route `GET /api/client-app/install-agi-client.cmd` (`ai-chat-landing/app/api/client-app/install-agi-client.cmd/route.ts`) mirroring the existing `.ps1` route exactly: read the repo file, `attachment` disposition with the exact filename, `no-store`, 404 on any other path/query, honest 502 on read failure.

**Rationale**: the spec (FR-001) keeps the `.ps1` route untouched (fetch source + manual recipe) and adds the launcher as a second static surface; the existing route's pattern (headers, 404s, no-store) is proven and test-pinned.
**Alternatives considered**: serving both files from one dynamic route — rejected (the `.ps1` route's tests and 404 semantics are name-exact; a second sibling keeps both routes trivially reasoned about); `public/` static — rejected (same repo-file-canonical argument as spec 054 R3; env-overridable path keeps tests honest).

## R2 — The launcher's content (the elevation + fetch + run sequence)

**Decision**: a ~15-line static `.cmd`:

```bat
@echo off
REM AGI Assistant Client App launcher (spec 056): double-click -> UAC -> fetch-fresh run.
set "URL=http://agia.tvb.com.hk/api/client-app/install.ps1"
set "TMP_PS1=%TEMP%\agi-install.ps1"
net session >nul 2>&1
if %errorlevel%==0 goto :elevated
echo Asking for Administrator (UAC) to install the AGI Assistant Client App...
powershell -NoProfile -Command "Start-Process '%~f0' -Verb RunAs"
exit /b
:elevated
powershell -NoProfile -Command "try { Invoke-WebRequest -Uri '%URL%' -OutFile '%TMP_PS1%' -UseBasicParsing } catch { exit 1 }"
if errorlevel 1 (
  echo Could not fetch the installer from %URL%.
  echo Manual recipe: elevated PowerShell, then
  echo   powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1
  pause & exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%TMP_PS1%"
```

Key mechanics, each a tested/pinned property:
- **UAC (FR-002)**: `net session` detects elevation; the unelevated leg re-launches itself via `Start-Process -Verb RunAs` → native UAC prompt; a "No" on the prompt aborts the re-launch — nothing runs, nothing mutates (the elevated leg never starts).
- **Fetch-fresh (FR-003/004)**: the elevated leg downloads the served `install.ps1` to `%TEMP%` and runs **only that file** — no `%~dp0` local lookup, no Downloads juggling; the server route is `no-store`, so the fetched build is the current pin. `%TEMP%` is per-user and transient (spec Assumption).
- **Policy (FR-003)**: `-ExecutionPolicy Bypass -File` for this invocation only — the same explicit per-run bypass as the manual recipe.
- **Honest failure (FR-007)**: fetch failure → named message + the manual recipe + `pause` so the unelevated console (or the UAC-declined case) shows it; no local fallback file is ever executed.
- **Window/readability (FR-006)**: the installer runs in the elevated console window; its final `pause`-equivalent is the installer's own output plus a trailing `pause` so the window stays open until the user reads `RESULT:`.
- **Plain text (FR-005/SC-004)**: ~15 lines, no secrets, no embedded installer content; never regenerated (the URL is the only config, matching the deployment origin).

**Rationale**: standard Windows org pattern (self-elevating `.cmd` shim); every property traces to an FR; nothing for AV to fingerprint beyond the generic downloaded-file notice.
**Alternatives considered**: `-Verb RunAs` directly launching powershell with the fetch inline — rejected (two quoting layers in one command line; the self-relaunch form is the battle-tested idiom); embedding the installer — rejected by the spec (FR-003).

## R3 — Icon/link pointer (the 055 contract amendment)

**Decision**: the spec-055 header icon **and** the Hermes-lane answer link point at the **launcher route** (`/api/client-app/install-agi-client.cmd`); the `.ps1` route stays published and documented (fetch source + manual recipe). Changes: `app/page.tsx` header anchor `href` (one line), the DSL `REMOTE CLIENT SETUP` sentence (one line), the 054/055 docs pointers (one line each).

**Rationale**: FR-001 says the icon/link serve the launcher; keeping both routes live preserves the manual recipe and the fetch source.
**Alternatives considered**: leaving the icon on `.ps1` and only the answer link on `.cmd` — rejected (two download paths for the same affordance confuse the UX; the spec names the icon surface).

## R4 — Testing (Constitution II)

**Decision** — three layers, all Linux-runnable + one owner-gated live:

| Layer | Location | What it pins |
|---|---|---|
| Launcher-content contract | `tests/contract/test_client_launcher_contract.py` | The repo `.cmd` is plain text < 1 KB; contains the exact fetch URL, `-Verb RunAs`, `-ExecutionPolicy Bypass`, the manual-recipe fallback text; contains **no** credential-ish literals and **no** installer content (no `$PIN_`, no base64 blob); byte-stable (hash recorded in the test's evidence comment) |
| Route tests | `ai-chat-landing/app/api/client-app/install-agi-client.cmd/route.test.ts` | 200 + attachment/no-store headers; served bytes == repo `.cmd`; 404 on other names/traversal/query; 502 on missing file |
| 055 acceptance update | `scripts/install-client-check.mjs` | The header icon's href now targets the launcher route; the launcher downloads (200, attachment) |
| Live E2E (owner-gated) | quickstart.md §validate | Fresh VM: icon → `.cmd` download → double-click → UAC accept → full installer output → `RESULT: OK`; decline-UAC and unreachable-server drills; stale-local-copy ignored drill |

**Rationale**: repo convention (source-contract tests for Windows artifacts; route tests for the Next surface; CDP for placement; owner-gated live for Windows truth — the exact lesson of the spec-054 live-debug day).
**Alternatives considered**: parsing the `.cmd` with a shell linter — rejected (no Windows runner; the text contract covers the failure classes that matter: wrong URL, embedded content, secrets).

## Resolved clarifications → spec impact

None pending — the spec carried 0 markers and the method fork was owner-decided pre-spec. R2's exact content shape is a plan-level design within the spec's FR boundaries (all six mechanics trace to FR/SC lines).
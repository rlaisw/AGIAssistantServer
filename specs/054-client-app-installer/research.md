# Research: AGI Assistant Client App — one-click installer (spec 054)

**Date**: 2026-12-01 | **Status**: complete | **Markers resolved**: 0 (spec carried none)

## Research tasks & findings

### R1 — What "the client stack" concretely is (from DEPLOY.md + code)

**Decision**: The installer's component list is exactly the DEPLOY.md spec-053 client-registration contract:

| # | Component | Concrete form today | Installer duty |
|---|---|---|---|
| 1 | Windows automation service (WindowsMCP) | `uv tool` `windows-mcp` v0.8.8, per-user Scheduled Task **`windows-mcp-server`**, listens `127.0.0.1:8800` | Install + start hidden + verify listening |
| 2 | Office automation service (OfficeMCP) | `officemcp sse --port 8888 --host 127.0.0.1 --folder C:\OfficeMCP`, task **`office-mcp-server`** (host convention) | Install + start hidden + verify listening |
| 3 | Port bridge (spec 053) | `services/client-bridge/bridge.py` — pure-stdlib, forwards `18800→127.0.0.1:8800`, `18888→127.0.0.1:8888`, autostart task **`agentic-rag-port-bridge`** (`/sc onstart`) | Stage + start hidden + verify forwards answer |
| 4 | Firewall rules | `agentic-rag windows-mcp bridge` (TCP 18800, RemoteAddress 10.161.141.94), `agentic-rag officemcp bridge` (TCP 18888, same) | Create/repair idempotently, host-scoped only |
| 5 | Pinned health script | `windows/health-check.ps1` → `C:\ProgramData\agentic-rag\health\health-check.ps1`, SHA-256 `7f24dc85…efbc0` (re-verified at run time by the wrapper) | Stage + hash-verify + upgrade stale in place |

**Rationale**: FR-002/FR-010 mirror the runbook verbatim; the feature *packages* the procedure (spec Assumptions). Nothing new is invented.
**Alternatives considered**: a lighter "agent-ready" subset (drop firewall/health) — rejected: each dropped component reproduces a known remote-failure bug (unreachable bridge → `error:windows-mcp-lane-unavailable`; stale script → fail-closed health refusals).

### R2 — Hidden background start (FR-011, owner request 2026-12-01)

**Decision**: PowerShell 5.1-compatible **`Start-Process -WindowStyle Hidden`** for any visible-console process the installer starts immediately, plus **schtasks with a hidden-window invocation** for the three autostart tasks (`/sc onstart` or onlogon as today) — concretely: register the task's action as `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File <script>` (bridge) / the service's own windowless entrypoints where they exist (`officemcp sse` console → hidden PS wrapper). SYSTEM-run onstart tasks show no window anyway (session 0), but the explicit Hidden wrapper makes it true for **user-interactive** starts and for the bridge when run as a limited task. The installer itself must be visible (it prints the summary), everything it spawns must not be.
**Rationale**: stdlib/OS-native, no new dependencies (Constitution III); covers both the install-time start and the across-reboot persistence in one idiom.
**Alternatives considered**: pythonw.exe for the bridge (windowless interpreter — works when Python is from the Store/`py` launcher resolves `pythonw`; fragile across org images) → used as the *preferred* form with Hidden-PS as the portable fallback; VBS shim (outdated, AMSI-sensitive) — rejected.

### R3 — Where the installer artifact lives & how it's served (FR-001)

**Decision**: One self-contained PowerShell script, `windows/client-install.ps1` **in the repo**, **served by the Next.js Chat UI as a static-ish download route** `GET /api/client-app/install.ps1` (`app/api/client-app/[file]/route.ts` or single dynamic segment) that streams the repo file with `Content-Type: text/plain; charset=utf-8` (or `application/octet-stream`) + `Content-Disposition: attachment` + **no caching header** (pinned file, may be re-pinned). The chat answer's markdown link `[Install AGI Assistant Client App](/api/client-app/install.ps1)` renders natively (relative http(s) href survives the react-markdown sanitizer — proven by the reports-URL link fix, bug `complete-report-is-not-clickable-link`). No sidecar route needed: the file ships with the Chat UI deployment.
**Rationale**: reuses the house download pattern (image-proxy/mcp-action proxy are precedent); keeps one artifact in one repo path (`windows/`, next to `health-check.ps1`); FR-001's "clickable link" needs only a same-origin href.
**Alternatives considered**: sidecar static route (`:28080`) — rejected (the sidecar serves API routes, not files; adds a fetch hop through the mcp-action proxy); Dify file upload — rejected (answer-local links are ephemeral; the runbook must be owner-pinnable). **Ship inside `ai-chat-landing/public/`** — considered; rejected because `windows/` keeps repo canonical + the route can inject the current pin hash as a header/comment.
**Resolution**: route handler reads `windows/client-install.ps1` from a configurable path env (`CLIENT_INSTALLER_PATH`, default repo-relative) — no public/ duplication.

### R4 — Pinning & hash verification (FR-003/FR-009)

**Decision**: The installer embeds, at the top, a pin table (name → SHA-256) for every component it stages: `bridge.py` (SHA from repo), `health-check.ps1` (`HEALTH_SCRIPT_SHA256` from `mcp_action/health.py` — today `7f24dc85…`), plus the WindowsMCP/OfficeMCP **package version strings** it expects (e.g. `windows-mcp==0.8.8`). `deploy redeploy` rebuilds the installer file only when its inputs change (it is a host asset — `deploy/host_assets.py` gains a `stage_client_installer` step that regenerates pins from the live constants and re-verifies on both sides). Staging a component whose decoded/piped content hash ≠ pin → **refuse, name it, skip** (User Story 4 scenario 2).
**Rationale**: mirrors the proven spec-048 fail-closed staging discipline (`host_assets.stage_health_script`).
**Alternatives considered**: signed installer ( Authenticode) — out of scope for an internal fleet, org package source + hash pins are the boundary today.

### R5 — Idempotency & repair (FR-004)

**Decision**: Every install step is compare-then-act: schtasks `/create /f`-equivalent semantics via `Set-ScheduledTask`/re-create with same name (no duplicate names possible — task name is the key); firewall rules by `DisplayName` (`Get-NetFirewallRule -DisplayName` → parameter diff → `Set-NetFirewallRule`); files by hash (overwrite **only** when different + pin-matching); bridge re-start only if not listening (port test before start). Statuses: `PASS` (already correct), `REPAIRED` (changed), `FAIL` (cannot reach expected state), `SKIP` (dependency failed).
**Rationale**: task/rule names are stable keys in the runbook; hash-keyed file idempotency follows the health-script upgrade rule ("re-copy on every update" → `REPAIRED`).
**Alternatives considered**: uninstall-then-reinstall for repair — rejected (window of unavailability on live clients; the bridge serves the health-check).

### R6 — Self-check + registration snippet (FR-010/FR-006)

**Decision**: Post-install self-check, all via stdlib PS: `Test-NetConnection 127.0.0.1 -Port 8800/8888/18800/18888` (listening), bridge end-to-end (`Invoke-WebRequest 127.0.0.1:18800/sse` canonical-Host → expects a response/timeout-with-connection, not connection-refused), staged script `Get-FileHash` vs pin, **no visible component windows** (verify: task action strings carry `-WindowStyle Hidden`; process owner scan for windows owned by the three components — honest `SKIP` if the check cannot run elevated enough). Registration snippet = `COMPUTERNAME` + the machine's **origin IP as the sidecar sees it** (`ipconfig` primary-IP logic mirrored from the health script's `Get-PrimaryIPv4` pattern, same DNS-suffix preference) + the registry toml lines pre-filled. No secrets, no tokens (FR-006).
**Rationale**: every element already exists in the fleet's own scripts — the health script's primary-IP selection is the proven pattern; port tests are stdlib.
**Alternatives considered**: calling the sidecar to self-register — rejected (installer gains no server-side write path by design; registration stays operator-gated).

### R7 — Error handling architecture (owner request: "add error handling")

**Decision**: The installer is a fail-closed pipeline with a single summary and non-zero exit:
- **Boundary checks first** (elevation, OS build/PS version, Python/`py` availability, org package source reachability) — refuse honestly before touching anything.
- **Per-component try/catch** → `FAIL: <component>: <one-line reason>`; a failed component marks its dependents `SKIP` (bridge depends on services; firewall rules depend on bridge; health script is independent).
- **Never partial-silent**: every step's outcome lands in the summary; the last line is `RESULT: OK` (all PASS/REPAIRED) or `RESULT: PARTIAL/FAILED — see above; re-run after fixing the named components` with exit code 0 only on full success (SC-001).
- **Resumability**: because every step is idempotent, re-running after a failure repairs only the failed parts (FR-004) — the summary names exactly what to fix.
- **Audit**: the summary text (component statuses + machine name/IP) is user-safe to paste back into chat; it contains no credentials by construction (FR-006).
**Rationale**: the trust-boundary discipline from the constitution (Honest Answers, IV) applied to a user-runnable artifact — the same pattern as the mcp-action sanitized audit.
**Alternatives considered**: a `-Verbose`-only log file — rejected (summary-only is the house style; the chat-pasteable summary IS the support artifact).

### R8 — Testing strategy (owner request: "unit tests and end-to-end test cases")

**Decision** — three layers, matching the repo's `tests/` conventions:

| Layer | Location | What runs | What's mocked |
|---|---|---|---|
| **Unit** (parse/logic) | `tests/unit/test_client_installer_script.py` | PSScriptAnalyzer-style static asserts on the installer source: pin table present + format, every FR-002 component has an install+verify+summary step, FR-011 hidden-start strings on all three task registrations, firewall RemoteAddress scoping string, no credential literals (regex scan), exit-code logic present | Nothing — pure text/AST checks on the .ps1 (PS parsing via python `re`, or `powershell -NoProfile -Command` for syntax check on Windows CI) |
| **Unit** (route) | `ai-chat-landing/app/api/client-app/route.test.ts` | Next route test: GET streams the file, content-type/disposition/no-store headers, 404 on unknown filename, **file-served-hash == repo file hash** | Filesystem via fixture |
| **E2E (live, owner-gated)** | `ai-chat-landing/scripts/client-install-check.mjs` | CDP acceptance on a real (or VM) client: fetch the chat answer's link → download → run in elevated PS → capture summary → assert all-PASS → reboot machine → re-probe ports from host → assert bridges/services healthy | Nothing (live) |
| **Contract** (fleet) | `tests/contract/test_client_installer_contract.py` | The installer source pins (bridge SHA, health SHA) == the repo constants (drift guard against `deploy` re-pin without regenerating the installer) | None — pure source-vs-constant check |

E2E acceptance gates (from spec SCs): SC-001 fresh-VM all-PASS, SC-003 re-run no duplicates < 2 min, SC-007 post-reboot zero visible windows (host-side port probe + user desktop check), SC-005 the existing remote acceptance battery (incl. 3× remote health-check) on an installer-only machine.
**Rationale**: repo convention is exactly this split (unit/contract under `tests/`, CDP acceptance under `ai-chat-landing/scripts/`); PS testing stays text-level on Linux CI (no Windows runner) — the live script is the Windows-truth layer, owner-gated like the mcp-action checks.
**Alternatives considered**: Pester on Windows CI — rejected for now (no Windows runner in this repo's CI; Pester would be a nice future addition inside the E2E script).

### R9 — Route/table: how the link gets into the answer (FR-001)

**Decision**: No DSL change for v1 — the answer's link comes from the **Hermes-lane instructions + finalizer** the same way the health-check offer does: when the user asks to set up their machine for AGI Assistant remote control, the agent's answer (existing General/Hermes lane) includes the markdown link `[Install AGI Assistant Client App](/api/client-app/install.ps1)`. The finalizer's URL handling already passes through same-origin http(s) links (proven by mcp-action reports links); no honesty-check interplay is needed (no route family gating on this path).
**Rationale**: minimal-diff (Constitution III/lazy style); the DSL finalizer already renders links.
**Alternatives considered**: a Dify answer-template change — deferred (not needed; the lane prompt text gains one sentence in the plan's tasks).

## Resolved clarifications → spec impact

None pending — spec carried 0 markers; research decisions R2/R3/R4 land as plan-level defaults under existing FRs.

## Open items deliberately deferred to tasks.md

- Exact task-name/action strings for WindowsMCP/OfficeMCP autostart on **clients** (host uses `windows-mcp-server`; client install may mirror or adopt `agentic-rag-*` names) — pinned when tasks are written.
- `pythonw` vs Hidden-PS preference per machine image — decided at install time (R2 fallback chain).
- Org package-source URL for WindowsMCP/OfficeMCP binaries (uv/pip index vs direct) — environment decision recorded in quickstart prerequisites, not code.
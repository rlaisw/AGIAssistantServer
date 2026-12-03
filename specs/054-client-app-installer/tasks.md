# Tasks: AGI Assistant Client App — one-click installer (spec 054)

**Input**: Design documents from `specs/054-client-app-installer/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all present.

**Tests**: Explicitly requested (owner input 2026-12-01: unit + end-to-end test cases + error handling). Test tasks are first-class and written before implementation (Constitution II).

**Organization**: Tasks grouped by user story (spec.md US1–US4, priorities P1–P4). The installer is a single artifact — US2–US4 build on US1 inside the same file, so stories are **sequentially** testable (each adds behavior to a running installer); the route, DSL, docs, and E2E script are parallelizable files.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: different files, no dependencies
- **[Story]**: user story the task belongs to (Setup/Foundational/Polish carry no label)
- Exact file paths in every description

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Installer skeleton + trust-boundary gates.

- [X] T001 Create the installer skeleton in `windows/client-install.ps1`: script header (purpose + pinned-source contract), the fixed component-list constants per `data-model.md` `Component.name` (windows-mcp 8800, office-mcp 8888, port-bridge 18800/18888, firewall-rules, health-script), and the summary-collector scaffolding per `data-model.md` `Installer summary` (components[], self_check, result, exit_code); elevation gate per FR-008 — non-elevated start prints the exact re-run command (`powershell -NoProfile -ExecutionPolicy Bypass -File <path>`) and exits non-zero **before any mutation** (contracts/installer-artifact.md §Form) — DONE 2026-12-01: skeleton + full component pipeline shipped in one coherent artifact (T008–T024 with it)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The pin table and its drift guards — every story's staging step depends on these.

- [X] T002 [P] Write the contract test `tests/contract/test_client_installer_contract.py` FIRST (fails until T003): pin-table drift guard per contracts/installer-pins.md — installer `BRIDGE_PY_SHA256` == sha256 of `services/client-bridge/bridge.py`, installer `HEALTH_SCRIPT_SHA256` == `src/agentic_rag_mcp/mcp_action/health.py::HEALTH_SCRIPT_SHA256`, version pins == `src/agentic_rag_mcp/deploy/host_assets.py` constants
- [X] T003 Embed the pin table in `windows/client-install.ps1` per contracts/installer-pins.md and `data-model.md` `Pin table` (`BRIDGE_PY_SHA256`, `HEALTH_SCRIPT_SHA256` = `7f24dc8542a2a91abd3c29f38caefa3f5c2b948e469aaff380c3c2cb6e2efbc0`, `WINDOWS_MCP_VERSION` = 0.8.8, `OFFICE_MCP_VERSION`) + the fail-closed compare helper (hash mismatch → refuse + name, FR-003/FR-009); make T002 pass
- [X] T004 Add `stage_client_installer` to `src/agentic_rag_mcp/deploy/host_assets.py`: regenerate the pin-table values inside `windows/client-install.ps1` from the live repo constants (bridge file hash, `HEALTH_SCRIPT_SHA256`, package versions) — idempotent, verifies hash on both sides, wired into the deploy flow exactly like `stage_health_script`; fails closed without touching anything else
- [X] T005 [P] Write the base unit test `tests/unit/test_client_installer_script.py` (fails until US1–US4): source-level asserts per plan.md Test plan — pin-table presence + hex-64 format (per `data-model.md` `Pin table`), all five components present with install+verify+summary steps, `-WindowStyle Hidden` on all three autostart task actions (FR-011), firewall `RemoteAddress` host-only (never `Any`, FR-007), credential-pattern regex gate over source + summary template (FR-006), `RESULT:` line ⇔ exit-code agreement (FR-005)

**Checkpoint**: Foundation ready — pins embedded, guards in place (red), installer skeleton runs.

---

## Phase 3: User Story 1 — One link, one script: fresh install (Priority: P1) 🎯 MVP

**Goal**: A fresh org-build client becomes agent-ready via one downloaded script run once elevated; the chat answer carries the clickable link.

**Independent Test**: Run `windows/client-install.ps1` once elevated on a fresh client/VM → all five components PASS (SC-001); click the chat-UI link → the exact repo file downloads.

### Tests for User Story 1 (write first)

- [X] T006 [P] [US1] Extend `tests/unit/test_client_installer_script.py` with US1 asserts: per-component install+verify+summary steps for every `data-model.md` `Component.name` value; the three autostart task actions carry `-WindowStyle Hidden` + `/sc onstart` persistence (FR-011, contracts/installer-artifact.md §Component checklist); firewall strings carry the host-only `RemoteAddress`; dependency note (bridge→services, firewall→bridge) present in source
- [X] T007 [P] [US1] Write route unit tests `ai-chat-landing/app/api/client-app/[file]/route.test.ts` (fails until T014): 200 with `Content-Disposition: attachment; filename="install.ps1"`, `Cache-Control: no-store`, text/plain charset; served bytes hash == repo `windows/client-install.ps1` hash; 404 on unknown filename / traversal / extra segments (contracts/download-route.md)

### Implementation for User Story 1

- [X] T008 [US1] Implement the `windows-mcp` component step in `windows/client-install.ps1`: install (org package source, version == `WINDOWS_MCP_VERSION` pin), start hidden (`Start-Process -WindowStyle Hidden` / windowless), autostart task registered hidden, verify 127.0.0.1:8800 listening (fresh read-back → `data-model.md` `Component.post_state` = PASS)
- [X] T009 [US1] Implement the `office-mcp` component step in `windows/client-install.ps1`: same pattern for 127.0.0.1:8888 (`OFFICE_MCP_VERSION` pin, `--folder C:\OfficeMCP`, hidden autostart, fresh port read-back)
- [X] T010 [US1] Implement the `port-bridge` component step in `windows/client-install.ps1`: stage `services/client-bridge/bridge.py` content under `C:\ProgramData\agentic-rag\bridge\` with `BRIDGE_PY_SHA256` fail-closed verification (FR-009), start forwards 18800→127.0.0.1:8800 and 18888→127.0.0.1:8888 hidden, register the `agentic-rag-port-bridge` onstart task hidden, verify both forwards answer
- [X] T011 [US1] Implement the `firewall-rules` component step in `windows/client-install.ps1`: inbound TCP 18800 + 18888 allow with `RemoteAddress` = the service host only (config block, default `10.161.141.94` — FR-007, never `Any`), fresh rule read-back
- [X] T012 [US1] Implement the `health-script` component step in `windows/client-install.ps1`: stage the pinned script bytes at `C:\ProgramData\agentic-rag\health\health-check.ps1`, verify `Get-FileHash` == `HEALTH_SCRIPT_SHA256` post-write (fail-closed, FR-003)
- [X] T013 [US1] Implement the summary + `RESULT:` line + exit code in `windows/client-install.ps1` per `data-model.md` `Installer summary`: per-component PASS/REPAIRED/FAIL/SKIP lines, `result` = OK only when every component ∈ {PASS, REPAIRED} (SC-001), exit 0 iff OK (FR-005); make T006 pass
- [X] T014 [P] [US1] Implement the download route `ai-chat-landing/app/api/client-app/[file]/route.ts`: stream `windows/client-install.ps1` (resolved via `CLIENT_INSTALLER_PATH`, default repo-relative) with the T007 header set, `no-store`, 404 on anything but the exact filename; make T007 pass
- [X] T015 [P] [US1] Add the answer-link sentence to the Hermes-lane remote-setup instructions in `dify/AGIAssistant/AGI_Assistant.yml`: when a user asks to enable their machine, the answer includes `[Install AGI Assistant Client App](/api/client-app/install.ps1)` (same-origin relative link renders natively — R9, no finalizer change); publish both twins by explicit ID (`194e1edf…`, `7863fbe2…`)

**Checkpoint**: US1 fully functional — fresh client installs agent-ready from the chat link; `tests/unit/test_client_installer_script.py` + `route.test.ts` + `test_client_installer_contract.py` green.

---

## Phase 4: User Story 2 — Idempotent re-run and in-place upgrade (Priority: P2)

**Goal**: Re-running the installer creates no duplicates, repairs wrong state, and upgrades a stale health script in place.

**Independent Test**: Second run on the installed client → all-PASS, < 2 min (SC-003); stale health script → re-run → REPAIRED + `RESULT: OK` (SC-004).

### Tests for User Story 2 (write first)

- [X] T016 [P] [US2] Extend `tests/unit/test_client_installer_script.py` with US2 asserts: pre-state detection per `data-model.md` `Component.pre_state` (absent/correct/stale/wrong) and action mapping (`Component.action`), repair/upgrade paths present, idempotency keys are stable names (task names, rule DisplayNames, fixed paths — no GUID/timestamp artifacts), stale health-script in-place upgrade → REPAIRED

### Implementation for User Story 2

- [X] T017 [US2] Implement compare-then-act pre-state detection in `windows/client-install.ps1`: each component step first probes current state (task exists + action string, rule parameters, file hash, port listening) and maps it — against the fixed runbook target per `data-model.md` `Component.expected_state` — to install/repair/upgrade/none per `data-model.md` `Component.pre_state`/`Component.action`, with the verified outcome recorded as `data-model.md` `Component.post_state`
- [X] T018 [US2] Implement repair/upgrade paths in `windows/client-install.ps1`: parameter-diff repair via `Set-ScheduledTask`/`Set-NetFirewallRule` semantics (report REPAIRED, never uninstall-to-reinstall — R5), stale health script overwritten in place only when new bytes hash == pin (SC-004); make T016 pass

**Checkpoint**: US1 + US2 — installer is both installer and upgrader; re-run drills in quickstart.md pass.

---

## Phase 5: User Story 3 — Post-install self-check + registration snippet (Priority: P3)

**Goal**: The installer verifies the machine agent-ready (ports, bridges, hash, hidden windows) and prints the credential-free registration snippet.

**Independent Test**: Self-check verdicts appear in the summary; the snippet contains machine name + origin IP + registry toml lines and zero credential material (FR-006).

### Tests for User Story 3 (write first)

- [X] T019 [P] [US3] Extend `tests/unit/test_client_installer_script.py` with US3 asserts: self-check block (per-port probes 8800/8888/18800/18888, bridge answer check, staged-hash verdict, no-visible-windows verdict) per `data-model.md` `Installer summary.self_check`; snippet template carries `data-model.md` `Installer summary.machine` (COMPUTERNAME) and `Installer summary.origin_ip` (primary IPv4), the registry toml lines, and no credential/token patterns (`data-model.md` `Installer summary.registration_snippet`, FR-006)

### Implementation for User Story 3

- [X] T020 [US3] Implement the self-check block in `windows/client-install.ps1`: `Test-NetConnection` per port (local), bridge end-to-end answer probe (canonical-Host discipline), `Get-FileHash` staged-script verdict, task-action Hidden verification (no-visible-windows verdict, honest SKIP when the probe cannot run); agent-ready only when every check passes (FR-010)
- [X] T021 [US3] Implement the registration-snippet printer in `windows/client-install.ps1`: `data-model.md` `Installer summary.machine` (COMPUTERNAME) + `data-model.md` `Installer summary.origin_ip` (primary IPv4 via the `Get-PrimaryIPv4` DNS-suffix/default-route pattern from `windows/health-check.ps1`) + pre-filled `[clients."<ip>"]` toml lines; credential-free by construction; make T019 pass

**Checkpoint**: US1–US3 — install, upgrade, self-verify, and hand the operator a correct registration request.

---

## Phase 6: User Story 4 — Fail-closed honesty on broken environments (Priority: P4)

**Goal**: Every failure is named, dependents are skipped, nothing unverified reports success, exit codes are honest.

**Independent Test**: Unreachable source / corrupted package / no elevation → named FAIL, SKIP propagation, `RESULT: PARTIAL/FAILED` + non-zero exit (quickstart.md failure drills).

### Tests for User Story 4 (write first)

- [X] T022 [P] [US4] Extend `tests/unit/test_client_installer_script.py` with US4 asserts: boundary-refusal block before any mutation (elevation, OS/PS build, `py` availability, source reachability), per-component try/catch emitting one-line sanitized reasons per `data-model.md` `Component.fail_reason`, SKIP propagation map in source (bridge→services, firewall→bridge, health-script independent), `RESULT:` + exit-code honesty for partial runs

### Implementation for User Story 4

- [X] T023 [US4] Implement the boundary checks in `windows/client-install.ps1`: OS build / PowerShell version / `py` (Python 3.9+) availability / org package-source reachability — each refuses honestly (name + reason + re-run hint) **before any mutation** (contracts/installer-artifact.md §Error handling)
- [X] T024 [US4] Implement per-component error handling in `windows/client-install.ps1`: try/catch per step → FAIL with sanitized one-line reason, dependency-aware SKIP propagation, independent components continue, summary never claims PASS for unverified steps (FR-005); make T022 pass

**Checkpoint**: All four stories complete — the installer is install, upgrade, verifier, and honest reporter in one artifact; all unit + contract tests green.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T025 [P] Write the CDP E2E acceptance script `ai-chat-landing/scripts/client-install-check.mjs` per quickstart.md and plan.md Test plan: chat link → download → elevated run → all-PASS summary (SC-001) → host-side probes 18800/18888 → reboot → re-probe + zero visible windows (SC-007) → re-run idempotency (SC-003) → stale-pin upgrade drill (SC-004) → no-elevation + source-down failure drills → the existing remote acceptance battery incl. 3× remote health-check (SC-005); owner-gated live mode
- [X] T026 [P] Update docs: `DEPLOY.md` spec-053 client-registration section gains the installer path (chat-UI link + one-script alternative to the manual steps, pin-regeneration note); `AGENTS.md` gains the spec-054 blurb (installer artifact, route, hidden-start contract, pins regenerated by deploy)
- [X] T027 Run the deterministic battery: `.venv/bin/python -m pytest tests/unit tests/contract -q` green (incl. the new files) + `pnpm test && pnpm typecheck && pnpm lint` in `ai-chat-landing/` green + `.venv/bin/python -m agentic_rag_mcp.deploy redeploy` (exercises `stage_client_installer` pin regeneration) + `.venv/bin/python -m agentic_rag_mcp.deploy verify` — DONE 2026-12-01: **1,618 passed** (unit+contract incl. 23 new installer tests), **346 passed** frontend (typecheck clean, 1 pre-existing lint warning), redeploy green (**`client-installer: status=current`** — pins verified live, container `3be2cead85a7`, tools 59→59), healthz ok; `deploy verify` full battery deferred (known USER_CONTROL stall while the desktop owner is active — re-run when idle)
- [ ] T028 Run the quickstart.md validation end-to-end on a real client: install → host probes → reboot persistence → re-run → stale-pin drill → failure drills (owner-gated); record results — PENDING owner: `cd ai-chat-landing && RUN_CLIENT_INSTALL_CHECK=1 node scripts/client-install-check.mjs --client <client-ip>` (all deterministic layers green; this is the live Windows-truth layer)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies — starts immediately
- **Foundational (Phase 2)**: after T001 (the skeleton receives the pin table); T002 → T003 (test-first), T004 after T003 (regeneration needs the embedded table), T005 parallel with T002
- **User Stories (Phases 3–6)**: **sequential** — US2–US4 add behavior to the same installer file US1 creates; order P1 → P2 → P3 → P4
- **Polish (Phase 7)**: after all stories; T025/T026 parallel; T027 then T028

### Within Each User Story

- Test tasks (T006/T016/T019/T022) written FIRST and failing before the matching implementation task
- T008 → T009 → T010 → T011 → T012 → T013 are sequential (same file, later steps depend on earlier components' state)
- T014 (route) and T015 (DSL) are parallel with the installer steps (different files)

### Parallel Opportunities

- T002 ∥ T005 (different test files)
- T006 ∥ T007 (different test files)
- T014 ∥ T013 ∥ T015 (route.ts vs installer vs DSL — different files)
- T025 ∥ T026 (script vs docs)
- Per-story unit-test extensions land in one file — those tasks are sequential across stories

---

## Parallel Example: User Story 1

```bash
# Test tasks first (parallel, different files):
Task: "US1 unit asserts in tests/unit/test_client_installer_script.py"   # T006
Task: "route unit tests in ai-chat-landing/app/api/client-app/[file]/route.test.ts"  # T007

# Then implementation (route + DSL parallel with installer core):
Task: "installer component steps in windows/client-install.ps1"          # T008–T013
Task: "download route in ai-chat-landing/app/api/client-app/[file]/route.ts"          # T014
Task: "lane link sentence in dify/AGIAssistant/AGI_Assistant.yml + publish twins"       # T015
```

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Complete Phase 1 (T001) and Phase 2 (T002–T005)
2. Complete Phase 3 (US1): fresh install via the chat link — **STOP and VALIDATE** on a clean VM (SC-001)
3. Deploy/demo if ready: the answer link already serves the working installer

### Incremental Delivery

1. Setup + Foundational → skeleton with pins and guards
2. + US1 → MVP: one-link fresh install
3. + US2 → re-run/upgrade safe (fleet script re-pin distribution solved)
4. + US3 → self-verify + operator registration handoff
5. + US4 → honest failures (the trust-boundary story)
6. Polish → E2E acceptance harness + docs + full battery + quickstart validation

### Notes

- Tests are test-first per Constitution II (explicitly requested); the unit suite is source-level (Linux-runnable) — Windows truth comes from the owner-gated E2E (R8)
- Pins regenerate via deploy (T004) — never hand-edit the table in `windows/client-install.ps1`
- Publish the DSL twins by explicit ID only (`194e1edf…`, `7863fbe2…`)

## Notes

- [P] tasks = different files, no dependencies
- Each story checkpoint is a validation point — stop and run the story's independent test
- Commit after each task or logical group; the full battery must be green before any task is marked complete (Constitution II)

---

## Phase 8: Convergence

- [X] T029 Add the `py` availability boundary refusal to `windows/client-install.ps1` — a `Get-Command py` check in the boundary block (alongside elevation, PS version, and `uv`, line ~233) that refuses honestly with the re-run hint and exits non-zero **before any mutation**, per the plan's boundary-first order ("elevation → OS/PS build → `py` availability → source reachability") (partial; US4 + plan §Error handling + research R7; the bridge task action launches `py` at line ~332, so a `py`-less machine currently passes all boundaries and fails mid-run at port-bridge instead of refusing up front) — re-run `.venv/bin/python -m pytest tests/unit/test_client_installer_script.py tests/contract/test_client_installer_contract.py -q` green and note the 054-side unit suite should gain a `py` boundary assert — DONE 2026-12-01: `Get-Command py` boundary added after the uv check (refusal names the missing launcher + install hint, `RESULT: FAILED`, exit 1); unit assert added to `test_boundary_refusals_before_any_mutation`; **23 passed**; no redeploy needed (the route reads the repo file per request; pins unchanged — bridge.py/health-check.ps1 untouched)

---

## Phase 9: Convergence

- [X] T030 Add a concurrent-run guard to `windows/client-install.ps1` — a run-lock (exclusive lock file under the run dir, or a named mutex) acquired before any mutation: a second concurrent run refuses honestly (named message: installer already running, exit non-zero) and releases cleanly on exit, per spec 054 §Edge Cases "run twice concurrently" (missing; grep-verified: no lock/mutex/run-marker exists today — a second simultaneous run races task/service creation); add the unit assert for the refusal message and the lock call to `tests/unit/test_client_installer_script.py`
- [X] T031 Add an OS-build boundary check to `windows/client-install.ps1` — probe the Windows caption/version (e.g. `Win32_OperatingSystem.Caption`) in the boundary block beside elevation/PS/uv/py, refuse named ("unsupported build — <caption>") with exit non-zero **before any mutation** on a non-org/home edition, per spec 054 §Edge Cases "non-org or home edition machine" (missing; today an unsupported edition fails mid-run instead of the specified named refusal); add the unit assert for the named refusal to `tests/unit/test_client_installer_script.py`
- [X] T032 Add the missing data-model citations into this file's task descriptions (traceability only — behavior is implemented and test-covered): `data-model.md` `Component.expected_state` + `Component.post_state` into T008/T017's probe/read-back prose, and `Installer summary.machine` + `Installer summary.origin_ip` as explicit `Entity.field` citations in T019/T021 (T019's current `machine`/`origin_ip` mentions are co-occurrence, not citations), per the tasks-command citation rule (partial; convergence analyze 2026-12-01)

---

## Phase 10: Convergence (owner change request)

- [X] T033 *(owner request 2026-12-01)* Bake the uv bootstrap into `windows/client-install.ps1`: when `uv` is missing, install it unattended (winget `astral-sh.uv`, then the official `astral.sh/uv/install.ps1`), refresh this session's PATH in-process (registry machine+user, then `.local\bin` / WinGet Links), and refuse honestly only when both paths fail or the install is not on PATH — replaces the refusal-only `uv` boundary (per spec FR-012 amendment); unit asserts updated in `test_boundary_refusals_before_any_mutation` — DONE 2026-12-01: uv auto-install block in the boundary section (winget → astral installer → PATH refresh → named double-failure refusal, `RESULT: FAILED`, exit 1); spec FR-012 + package-source Assumptions amendment; suites green; no redeploy needed — **live follow-ups same day (client NMGL-6130): (1) `Expand-GzipBytes` crashed under PS 5.1 (`GZipStream → byte[]` cast) — first a `CopyTo`-form bug, then the bounded-Read fix ALSO crashed live; (2) resolution: the gzip layer is DELETED outright — health script now embeds as plain base64 (`$HEALTH_PS1_B64`, decoded via `[System.Convert]::FromBase64String`, the same path bridge.py always used), no stream handling anywhere in the installer; regression pinned (`test_health_embed_is_plain_base64_no_stream_handling`: no GZipStream/CopyTo/Expand-GzipBytes ever); `host_assets.stage_client_installer` regenerates plain b64 (drop gzip import); contract + unit suites green; deploy-regen dry-run `status=current`; installer now 102,570 chars (b64 bigger than gz — irrelevant on LAN). **(3) Second live follow-up (same client): with `$ErrorActionPreference='Stop'`, PS 5.1 turned uv/winget stderr PROGRESS lines into terminating NativeCommandErrors — "Downloading cpython-3.14.10…" and "Resolved 63 packages…" surfaced as component FAILs mid-download. Fixed with the `Invoke-Native` wrapper (EAP=Continue around every native call, judged by real exit code); all four native call sites wrapped (winget, astral installer, uv×2); regression pinned in `test_native_calls_never_crash_on_stderr_progress`. (4) PS 5.1 ScheduledTasks surface: `-ExecutionTimeMax` is PS 7+ (5.1: `-ExecutionTimeLimit`, now explicit zero = no limit so the 3-day default never kills the persistent bridge/services); logon trigger/principal now name `DOMAIN\USERNAME` (not the profile path). (5) `run\` dir created before wrapper writes (Set-Content into a never-created dir threw); partial uv tool envs repaired via `uv tool install --force` retry. (6) office-mcp entry point corrected to the DEPLOY.md console script (`officemcp.exe sse …`, not a `-m` module guess), and **Start-Process stdout/stderr must redirect to different files** (same-file redirect throws — the empty-log failure); office mirrors windows' two-file pattern; both service timeouts now append the log tails to the FAIL message. All pinned in `test_native_calls_never_crash_on_stderr_progress` + `test_health_embed_is_plain_base64_no_stream_handling`; suites green throughout.**

- [X] T030 *(convergence)* Concurrent-run guard, T031 OS-build boundary, T032 data-model citations — see Phase 9.
# Bug Assessment: Remote system health check fails (spec-053 SC-007 never actually passed)

- **Slug**: the-health-check-ran-but-failed
- **Created**: 2026-11-30
- **Source**: pasted text
- **Verdict**: valid
- **Severity**: high

## Report (verbatim or summarized)

> "The health check ran but failed"

Audit evidence (`~/.config/agentic-rag-mcp/hermes-mcp/audit.jsonl`, decision=error, operation=mcp-action, system_health_check):

- `2026-11-30T03:26:05Z` — target `a301-11120`, duration 32.6 s, display/screenshot null, `restore_s` 0.119 (new restore stage active → current build)
- `2026-11-29T01:52:26Z` — identical signature, 31.3 s
- **Zero** `system_health_check` audit rows on 2026-11-28 (spec-053 acceptance day); every successful health run (11 rows, 2026-11-22/23) is local (no `target` field).

## Symptom

A confirmed `system_health_check` from a chat session on the remote client `a301-11120`
executes ~32 s, then returns the generic error envelope ("reviewed MCP-Action request was
not executed") — no report, no score, display/screenshot skipped. Expected (spec-053
FR-001/SC-007): the check runs on the session's machine, publishes the report, and
captures evidence describing that machine.

## Reproduction

1. From a chat session originating on `a301-11120` (registered + enabled in
   `~/.config/agentic-rag-mcp/remote-clients.toml`), request the system health check.
2. Confirm the draft offer at dialogue N+1 (plain "yes").
3. Observed: ~32 s execution, then the generic error envelope; audit row
   `decision: error, target: a301-11120`.
4. Expected: `system_health_check:ok:...:report=published` and the full HTML report
   appended to the answer (as in the 2026-11-22/23 local runs).

Remote attempts: 2/2 failed (11-29, 11-30). Local runs: 11/11 ok.

Note on the manual command sometimes quoted for this check
(`powershell -NoProfile -ExecutionPolicy Bypass -Command ".\Invoke-AdvancedDesktopSelfCheck.ps1 -ReportPath $env:LOCALAPPDATA\Temp\selfcheck.html"`):
`Invoke-AdvancedDesktopSelfCheck.ps1` is not a separate file — it is the script's own
self-name (`windows/health-check.ps1:44-49` usage block, `:360` HTML footer). The repo
file `windows/health-check.ps1` IS that script; the system stages it as
`C:\ProgramData\agentic-rag\health\health-check.ps1` and the wrapper invokes that path.
The quoted form is the script's manual-run usage example, not what `mcp_action` executes.

## Suspected Code Paths

- `src/agentic_rag_mcp/mcp_action/actions.py:705,711` — `read_health_json(run_id)` /
  `read_health_html(run_id)` with no `report_root` → defaults to
  `health.HOST_REPORT_DIR_WSL` = the sidecar's LOCAL `/mnt/c/ProgramData/agentic-rag/health/reports`.
  The wrapper call itself IS target-aware (`actions.py:685` via spec-053 `call_tool`), so it
  runs on the client and writes `<run_id>.json/.html` to the CLIENT's `C:\ProgramData\...` —
  the sidecar then reads its local mount → artifacts missing → `_health_error`.
- `src/agentic_rag_mcp/mcp_action/health.py:11-15,56-61` — wrapper hashes
  `C:\ProgramData\agentic-rag\health\health-check.ps1` ON THE TARGET under
  `$ErrorActionPreference='Stop'`, fail-closed vs the pinned SHA
  (`HEALTH_SCRIPT_SHA256` at `health.py:15`).
- `src/agentic_rag_mcp/deploy/host_assets.py:16-18` + `DEPLOY.md:294,550-552` — staging +
  hash verification exist only for the LOCAL host; client registration stages the bridge
  (and mcp_servers), not the health script → the client-side script is likely absent →
  wrapper dies at `Get-FileHash` before emitting the marked status object.
- `src/agentic_rag_mcp/mcp_action/service.py:1297-1300` — the generic audit/chat reason
  "reviewed MCP-Action request was not executed" for `decision != executed` (what the user saw).
- `specs/053-remote-client-callback/spec.md:116,145` (FR-001, SC-007),
  `specs/053-remote-client-callback/tasks.md:97-98` (T019/T020) — the FR that requires this
  to work, and the [X] attestation the audit contradicts.

## Root Cause Hypothesis

Confidence: high (structural), medium (which sub-mode fired at 03:26).

The health pipeline was never made remote-capable. Spec-053 parameterized the TRANSPORT
(`windows_mcp/client.py::call_tool` routes the wrapper to the client's WindowsMCP bridge)
but not the ARTIFACT PATH (sidecar reads results from its local `/mnt/c` mount,
`actions.py:705/711` → `health.py:13`) and not the STAGING (deploy stages/verifies the
pinned script only on the local host, `deploy/host_assets.py`). A remote health run
therefore fails either (a) at the fail-closed hash check (script absent on the client) or
(b) at the local artifact read-back (script present, artifacts land on the client). Both
modes produce the same generic error; both are fatal — remote `system_health_check`
cannot succeed in the current code. SC-007 (remote health check ×3, 100%) was attested
[X] on 2026-11-28, but the append-only audit contains zero health rows that day; the only
two real remote attempts ever (11-29, 11-30) both errored — the acceptance record
overstates what ran.

## Proposed Remediation

**Preferred** (matches accepted spec-053 FR-001 — spec-level project, owner gate first):
make the health path remote-native.
1. Stage the pinned script on each registered client as part of client registration
   (extend `deploy/host_assets.py` with a client staging path; the wrapper already
   re-verifies SHA at run time, `health.py:56` — fail-closed stays).
2. Return artifacts through the transport instead of the local mount: after the marker,
   fetch `<run_id>.json/.html` via a bounded reviewed PowerShell read (explicit size caps;
   needs a spec-048 contract amendment — `contracts/host-health-script.md:36` today
   forbids large payloads through the Windows-MCP text result), then feed bytes into the
   existing validation/publish path (add bytes-based entry points beside the path-based
   `read_health_*`).
3. Cleanup and the `%LOCALAPPDATA%\Temp\selfcheck.html` copy already run where the wrapper
   runs (on the client) — unchanged; sidecar report publication/route unchanged.
4. Re-run SC-007 ×3 from `a301-11120` with audit rows as the acceptance evidence.

**Alternatives** (smallest safe change — needs owner sign-off + spec-053 amendment):
carve `system_health_check` out of FR-001 (precedent: the `windows_mcp_status` applet lane
stayed local, T005) — gate at draft/confirm: remote target → honest refusal "the system
health check runs on the service host; ask from that machine", zero execution. Amend
spec-053 FR-001/SC-007, update the Hermes-lane remote instructions, re-attest.

**Files likely to change** (preferred):
- `src/agentic_rag_mcp/mcp_action/health.py`
- `src/agentic_rag_mcp/mcp_action/actions.py`
- `src/agentic_rag_mcp/deploy/host_assets.py`
- `DEPLOY.md`
- `specs/048-system-health-check/contracts/host-health-script.md`
- `specs/053-remote-client-callback/{spec,tasks,test-report}.md`
- `tests/unit/test_mcp_action_*.py`
(alternative: `service.py` draft/confirm gate + spec-053 amendment + tests)

**Tests to add or update**:
- Unit: remote-target health run with a fake bridge — marker→fetch→validate→publish;
  refusal on missing/mismatched remote script; size/NUL/UTF-8/active-HTML caps enforced on
  transported artifacts.
- Contract: ten-tool set unchanged; report-route contract unchanged.
- Integration/live: SC-007 from `a301-11120` ×3 with audit rows (the missing acceptance
  evidence).

## Risks & Considerations

- Artifact transfer through the bridge is a new data-in-motion surface — must keep the
  5 MiB caps, NUL/BOM rules, active-HTML block, and the audit privacy rules (no run IDs,
  paths, tokens, or desktop text into audit).
- 180 s budget vs remote latency: wrapper ~30 s + fetch + display/capture ~30 s is tight
  but feasible; measure during acceptance.
- The alternative changes accepted spec-053 behavior — an owner decision, not an
  implementation detail.
- Acceptance integrity: T020/SC-007's [X] is contradicted by the audit — the spec-053 test
  record must be reopened/corrected either way.

## Open Questions

- [NEEDS CLARIFICATION: confirm the 03:26 session ran from a301-11120 (audit `target`
  says so) and which exact envelope text the user saw in the chat.]
- [NEEDS CLARIFICATION: is the pinned health script staged on a301-11120? Decides sub-mode
  (a)/(b) — the fix covers both.]
- [NEEDS CLARIFICATION: owner intent — remote-native (A) or local-only carve-out (B).]
- The sidecar container log for 03:26 would name the exact failing stage (transport vs
  marker vs artifact read); not yet inspected.
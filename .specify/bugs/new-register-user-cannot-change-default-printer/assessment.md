# Bug Assessment: New register user cannot change default printer — WindowsMCP service down on NMGL-6130

- **Slug**: new-register-user-cannot-change-default-printer
- **Created**: 2026-12-02
- **Source**: pasted text
- **Verdict**: valid
- **Severity**: high

## Report (verbatim or summarized)

> "billy.test@tvb.com.hk new register user cannot change default printer"

Audit evidence (`~/.config/agentic-rag-mcp/hermes-mcp/audit.jsonl`, 2026-12-02):

| ts (UTC) | op | decision | target | reason |
|---|---|---|---|---|
| 05:34:57 | mcp-action (system_health_check) | **error** | nmgl-6130 | `system_health_check:error: …` (same window) |
| 05:36:19 | mcp-action (windows_default_printer) | **error** | nmgl-6130 | `windows_default_printer:error: reviewed MCP-Action request was not executed.` |
| 05:36:49 | mcp-action (windows_default_printer) | **error** | nmgl-6130 | same envelope |
| 05:37:29 | mcp-action (windows_default_printer) | **error** | nmgl-6130 | same envelope |

Live probe (2026-12-02 05:49, this assessment):

- `http://10.161.92.32:18800/sse` (WindowsMCP bridge) → **unreachable (ReadTimeout)** —
  `error:windows-mcp-lane-unavailable … recover with start the Scheduled Task:
  schtasks /run /tn windows-mcp-server`
- `http://10.161.92.32:18888/sse` (OfficeMCP bridge) → **HTTP 200** (healthy)

## Symptom

billy.test (newly registered fleet user on NMGL-6130) asks the assistant to change the default
printer; the proposal/confirm flow works, but the confirmed action errors out with the generic
envelope and nothing changes. Expected: the reviewed `windows_default_printer` action executes on
their machine and reports verified before/after state.

## Reproduction

1. From NMGL-6130 (`10.161.92.32`, signed in as billy.test), ask the assistant to change the
   default printer; confirm the proposal at N+1.
2. Observed: error envelope ("reviewed MCP-Action request was not executed"); audit row
   `decision: error`, `target: nmgl-6130`, action `windows_default_printer`.
3. Mechanism (probe-confirmed): the action's execution/verification/display/capture pipeline
   drives **WindowsMCP on the target machine via its bridge (`:18800` → `127.0.0.1:8800`)** —
   that service is **down**, so every WindowsMCP-dependent stage fails and the action refuses.
4. Cross-check: the office lanes from the same machine work (bridge `:18888` → 200); the
   05:34 system-health-check from the same machine errored the same way (its display/capture
   also need WindowsMCP).

[NEEDS CLARIFICATION: what happened on NMGL-6130 between 2026-12-01 ~14:42 (installer verified
port 8800 listening, `RESULT: OK`) and 2026-12-02 05:34 (first error)? Reboot? Logoff? Service
crash? Task Scheduler → `windows-mcp-server` → Last Run Result / history will say.]

## Suspected Code Paths

- **WindowsMCP service on NMGL-6130** (client-side state, not repo code) — the root cause: its
  bridge `:18800` is ReadTimeout while the sibling office service answers. Registered as an
  **open follow-up in the previous bug's test.md**
  (`.specify/bugs/the-excel-window-was-not-brought-to-the-foreground/test.md` §Residual Risks,
  verified still open at this assessment).
- `windows/client-install.ps1:175-176` — the service task's `-AtLogOn -User
  DOMAIN\<installing-user>` trigger: if the machine rebooted and the currently logged-in Windows
  account differs from the installer's, the trigger will not start the service for that session
  (the multi-account gap noted when this installer was designed). Check whether this is what
  happened.
- `src/agentic_rag_mcp/mcp_action/service.py` error path — the audit/answer envelope
  (`reviewed MCP-Action request was not executed`) is honest but **generic**: it does not carry
  the underlying lane reason the sidecar already knows (`error:windows-mcp-lane-unavailable …
  schtasks /run /tn windows-mcp-server`). Same naming-the-cause improvement the health-check bug
  (`the-health-check-ran-but-failed`) drove for its own envelope.
- Routing is **not** implicated: `remote-clients.toml` carries nmgl-6130 (added 05:15 today), and
  every audit row carries `target: nmgl-6130` — the registry fix from the previous bug works.
- The **gateway `mcp_servers` registration for nmgl-6130 is also missing**
  (`~/.hermes/config.yaml` has only a301-11120 entries — other open follow-up), but `mcp_action`
  does not depend on it: the sidecar drives the target's WindowsMCP through the bridge directly.
  It blocks the *agent* lanes (hermes_* deep turns), not this action.

## Root Cause Hypothesis

Confidence: **high** (mechanism probe-confirmed; the "why is it down" part is medium, pending
client-side check).

The WindowsMCP service on NMGL-6130 is not running — its bridge times out while the office
service on the same machine answers. Every confirmed `windows_default_printer` (and
`system_health_check`) attempt from billy.test's machine routes correctly to nmgl-6130 but then
fails in the WindowsMCP-dependent stages (execution target, before/after read-back, Settings
display, screenshot capture), producing the generic error envelope. The service was listening
at install time (2026-12-01 14:42, installer self-check passed) and is down now — the most
likely causes are a reboot/logoff where the task's `-AtLogOn` trigger did not refire (the
installer registered it for the *installing* user's logon; a different/current account or a
failed trigger leaves it dead), or a service crash. Not a regression in repo code; not a
registration/routing issue. The secondary finding: the error envelope hides the actionable
cause (`windows-mcp-lane-unavailable` + its exact recovery command) that the sidecar's own lane
probe already reports — the user saw "not executed" instead of "start this task".

## Proposed Remediation

**Preferred** (three parts — 1 fixes the user now, 2 finds the persistence gap, 3 makes the
envelope self-diagnosing):

1. **Restart the service on NMGL-6130** (client-side, elevated PowerShell — operator/user with
   hands on the machine): `schtasks /run /tn windows-mcp-server`, then re-probe
   `http://10.161.92.32:18800/sse` from the host (expect `reachable: True`), then re-run the
   printer confirm from billy.test's chat — expect
   `windows_default_printer:ok:verification=reported:display=displayed…` in the audit.
2. **Diagnose the downtime** (same client session): Task Scheduler → `windows-mcp-server` →
   Last Run Result + history; whether a reboot/logoff preceded 05:34; whether the `-AtLogOn`
   trigger is bound to the account that is actually logged in. If the trigger is the problem,
   re-run the installer (idempotent — it repairs the task) **as the account that will use the
   machine**, and run the reboot drill (SC-007-class persistence check, the still-pending
   T014/T028 acceptance) to confirm it survives the next reboot.
3. **Name the cause in the mcp-action error envelope** (repo change, same pattern as the
   health-check bug): when a confirmed action fails, include the underlying lane/
   transport reason the sidecar already holds (e.g. `…: error:windows-mcp-lane-unavailable —
   … recover with: schtasks /run /tn windows-mcp-server`) instead of the bare
   "reviewed MCP-Action request was not executed", in both the audit row and the chat answer.
   This turns a support ticket into a self-diagnosing message.

**Alternatives** considered:

- Auto-restart/health-watch on the client (a watchdog task reviving WindowsMCP): rejected for
  now — adds a always-running component with policy questions; the honest refusal + named
  recovery is the house pattern. Could be a future installer option.
- Gateway registration for nmgl-6130 (the other open follow-up): **should be done** (it blocks
  the agent lanes for this machine) but is **not this bug** — it does not affect
  mcp_action/default-printer.

**Files likely to change**:

- Part 3 only: `src/agentic_rag_mcp/mcp_action/service.py` (error-envelope reason pass-through)
- `tests/unit/test_mcp_action_tool.py` or `tests/unit/test_mcp_action_concurrency.py` (envelope
  assertion with the lane reason)
- Parts 1–2: no repo files (client machine state + docs already carry the recovery hint)

**Tests to add or update**:

- Part 3: a unit test pinning that a failed confirmed action's audit/answer envelope carries
  the underlying lane reason (fail a fake bridge → expect the
  `windows-mcp-lane-unavailable` text in the envelope), and that success envelopes are unchanged.

## Risks & Considerations

- The printer action **failed honestly** — no wrong-machine mutation, no partial change; the
  trust boundary held. The cost is support friction, not safety.
- Blast radius while down: every WindowsMCP-dependent path from nmgl-6130 — default printer,
  Word duplex, system-health-check display/capture, diagnostics (`hermes_run_command` /
  `hermes_run_powershell` / applets also route through WindowsMCP on the target), and the
  mcp-action verification/display stages. The office lanes keep working (office bridge healthy).
- If the `-AtLogOn` multi-account gap is confirmed (part 2), that is a **design gap in the
  installer's task registration** for shared machines — worth a spec note or installer change
  (e.g. per-service `-AtStartup` under SYSTEM, like the bridge) rather than a per-machine patch.
- Part 3 touches the shared error envelope used by all three reviewed actions — keep the change
  additive (append reason), and re-run the mcp-action DSL/unit suites (the honesty-check code
  node compares envelopes verbatim in places).
- billy.test's data note from the previous bug stands (morning office files in the host's
  `C:\OfficeMCP\`).

## Open Questions

- [NEEDS CLARIFICATION: the downtime cause on NMGL-6130 — reboot? logoff? crash? Task
  Scheduler's Last Run Result for `windows-mcp-server` decides; also whether the logged-in
  account matches the installer's (the `-AtLogOn` binding).]
- [NEEDS CLARIFICATION: does the owner want part 3 (envelope reason pass-through) fixed in this
  bug's cycle, or fixed as the two open follow-ups (service restart + gateway registration)
  close the incident and part 3 goes to a spec-level change?]
- The 05:34 system-health-check error from the same machine shares this root cause — one
  service restart clears both.
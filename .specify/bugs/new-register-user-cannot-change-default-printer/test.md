# Bug Verification: New register user cannot change default printer

- **Slug**: new-register-user-cannot-change-default-printer
- **Tested**: 2026-12-02
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: partial

## Summary

The repo half of the fix (error envelope now names the WindowsMCP lane cause + its exact recovery command) is verified at every deterministic layer — new unit test passes, suite green, deployed container asserted to carry the fix, ruff clean. The user's actual symptom is **not yet gone**: WindowsMCP on NMGL-6130 is **still down** (live probe ReadTimeout), the client-side restart (fix.md §Follow-ups, part 1) has not been performed, and no post-fix printer run exists in the audit (last attempt 05:37:29, pre-fix). The envelope change makes the next failure self-diagnosing, but the printer change itself needs the service started on the client machine first.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction — live transport (post-fix) | `probe_windows_mcp(url='http://10.161.92.32:18800/sse')` | **fail (client-side, open)** | `ReadTimeout → error:windows-mcp-lane-unavailable … recover with start the Scheduled Task: schtasks /run /tn windows-mcp-server` — the service was NOT restarted; the fix.md follow-up part 1 remains outstanding. Office bridge `:18888` answered 200 at fix time (not re-probed this phase — unchanged machine, no client action taken) |
| Reproduction — end-to-end printer run (post-fix) | audit grep for new `windows_default_printer` rows | **not-run** | No rows after 05:37:29 (pre-fix attempts); billy.test has not re-run the printer confirm. The post-fix audit row would carry the new envelope (with the lane hint) — the first real run will evidence both |
| New / updated tests | `pytest tests/unit/test_mcp_action_tool.py -q` | **pass** | **68 passed**, incl. `test_word_confirm_error_envelope_names_the_windows_mcp_lane_reason` (answer envelope + error audit row carry the hint + `schtasks` recovery command; privacy asserts intact) |
| Regression suite | `pytest tests/unit tests/contract -q` | **pass (fix-phase run cited)** | **1,629 passed** at ~06:00 (fix phase); zero source changes since — not re-run this phase |
| Deployed container carries the fix | `docker exec agentic-rag python …` (assert on `_invoke` source) | **pass** | Container `bf4156aa0d47` (redeploy at fix time) contains the classification; `healthz` ok at fix time |
| Lint | `ruff check` on the three touched files | **pass** | All checks passed |
| Reason bounding | (static check, fix phase) | **pass** | actions `_bounded` truncates at 450 chars before service relays; generic + hint ≈ 330 chars — the full hint rides, never host text |

## Output Excerpts

Live probe (the still-open client-side cause):

```text
nmgl-6130 :18800 -> ReadTimeout
  error:windows-mcp-lane-unavailable — … recover with start the Scheduled
  Task: schtasks /run /tn windows-mcp-server
```

The pre-fix audit rows (what the new envelope will replace — first a failure to compare, then a passing run):

```text
05:36:19 | error | nmgl-6130 | windows_default_printer:error: reviewed MCP-Action request was not executed.
05:36:49 | error | nmgl-6130 | windows_default_printer:error: reviewed MCP-Action request was not executed.
05:37:29 | error | nmgl-6130 | windows_default_printer:error: reviewed MCP-Action request was not executed.
(no rows after — service restart + re-run pending)
```

Suites: `68 passed in 1.10s` (tool suite, this phase) · full battery `1628→1629 passed` (fix phase) · container assert ok.

## Residual Risks

- **The client-side restart is the blocking action** (elevated PowerShell on NMGL-6130 → `schtasks /run /tn windows-mcp-server`): until then every WindowsMCP-dependent action from that machine — printer, duplex, health-check display/capture, diagnostics, applets — fails (now with a self-diagnosing message). The office lanes keep working (`:18888` healthy at fix time).
- **Downtime cause undiagnosed** (fix.md part 2): without Task Scheduler's history on NMGL-6130, the `-AtLogOn` multi-account suspicion stands unconfirmed — if that is the gap, the service will die again on the next reboot/logoff cycle (the pending reboot persistence drill, installer SC-007, would prove it either way).
- The envelope change is additive and **only fires on failure** — success envelopes (`windows_default_printer:ok:verification=reported…`) are byte-identical to before (pinned by the existing ok-path tests in the 68).
- `system_health_check` failures still carry the generic health envelope (deliberately left out of this cycle — the service restart clears its 05:34 error too).
- Gateway registration for nmgl-6130 remains open (agent lanes blocked for that machine — the other bug's follow-up).

## Recommendation

Hold → close after the client-side step. The repo fix is done, tested, and deployed — nothing more is implementable from here. The sequence to close this bug: **(1)** on NMGL-6130, elevated PowerShell → `schtasks /run /tn windows-mcp-server` (or just reboot the machine if the task is healthy — it is an onlogon trigger; if it does not come back, the `-AtLogOn` binding is confirmed as the persistence gap and the installer re-run is the repair); **(2)** verify from the host: the `:18800` probe returns `reachable: True`; **(3)** billy.test re-runs the printer confirm from their chat — expect the audit row `windows_default_printer:ok:verification=reported:display=displayed…` with the window on their screen. If instead it fails again, the new envelope will name the cause itself — paste it here and that becomes the next assessment's evidence. Then `/speckit.bug.test` once more for the clean close.
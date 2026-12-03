# Bug Fix: New register user cannot change default printer — envelope now names the WindowsMCP lane cause

- **Slug**: new-register-user-cannot-change-default-printer
- **Fixed**: 2026-12-02
- **Assessment**: ./assessment.md
- **Status**: partial

## Summary

The user-visible symptom had two layers: the actionable cause (WindowsMCP service down on NMGL-6130 — a client-machine state, fixed by restarting the service there) and the envelope's failure to name it (repo). The repo half is fixed: the mcp-action error envelope (audit row + chat answer) now carries the sanitized, actionable WindowsMCP lane hint with its exact recovery command (`schtasks /run /tn windows-mcp-server`) when the failure is the transport being down, instead of the bare generic "reviewed MCP-Action request was not executed" — the same naming-the-cause pattern as the health-check bug. The client-side restart (part 1) and downtime diagnosis (part 2) require hands on the machine and remain open follow-ups.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `src/agentic_rag_mcp/mcp_action/actions.py` | modified | `_ActionError` gains an optional sanitized `reason`; `_invoke` classifies the transport failure **before** raising — a `windows-mcp-lane-unavailable` lane outage carries the sanitized actionable hint (service on the target machine unreachable + the exact recovery command), every other transport detail stays internal; `execute_default_printer` + `execute_word_printer_duplex` catch `_ActionError` first and append its hint to the bounded failure reason (host text never crosses, unchanged) |
| `src/agentic_rag_mcp/mcp_action/service.py` | modified | the failed-action audit/answer envelope (line ~1299) appends the result's sanitized `reason` (which now includes the lane hint) after the generic line — `"windows_default_printer: reviewed MCP-Action request was not executed. … error:windows-mcp-lane-unavailable — … schtasks /run /tn windows-mcp-server"` |
| `tests/unit/test_mcp_action_tool.py` | added test | `test_word_confirm_error_envelope_names_the_windows_mcp_lane_reason` — a confirmed action failing with the lane-outage failure must surface the hint + recovery command in **both** the answer envelope and the error audit row, with host-text privacy asserts intact |

## Diff Highlights

`actions.py` — classification at the boundary:

```python
if out.get("status") != "ok" or out.get("truncated"):
    lane_reason = out.get("reason") if isinstance(out.get("reason"), str) else None
    if lane_reason and "windows-mcp-lane-unavailable" in lane_reason:
        raise _ActionError(
            "host transport failed",
            reason=("error:windows-mcp-lane-unavailable — the WindowsMCP service "
                    "on the target machine is unreachable; recover with start "
                    "the Scheduled Task: schtasks /run /tn windows-mcp-server"),
        )
    raise _ActionError("host transport failed")
```

`service.py` — the envelope passes it through:

```python
result_reason = result.get("reason")
suffix = f" {result_reason}" if isinstance(result_reason, str) and result_reason else ""
kwargs["reason"] = f"{label}: reviewed MCP-Action request was not executed.{suffix}"
```

## Tests Added or Updated

- `tests/unit/test_mcp_action_tool.py::test_word_confirm_error_envelope_names_the_windows_mcp_lane_reason` — pins that a confirmed action failing via the lane outage surfaces the sanitized hint + `schtasks /run /tn windows-mcp-server` in the answer reason and the error audit row (privacy asserts run too).

## Local Verification

- Commands run:
  - `pytest tests/unit/test_mcp_action_tool.py -q` → **68 passed** (incl. the new test)
  - `pytest tests/unit tests/contract -q` → **1,629 passed**
  - `ruff check` on the three touched files → **All checks passed**
  - Reason bounding confirmed: actions `_bounded` truncates at 450 chars before service relays — generic text + hint ≈ 330 chars, fits
  - `.venv/bin/python -m agentic_rag_mcp.deploy redeploy` → **ok: 7 steps** (container `bf4156aa0d47`, tools 59→59)
  - `docker exec agentic-rag python …` → **container carries the envelope fix** (in-container `_invoke` source asserted) + `healthz` ok
- Manual checks: live probe re-confirmed during assessment — `:18800` still ReadTimeout (client-side, expected open), `:18888` 200.

## Deviations from Assessment

- **Part 1 (service restart) and part 2 (downtime diagnosis) are not in this fix** — they need hands on NMGL-6130 (elevated client session); recorded as blocking follow-ups below. The repo-side part 3 was the full scope of what `/speckit.bug.fix` can apply here.
- **Implementation shape**: the assessment sketched "include the underlying lane/transport reason the sidecar already holds". The transport reason never existed past `actions._invoke` — it collapsed into the sanitized generic there (correctly: host text must not cross). So the fix adds the classification at `_invoke` (sanitized hint constructed there, never relaying raw lane text) rather than passing a raw reason up from the transport. Same behavior, honest provenance.
- `system_health_check` errors were **not** given the same envelope treatment this cycle — its failures flow through the health envelope (`_health_execute`), a different path; the assessment noted the 05:34 health error shares the *cause* (down service), which the client restart clears anyway. Left as-is to keep this change minimal.

## Follow-ups

- **BLOCKING (client-side, hands on NMGL-6130):** elevated PowerShell → `schtasks /run /tn windows-mcp-server`; re-probe `http://10.161.92.32:18800/sse` (expect reachable); then billy.test re-runs the printer confirm → expect `windows_default_printer:ok:verification=reported:display=displayed…` and the window on their screen. This clears the *actual* printer failure for the user; the envelope fix only makes the failure self-diagnosing.
- **Diagnose the downtime** (same session): Task Scheduler → `windows-mcp-server` Last Run Result/history; whether a reboot/logoff preceded 05:34; whether the `-AtLogOn` binding matches the logged-in account. If it is the multi-account gap, re-run the installer as the using account + run the pending reboot persistence drill (installer SC-007).
- **Gateway registration for nmgl-6130** (open follow-up from the previous bug) — blocks the agent lanes for that machine; `mcp_servers` block is printed verbatim in that bug's test.md §Recommendation.
- `/speckit.bug.test slug=new-register-user-cannot-change-default-printer` once the client restart has happened and one real printer run exists.
- The DEPLOY.md:539 "REGISTERATION" typo (previous bug's report) is still open for any docs pass.
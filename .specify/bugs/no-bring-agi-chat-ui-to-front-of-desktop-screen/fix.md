# Bug Fix: Chat UI not brought to front after "set default printer finished"

- **Slug**: no-bring-agi-chat-ui-to-front-of-desktop-screen
- **Fixed**: 2026-11-29T05:20:00Z
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

The pre-action foreground probe returned the PID-0 pseudo-process name "Idle" (a NULL foreground window at probe time) and the restore stage passed that garbage into `App switch`, which burned 24.1 s hunting "Application Idle" before failing — so nothing was ever switched to front. The probe script now guards NULL windows/PID 0 and emits the `.exe` executable name, the service rejects sentinel/shell names, a fresh retry probe runs at restore time, and the audit outcome now records `restore=<status>`.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `src/agentic_rag_mcp/mcp_action/service.py` | modified | `_FOREGROUND_PROCESS_SCRIPT`: `return` (emit nothing) when window handle is NULL or PID 0; emit the executable leaf (`Split-Path -Leaf $process.Path`, fallback `"$($process.ProcessName).exe"`) instead of the extension-stripped `ProcessName`. New `_Foreground_REJECTS` frozenset (`idle`, `system`, `registry`, `services`, `dwm`, `logonui`, `sihost`, `svchost`). `_foreground_process`: strip + casefold-check against the reject set → `None`. `_restore_foreground`: one fresh probe at restore time when `previous` is `None` (locked screen at pre-probe, user usually back by restore). `_write_audit`: appends `:restore=<status>` to the audit outcome when present. |
| `tests/unit/test_mcp_action_tool.py` | added/updated tests | 2 new tests (sentinel skip; retry recovery) + fixture updates (`msedge` → `msedge.exe`) + `:restore=skipped` appended to the two strict outcome-equality asserts + audit-visibility assert on the health confirm + executed-row filter |

## Diff Highlights (optional)

Probe guards (PowerShell):

```powershell
if ($window -eq [IntPtr]::Zero -or $processId -eq 0) { return }
$name = if ($process.Path) { Split-Path -Leaf $process.Path }
        else { "$($process.ProcessName).exe" }
```

Service-side rejection + retry:

```python
if process.strip().casefold() in _Foreground_REJECTS:
    return None
...
if not previous:
    # One fresh probe at restore time: the pre-action probe may have
    # hit a locked screen while the user is usually back by now.
    previous = await self._foreground_process(conversation_id)
```

## Tests Added or Updated

- `test_word_confirm_rejects_idle_sentinel_and_skips_restore` — the exact production payload from the bug (`{"process":"Idle"}`, base64) is rejected; pre-probe + exactly one retry, no App call, restore `skipped`.
- `test_word_confirm_retry_probe_recovers_the_chat_window` — pre-probe "Idle" + retry "msedge.exe" → `App switch msedge.exe` exactly once, restore `switched`.
- `test_word_confirm_switches_the_preaction_foreground_back_to_front` / `test_word_confirm_restore_failure_is_honest_and_masks_nothing` — fixtures now use `msedge.exe` (the script's new emitted form).
- `test_audit_contains_stage_outcomes_and_timings_without_sensitive_values` / `test_partial_display_audit_records_display_time_and_capture_skip` — expected audit outcomes extended with `:restore=skipped`.
- `test_health_confirm_returns_summary_published_report_display_and_screenshot` — asserts every executed mcp-action audit row carries `:restore=skipped`.

## Local Verification

- Commands run: `.venv/bin/python -m pytest tests/unit/test_mcp_action_tool.py tests/unit/test_mcp_action_concurrency.py tests/unit/test_mcp_action_dsl.py -q` → **209 passed**
- Commands run: `.venv/bin/python -m pytest tests/unit tests/contract -q` → **1,576 passed** (previously 1,574 + 2 new)
- Commands run: `.venv/bin/python -m ruff check src/agentic_rag_mcp/mcp_action/ tests/unit/test_mcp_action_tool.py` → all checks passed
- Deploy: `.venv/bin/python -m agentic_rag_mcp.deploy redeploy` → image rebuilt, container recreated, `health-wait: ok`, 59 tools synced (DSL unchanged — no republish needed; the probe/restore are sidecar-only)
- graphify manual `--update` runbook pass: 13,024 nodes / 20,776 edges, 0 lost saved nodes, temps cleaned

## Deviations from Assessment

- **Remedy 4 (bound the doomed App switch with a shorter timeout) not implemented**: the WindowsMCP `App` tool's parameter surface is not visible from this repo (server source lives Windows-side), so passing an unknown timeout parameter would be a blind guess. With the sentinel rejection in place, the observed 24 s failure path cannot start; a mismatched-but-real process name would still cost the App tool's internal timeout, which the 240 s total budget absorbs (the 04:16 execution finished in 48.1 s with the wasted 24 s included).
- **The reject set is broader than "Idle" alone** (`dwm`, `logonui`, `sihost`, `system`, `registry`, `services`, `svchost`): the assessment listed this as an optional hardening; adopted since shell chrome can never be a meaningful switch target.
- **The open question on App name matching (`msedge` vs `msedge.exe`) is resolved by contract, not by live evidence**: the script now emits the `.exe` form per the only known-good usage (`WINWORD.EXE`) as the assessment preferred — the first owner-present confirm will confirm the match empirically.

## Follow-ups

- Re-run the owner's set-default-printer test from `a301-11120`; the chat window should now come back to front (or the answer should honestly say the window could not be identified). Watch `restore_s` in the tool timing — it should be seconds, not 24.
- If the first live confirm still reports `restore: failed` with a real browser process name, the App-tool name semantics differ from the `.exe` assumption — reassess with that one data point.
- Optional backlog: consider surfacing `restore.status` in the chat answer text (currently audit + tool-result only) if the user ever wants to see why a window did not return.

## Regression Addendum (2026-11-29T05:45Z — "no screen-capture, action did not open control panel")

The first deployed fix **broke every confirmed action**. Live audit evidence (05:11:40, 05:13:59): the new probe's PowerShell response came back as CLIXML stream noise and the whole mcp-action errored at ~1.9 s — before the mutation, so no printer change, no settings page, no screenshot.

Three stacked defects, all fixed in this second pass:

1. **`parse_marked_json` raises on a marker-less response** (`_ActionError("structured marker missing")`), and the new `_foreground_process` called it bare — the exception propagated through `__execute_locked` to the sanitized `error` path, killing the action at the probe stage. `_foreground_process` now wraps the decode in `try/except` → `None` (restore simply skips). The probe is best-effort and can never kill an action.
2. **The probe script used `Add-Type @"…C#…"@` (C# compilation)** — the remote host `a301-11120` cannot compile right now: `Add-Type : Compiler executable file C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe cannot be found` → `TypeNotFound: ForegroundProbe`. The script was rewritten to the **UIAutomationClient form** (`Add-Type -AssemblyName` — assembly load, no compiler; same window walk as `_FOREGROUND_RECT_SCRIPT`, which is proven working on that exact host), reading the focused element → window walk → `Current.ProcessId` → `Get-Process`. Live-verified on `a301-11120`: clean decode `{"process":"mstsc.exe"}`.
3. **A bare `return` in the script** (the PID-0 guard) poisons the tool session's serialized streams (the CLIXML leak). Replaced with nested `if` guards so the script always runs to completion; a `try/catch` also guards `$process.Path` (protected processes throw) so nothing leaks to the error stream.

New regression test: `test_word_confirm_survives_unparseable_probe_response` — a CLIXML/marker-less PowerShell response → probe `None`, **the action still executes** (mutation → display → screenshot), restore skips, and the script must never contain a bare `{ return }`.

Verification after the second fix: mcp-action suites 210 passed, full battery **1,577 passed**, ruff clean, sidecar redeployed (`a9eb16729e03`, 59 tools), live probe clean decode on `a301-11120`. The 04:15:55 first-run success of the compiling variant on the same host remains unexplained (host compiler state changed or first-use module prep raced the compile) — the compiler-free form removes the dependency entirely, so the question is moot for production.
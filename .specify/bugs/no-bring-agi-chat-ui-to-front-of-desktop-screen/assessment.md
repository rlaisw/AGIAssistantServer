# Bug Assessment: Chat UI not brought to front after "set default printer finished"

- **Slug**: no-bring-agi-chat-ui-to-front-of-desktop-screen
- **Created**: 2026-11-29T04:40:00Z
- **Source**: pasted text ("no bring AGI Chat UI to front of desktop screen")
- **Verdict**: valid
- **Severity**: medium

## Report (verbatim or summarized)

> "no bring AGI Chat UI to front of desktop screen"

The user ran the real set-default-printer test after the restore feature (pre-action foreground probe + `App switch`) was deployed; the confirmed action succeeded, but the AGI Chat UI window was never brought to the front of the desktop.

## Symptom

A confirmed `windows_default_printer` action on the remote client (`a301-11120`, spec-053 targeting) executed, verified, displayed, and captured normally, but the chat-UI window the user confirmed in stayed behind the automation windows — the new restore stage did not bring it back to front.

## Reproduction

1. From the remote client `a301-11120`, ask for default-printer help, confirm the automatic action (conversation `e1f5b2cb-…`, audit ts 2026-11-29T04:15:49Z).
2. The action runs on the remote machine via the client bridge; `restore_s: 24.1` appears in the tool result timing.
3. After "finished", the desktop foreground is unchanged — no window switch to the chat UI.

Reproduced once, live, from the append-only audit trail (below). The same failure mode is expected on every confirm where the probe cannot resolve a real foreground process.

## Evidence (audit trail, verbatim rows)

```jsonl
2026-11-29T04:15:55+00:00 windows-mcp-powershell | executed | Response: MCP_ACTION_JSON: eyJwcm9jZXNzIjoiSWRsZSJ9 | dur 5.7
  → decoded: {"process":"Idle"}            # the pre-action foreground probe
2026-11-29T04:16:13+00:00 windows-mcp-powershell | executed | Response: MCP_ACTION_JSON: eyJwcm9jZXNzOlswLDAsMTQ0MCw4NTJdfQ== | dur 0.8
  → decoded: {"region":[0,0,1440,852]}     # screenshot scope probe (post-display)
2026-11-29T04:16:37+00:00 windows-mcp-app | error | error:windows-mcp-tool-error — Error calling tool 'App': Application Idle not found. | dur 24.1
```

The mcp-action confirm row (`04:16:37`, target `a301-11120`): outcome `windows_default_printer:ok:verification=verified:display=displayed:screenshot=captured`, `timing.restore_s: 24.12`.

## Suspected Code Paths

- `src/agentic_rag_mcp/mcp_action/service.py` — `_FOREGROUND_PROCESS_SCRIPT`: `GetForegroundWindow()` → `GetWindowThreadProcessId` → `Get-Process -Id <pid>`. When the foreground window handle is NULL (locked screen, no focused window, secure desktop), `GetWindowThreadProcessId` leaves the pid at 0 and `Get-Process -Id 0` returns the pseudo-process **"Idle"** — a garbage value the script happily reports.
- `service.py::McpActionService._foreground_process` — accepts any non-empty string; "Idle" passes the `process.strip()` check, so restore proceeds with a bogus target.
- `service.py::McpActionService._restore_foreground` — passes the probed name straight into `call_tool("App", {"mode": "switch", "name": <garbage>})`; the WindowsMCP App tool then hunts for a nonexistent "Application Idle" for **24 seconds** before erroring. `restore.status = "failed"`, and the desktop is left exactly as the automation left it.
- `service.py::McpActionService._write_audit` — the audit `outcome` string records display/screenshot status but **not** `restore.status`, which is why the failure is only visible indirectly (via `restore_s` + the windows-mcp-app error row).

## Root Cause Hypothesis

The pre-action foreground probe returned the Windows pseudo-process name "Idle" (PID 0 — `GetForegroundWindow()` returned a NULL handle at probe time, meaning no foreground window existed on the target desktop then: locked screen, minimized-away browser, or a non-interactive moment), and the restore path passed that garbage unsanitized into `App switch`. WindowsMCP then spent its full internal timeout (24.1 s) looking for an application named "Idle", failed, and the restore stage reported `failed` — so no window was ever switched to front. The probe→switch design is right; the probe's sentinel handling and the switch's fail-fast behavior are wrong. Confidence: **high** on the causal chain (all three audit rows verbatim); **medium** on why the foreground was NULL at probe time (04:15:49–04:15:55 UTC = 12:15 PM local; the user was mid-chat, so the browser likely was not the active window at that exact moment — needs the user's recall).

## Proposed Remediation

**Preferred** — harden the probe and fail fast, all inside `mcp_action/service.py`:

1. **Reject sentinel names in `_foreground_process`**: treat PID 0 / "Idle" (and empty or whitespace names) as "no identifiable foreground" → return `None`. Optionally also reject known system-shell names (`dwm`, `LogonUI`, `sihost`, `explorer` is debatable) so restore never targets shell chrome.
2. **Prefer the executable name over ProcessName**: the App tool's one known-good usage is `"WINWORD.EXE"` (with `.exe`); `Get-Process.ProcessName` strips the extension. Emit `Split-Path -Leaf $process.Path` when `.Path` is readable, falling back to `"$($process.ProcessName).exe"` — so a healthy probe yields `msedge.exe` / `chrome.exe`, matching the tool's apparent expectations.
3. **Retry the probe after capture when the first probe failed**: `_restore_foreground` runs last anyway; if `previous` is `None`, one fresh probe at restore time (the user is usually back at the desktop by then, and the Settings window the automation opened is foreground — switching back to the pre-action browser would still be right, but at minimum a fresh probe beats skipping). Keep it to one retry.
4. **Bound the doomed switch**: pass a shorter App-tool timeout (if the tool accepts one) so a mismatched name fails in seconds, not 24; otherwise document the 24 s worst case inside the 240 s budget (it already fits, but silently eating half the budget is what made this failure painful).
5. **Add `restore=<status>` to the audit outcome string** in `_write_audit` so this failure mode is visible directly in the append-only trail next time.

**Alternatives**:
- Match on a browser allowlist instead of probing (always switch to `msedge.exe`/`chrome.exe` if running): rejected — assumes the chat UI is a local browser, breaks for kiosk/other browsers and for non-chat foregrounds; the probe is the honest source.
- Skip restore entirely when the probe fails (status quo minus the 24 s): the minimum viable fix, but it leaves the user's window hidden in the common locked-screen case, which the retry probe would likely recover.

**Files likely to change**:

- `src/agentic_rag_mcp/mcp_action/service.py` (probe script, `_foreground_process`, `_restore_foreground`, `_write_audit`)
- `tests/unit/test_mcp_action_tool.py` (probe/restore unit tests)

**Tests to add or update**:

- `_foreground_process` returns `None` for the decoded `{"process":"Idle"}` response (the exact production payload, base64 fixture).
- `_restore_foreground` with `previous=None` performs **no** App call (fail fast) — and, if the retry lands, performs exactly one fresh probe then behaves.
- Probe script emits the `.exe` executable name (script text assertion, mirroring the existing `_FOREGROUND_RECT_SCRIPT` contract tests).
- `_write_audit` outcome includes `restore=failed|switched|skipped`.

## Risks & Considerations

- The App tool's name-matching semantics are inferred from one known-good usage (`WINWORD.EXE`); WindowsMCP server source is not in this repo. If it turns out to match `ProcessName` (no `.exe`), remedy point 2 would be counterproductive — verify with one live App switch to the browser process name before/while fixing (owner-present).
- The 24 s App-tool internal timeout is a WindowsMCP behavior we do not control from the sidecar; the probe-side rejection is the reliable fix, the timeout only bounds the blast radius.
- Restore ordering vs the Word path: `_ensure_word_foreground` runs during `_evidence`, before restore — no conflict, but the Word action's own `App switch` (WINWORD.EXE) and the restore (back to the browser) would both run; that is correct (preview shown, then chat brought back), just worth a test on the Word lane.
- Audit grows one field per mcp-action row (`restore=…`) — additive, no schema break.
- Locked-screen captures: the screenshot stage captured a 1440x852 region while the foreground was NULL at probe time — evidence quality under a locked desktop is a separate, pre-existing question (spec 047 already treats display/screenshot as evidence, not proof).

## Open Questions

- [NEEDS CLARIFICATION: What was on the remote machine's screen at ~04:15:55 (12:15 PM local) — locked, browser minimized, or focus on a non-chat window? Determines whether the retry-after-capture (remedy 3) is worth keeping.]
- [NEEDS CLARIFICATION: Does the WindowsMCP `App switch` name match the bare ProcessName (`msedge`) or the executable name (`msedge.exe`)? One live switch against a running browser settles it.]
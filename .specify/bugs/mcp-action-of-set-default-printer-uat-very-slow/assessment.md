# Bug Assessment: set-default-printer mcp-action very slow (160s tool time)

- **Slug**: mcp-action-of-set-default-printer-uat-very-slow
- **Created**: 2026-11-30T01:40:00Z
- **Source**: pasted text (user benchmark: Word ~10s "FAST" vs set-default-printer 1m04s "very SLOW")
- **Verdict**: valid
- **Severity**: medium

## Report (verbatim or summarized)

> test (1): open Word, type something, it takes around 10 sec (FAST)
> test (2): ask for help to set default printer to "Microsoft print to PDF", it takes around 1 MINUTE 4 SECONDS (very SLOW!)
> Help to use benchmark time to trace what's happening and fix the bug

## Symptom

A confirmed `windows_default_printer` mcp-action on `a301-11120` took **160.2 seconds** end-to-end (audit: conversation `6f016c00-…`, ts 2026-11-30T01:22:25) — the answer does not begin streaming until the tool returns, so the user sits in silence for ~2.5 minutes. The Word comparison (test 1) uses the `doc_write_v2` remote fast path (audit dur **3.1 s**), which skips the whole evidence ceremony by design. Expected: same order of magnitude as the action's real work (set printer ~seconds + show settings + capture), i.e. tens of seconds, not minutes.

## Reproduction (from the append-only audit trail — every number below is a recorded stage timing)

1. Confirm the set-default-printer action from `a301-11120` with the chat window (Chrome) minimized.
2. The tool returns after 160.2 s; the agent only then begins composing the answer.

Stage trace of that exact run (tool-level audit rows):

| Clock | Stage | Duration | Evidence |
|---|---|---|---|
| 01:19:50 | foreground probe (UIA) | 6.1 s | decoded `{"process":"chrome.exe"}` — clean, the fix from the previous bug works |
| 01:19:53 | open `ms-settings:printers` | 0.7 s | |
| 01:20:33 | WaitFor `text_exists 'Printers & scanners'` | **40.5 s** | "satisfied after 40.48s and 1 attempt(s)" — Settings app render time on the RDP host (15.2 s in the 11-29 04:16 run; host-side variance) |
| 01:20:34 | screenshot scope probe | 1.2 s | |
| 01:20:35 | screenshot | 0.8 s | |
| 01:22:25 | **`App` switch restore** | **109.5 s** | "Restored Agi Chat — … Google Chrome **from minimized** and switched to it" |
| — | mutation + before/after read-backs | ~1–2 s | (remainder of `execution_s`) |
| | **total** | **160.2 s** | mcp-action row: `restore=switched` |

Budget math: 6.1 + 0.7 + 40.5 + 1.2 + 0.8 + ~2 + 109.5 ≈ 160. ✓

So the regression is the **restore stage**: the previous feature (bring the chat UI back to front, added 2026-11-29) works correctly (`restore=switched`, the window really came back) but the `App` switch took **109.5 s** on a minimized window — 68% of the whole action, and it blocks the answer the entire time. Before the restore feature, the same action measured 48.1 s (11-29 04:16) and 21.7 s (11-29 01:48, before display was included); the WaitFor is host-side variance (15 → 40 s), but the +109.5 s is squarely the new stage.

## Suspected Code Paths

- `src/agentic_rag_mcp/mcp_action/service.py::McpActionService._restore_foreground` — awaits `call_tool("App", {"mode": "switch", …})` synchronously, after the screenshot stage, inside `__execute_locked`; the 109.5 s is spent blocked on this await before the tool result (and therefore the answer) can exist.
- `src/agentic_rag_mcp/mcp_action/service.py::__execute_locked` — stage order probe → mutation → display → screenshot → restore is correct (restore must be last: switching earlier would break the foreground-window screenshot region); nothing to reorder, the cost is the wait itself.
- WindowsMCP `App` tool (out of repo, Windows side) — the 109.5 s is server-side tool time: restoring a minimized window + switching to it. Failure mode of the same tool (hunting a bad name) times out at ~24–25 s (11-29 04:16 and 06:10 rows), so the slow-success path is the tool's own activation/polling/consent behavior — not bridge or sidecar overhead (bridge rows around it were sub-second).
- `dify/AGIAssistant/AGI_Assistant.yml` agent nodes — the answer cannot stream until the tool returns; no per-stage user feedback exists mid-action (the wait notice promises 1–2 minutes; the action now takes ~2.5).

## Root Cause Hypothesis

The chat-UI restore stage added on 11-29 is synchronous and unbounded: it calls the WindowsMCP `App` switch and blocks the tool result until the switch completes server-side. On the user's run the chat window was minimized, and the App tool's restore-from-minimized path is extremely slow (~110 s) — so the answer waits on a cosmetic stage that is only there to raise a window. Combined with the host-side Settings render (WaitFor 40 s, itself variable), the action tripled versus its pre-restore 48 s baseline. The restore is also *worth waiting for only if it is fast*: its entire value is "the answer is visible immediately"; waiting 109 s for that defeats itself. Confidence: **high** on the causal chain (every number above is an audit row); **low** on *why* the App tool takes 109 s internally (out-of-repo WindowsMCP behavior — activation polling or a consent overlay wait; the failed-name runs timing out at ~24 s suggest a retry/timeout loop, not transport).

## Proposed Remediation

**Preferred — bound the restore wait and report honestly (repo-side only, no WindowsMCP change):**

1. In `_restore_foreground`, wrap the `App` switch in a **bounded wait** (`asyncio.wait_for(…, timeout≈15 s)` — above the common fast-switch time, below the 24 s failure timeout and far below the 109 s minimized path).
   - Completed in time → `restore: {status: "switched"}` as today.
   - Not completed in time → **cancel the wait, do not kill the switch**: re-issue is unnecessary; instead report `restore: {status: "switching", process, note: "the window switch is still running and will complete on its own"}` and let the sidecar finish the call in a fire-and-forget task (`asyncio.create_task` + exception-swallowing done-callback) so the answer streams immediately while the window still comes front minutes later. The tool's own audit row lands when the call completes.
2. Keep the desktop-wide lock semantics: the background task must not extend `__execute_locked`; add a done-callback that only swallows/logs. Note the residual race (a late switch landing during a *subsequent* action's capture) in the contract — acceptable for a terminal, focus-only stage, and the next action re-probes/re-displays anyway.
3. Add `restore=switching` to the audit outcome vocabulary alongside `switched/failed/skipped`.
4. Update the wait-notice wording if needed ("about 1–2 minutes" stays honest: bounded stages now ≈ 6 + 40 + 2 + 15 ≈ 63 s worst-case before the answer streams, i.e. the user's own "1 minute" perception).

**Alternatives:**

- **Hard-cancel on timeout (simplest)**: same bound, but cancel the App call outright and report `restore: failed (timeout)`. Trade-off: on minimized-window days the chat window *never* comes back front — re-introducing the bug the feature was built to fix, just honestly labeled.
- **Fix it WindowsMCP-side (out of repo)**: speed up the App tool's restore-from-minimized path or its retry cadence. Best real fix (109 s → ~1 s) but lives in the Windows-side MCP server, not this repository; propose it to that component's owner with the audit rows as evidence.
- **Skip restore when the pre-action window is minimized** (probe can read `WindowPattern.WindowVisualState` via UIA): trade-off — a minimized chat is exactly the case where bringing it back matters most; rejected.

**Files likely to change:**

- `src/agentic_rag_mcp/mcp_action/service.py` (`_restore_foreground` bounded wait + background completion; `_write_audit` outcome vocabulary)
- `tests/unit/test_mcp_action_tool.py` (timeout → `switching` path, background completion, audit vocabulary)

**Tests to add or update:**

- A pending `App` call that outlives the bound → result returns promptly with `restore: switching`, the answer is not blocked, the background call completes and audits.
- A fast `App` switch → unchanged `switched` path.
- Audit outcome carries `restore=switching`.

## Risks & Considerations

- The fire-and-forget completion runs outside the desktop lock: a late switch could focus the chat window while a *next* action is capturing its foreground screenshot (evidence contamination risk). Mitigate: the next action's probe/display re-runs first anyway; still, call it out in the contract.
- Cancelling vs abandoning an in-flight bridge MCP call: the SSE-bridge request semantics of an abandoned-but-running call (session cleanup, duplicate audit) need one manual verification on the host.
- The 40 s Settings WaitFor is host-side (Settings app render over RDP) — out of scope here, but it is the second-biggest chunk and worth a WindowsMCP-side look in the same conversation.
- The wait notice promises "1–2 minutes"; with the bound, worst-case answer latency ≈ 60–70 s — wording stays truthful without change, but re-check after the fix.
- `[NEEDS CLARIFICATION]` the user's stopwatch said 1 min 4 s while the audit says 160 s tool time (plus model time on top): likely measured send→first-answer-text vs tool duration; confirm what you timed so the post-fix comparison is apples-to-apples.

## Open Questions

- [NEEDS CLARIFICATION: what exactly the 1:04 stopwatch measured — send→answer-visible, or the settings window appearing? The audit run to cite for comparison is the 160.2 s one at 2026-11-30T01:22:25.]
- [NEEDS CLARIFICATION: was the Chrome window minimized during your test (the App row says "from minimized")? If yes, the 109.5 s is the minimized-restore path and the bound will fire almost every time — maybe prefer the WindowsMCP-side fix.]
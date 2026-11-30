# Bug Fix: set-default-printer mcp-action very slow (restore switch blocked the answer)

- **Slug**: mcp-action-of-set-default-printer-uat-very-slow
- **Fixed**: 2026-11-30T02:30:00Z
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

The chat-UI restore stage blocked the whole answer on a slow `App` switch (109.5 s restoring a minimized window on `a301-11120`). The switch is now bounded at ~15 s: past the bound the shielded switch keeps running in the background while the answer streams immediately with an honest `restore: switching` status.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `src/agentic_rag_mcp/mcp_action/service.py` | modified | New `_RESTORE_BOUND_S = 15.0`. New `_switch_window` helper (single App-switch attempt, all failures → `False`). `_restore_foreground` wraps the switch in `asyncio.wait_for(asyncio.shield(task), …)`: completed in time → `switched`/`failed` as before; timed out → **not cancelled** (shield), done-callback retrieves any late failure, result reports `{"status": "switching", "process", "note"}` and the answer streams; the background switch lands its own windows-mcp-app audit row on completion. Ruff UP041: `except TimeoutError`. |
| `tests/unit/test_mcp_action_tool.py` | added test | `test_word_confirm_slow_switch_streams_answer_and_finishes_in_background` — a switch outliving the patched bound: confirm returns *before* the switch finishes, `restore: switching` with the note, `restore_s` < switch time, and the shielded switch completes in the background (event-awaited, exact App call asserted). |
| `specs/047-mcp-action/contracts/mcp-action.md` | modified | Contract: the switch is cosmetic with a ~15-second bound; `restore.status` vocabulary gains `switching`; `restore_s` = time until the bound; the 109.5 s measurement and the background-completion semantics recorded. |
| `AGENTS.md` + `ai-chat-landing/AGENTS.md` | modified | Execution bullet: `restore.status` `switched`/`failed`/`skipped`/`switching` (past the bound), shielded background completion, answer streams immediately, late-switch race noted. |

## Diff Highlights (optional)

```python
task = asyncio.create_task(self._switch_window(previous, conversation_id))
try:
    ok = await asyncio.wait_for(asyncio.shield(task), timeout=_RESTORE_BOUND_S)
except TimeoutError:
    # Shield: the switch keeps running. Retrieve any late failure so
    # the loop never logs "Task exception was never retrieved"; the
    # windows-mcp-app audit row lands when the call completes.
    task.add_done_callback(lambda t: t.exception() if not t.cancelled() else None)
    return ({"status": "switching", "process": previous, "note": …},
            max(0.0, self._clock() - started))
return ({"status": "switched" if ok else "failed", "process": previous}, …)
```

## Tests Added or Updated

- `test_word_confirm_slow_switch_streams_answer_and_finishes_in_background` — pins the whole contract: the answer is not blocked by a slow switch, the switch is not cancelled, the exact App call runs in the background, `restore_s` reports the bounded wait.
- All 19 existing restore-related tests unchanged and green (fast `switched`, `failed`, `skipped`, sentinel rejection, retry recovery, CLIXML survival).

## Local Verification

- Commands run: `pytest tests/unit/test_mcp_action_tool.py tests/unit/test_mcp_action_concurrency.py tests/unit/test_mcp_action_dsl.py -q` → **211 passed**
- Commands run: `pytest tests/unit tests/contract -q` → **1,578 passed** (1,577 + 1 new)
- Commands run: `ruff check src/agentic_rag_mcp/mcp_action/ tests/unit/test_mcp_action_tool.py` → all checks passed (after `--fix` of the `asyncio.TimeoutError` alias)
- Deploy: `deploy redeploy` rebuilt + recreated the container (the shell call timed out at 15 min during its health-wait print, but the build/recreate completed); verified manually: `healthz: 200`, container carries `_RESTORE_BOUND_S = 15.0`, the shield/`switching` code, and the docstring. Tool surface unchanged (59 — service-internal behavior only), so no DSL republish needed.

## Deviations from Assessment

- None of substance. The assessment's preferred remedy (bounded wait → `switching` + fire-and-forget completion, done-callback swallow, audit vocabulary, docs) was implemented exactly; the alternative hard-cancel was rejected as predicted.

## Follow-ups

- Re-run the user's set-default-printer benchmark from `a301-11120` with the chat window minimized: expected total ≈ 50–60 s (probe 6 s + open 1 s + WaitFor 15–40 s + capture 2 s + bound 15 s worst-case) instead of 160 s; `restore` should read `switching` (or `switched` if the switch completes inside the bound).
- The 40 s Settings `WaitFor` render is host-side (RDP/Settings app); out of scope here — worth a WindowsMCP-side investigation alongside the App tool's own restore-from-minimized path (109 s → ~1 s would remove the background-switch race entirely).
- Watch for the residual race documented in the contract: a late background switch focusing the chat window during a *subsequent* action's capture — the next action re-probes and re-displays first, so it is cosmetic in practice.

## Follow-up Addendum (2026-11-30T02:45Z — bound 15 s → 5 s, post-benchmark)

The user's post-fix benchmark showed the fix working exactly as designed — total tool time **160.2 s → 49.8/51.1 s**, `restore: switching`, the answer streaming at the bound. But the full user-side picture was ~80 s, split across three layers: **~36 s** Dify agent-model turn (YES → tool call — invisible to tool timings), **51.1 s** tool execution, and answer streaming. Inside the tool: WaitFor 25.8 s (Settings render over RDP — biggest term), restore bound **15.0 s**, probe 6.0 s, rest ~4 s.

The 15 s bound was then proven **pure waste on this host**: both post-fix runs show the background App switch failing at ~35 s (`Failed to bring AGI Chat — …`, rows 02:21:12 and 02:28:19) — on `a301-11120` the switch never completes within any reasonable bound, so the answer waited 15 s for a switch that was going to fail anyway. Applied follow-up: **`_RESTORE_BOUND_S = 5.0`** — keeps the fast-success window, burns at most 5 s when the switch is slow. Contract + both AGENTS.md updated to "~5-second bound". Validation: mcp-action suites **211 passed**, full battery **1,578 passed**, ruff clean, sidecar redeployed (`0bbc59213cab`, 59 tools), deployed container verified carrying `bound: 5.0`. Expected next benchmark: tool time ≈ 39–41 s (saves ~10 s), `restore: switching` after 5 s.

New finding needing its own WindowsMCP-side bug: the App switch **failed both runs** (~35 s then `Failed to bring AGI Chat…`) — the chat window did not come back to front on either post-fix run. Evidence rows: 2026-11-30T02:21:12 (34.9 s) and 2026-11-30T02:28:19 (35.3 s), both `windows-mcp-app` / `error`, against the 2026-11-30T01:22:25 success (`Restored … from minimized and switched to it`, 109.5 s). The tool finds the window (title match) but cannot raise it.
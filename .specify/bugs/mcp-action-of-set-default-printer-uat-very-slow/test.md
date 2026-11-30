# Bug Verification: set-default-printer mcp-action very slow (restore switch blocked the answer)

- **Slug**: mcp-action-of-set-default-printer-uat-very-slow
- **Tested**: 2026-11-30T02:40:00Z
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: partial

## Summary

Every machine-checkable check passes: the new timeout test pins the exact contract (a slow App switch does not block the answer — the confirm returns before the switch finishes, the switch is shielded/uncancelled and completes in the background, `restore: switching` with `restore_s` reporting the bounded wait), the full battery is green (1,578), ruff is clean, and the running sidecar container verifiably ships the bounded restore (`_RESTORE_BOUND_S = 15.0`, shield + `switching` + done-callback present). **Partial** only because the literal reproduction — an owner-present confirmed default-printer action from `a301-11120` with the chat window minimized, measuring send→answer latency — was not exercised: it mutates the real default printer and needs the owner watching the remote desktop.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| New / updated tests | `pytest tests/unit/test_mcp_action_tool.py tests/unit/test_mcp_action_concurrency.py tests/unit/test_mcp_action_dsl.py -q` | pass | **211 passed** — includes `test_word_confirm_slow_switch_streams_answer_and_finishes_in_background`: a switch outliving the patched bound (0.05 s) → confirm returns *before* the switch finishes, `restore: switching` + note, `restore_s` < switch time, the shielded switch completes in the background (event awaited, exact `App` call asserted) |
| Regression suite | `pytest tests/unit tests/contract -q` | pass | **1,578 passed** — all mcp-action contracts, concurrency, DSL, screenshot/report routes intact |
| Lint | `ruff check src/agentic_rag_mcp/mcp_action/ tests/unit/test_mcp_action_tool.py` | pass | All checks passed |
| Deployment carries the fix | `docker exec agentic-rag python3 -c "…inspect…"` | pass | Running container: `_RESTORE_BOUND_S = 15.0`; `_restore_foreground` source contains `asyncio.shield`, `wait_for`, the `switching` status, and the `add_done_callback` swallow |
| Fast-switch path unchanged | covered by `test_word_confirm_switches_the_preaction_foreground_back_to_front` | pass | A switch inside the bound still reports `switched` (fixture `msedge.exe`) — no regression on the happy path |
| Reproduction (live) | owner-present confirmed default-printer action from `a301-11120`, chat window minimized, measure send→answer latency | skipped | Mutates the real default printer + needs the owner watching the remote desktop; gated by the repo's live-test rules (`MCP_ACTION_ALLOW_PRINTER_CHANGE=1`, owner-approved test printer) — not run without consent |

## Output Excerpts

```text
# targeted suites
211 passed in 6.21s

# full battery
1578 passed, 191 warnings in 393.97s

# running container
bound: 15.0
shield: True | wait_for: True
switching status: True
done-callback: True
```

Expected post-fix shape of the user's benchmark (from the audit-trace math in the assessment): total ≈ 50–60 s worst-case (probe ~6 s + open ~1 s + WaitFor 15–40 s host-side + capture ~2 s + bound 15 s worst-case) instead of 160.2 s; `restore` should read `switching` (or `switched` if the switch completes inside the bound — e.g. window not minimized), and the App tool's own audit row lands late, after the answer has streamed.

## Residual Risks

- The background completion runs outside the desktop lock: a late switch can focus the chat window during a *subsequent* action's capture (documented in the contract; cosmetic in practice since the next action re-probes and re-displays, but it is a real ordering change to the tool timeline).
- The 40 s Settings `WaitFor` render (host-side RDP/Settings variance, 15→40 s observed) remains untouched — it is now the dominant term; any further latency work lands WindowsMCP-side.
- The App tool's own 109 s restore-from-minimized path is unchanged (Windows-side); the bound hides it from the answer but the window still comes front minutes later on minimized-window days.
- Abandoned-but-running bridge MCP call semantics (session cleanup, duplicate audit) were reasoned about, not live-verified.

## Recommendation

Hold for one live confirmation, then close. Everything machine-verifiable passed, including the deployed container. Re-run your benchmark from `a301-11120` with the chat window minimized: expected ~50–60 s to the answer (down from 160 s / your 1:04 stopwatch), `restore: switching` in the tool result, and the window arriving late-but-by-itself. If the answer still takes minutes, capture the new audit rows (`windows-mcp-*` timings) and reopen via `/speckit.bug.assess` with them — the stage trace will again name the culprit.
# Bug Verification: Chat UI not brought to front after "set default printer finished"

- **Slug**: no-bring-agi-chat-ui-to-front-of-desktop-screen
- **Tested**: 2026-11-29T05:15:00Z
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: partial

## Summary

Every machine-checkable verification passes: the two new tests pin the exact production failure payload (`{"process":"Idle"}` → rejected, no doomed App call; retry probe → recovers and switches once), the full battery is green (1,576), ruff is clean, and the running sidecar container verifiably ships the fixed probe script (PID-0 guard, `.exe` leaf emission, sentinel rejects, restore retry). The result is **partial** only because the literal reproduction — an owner-present confirmed default-printer action from `a301-11120` with the chat window observed coming back to front — was not exercised.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| New / updated tests | `pytest tests/unit/test_mcp_action_tool.py tests/unit/test_mcp_action_concurrency.py tests/unit/test_mcp_action_dsl.py -q` | pass | **209 passed** — includes `test_word_confirm_rejects_idle_sentinel_and_skips_restore` (the exact base64 `{"process":"Idle"}` production payload → no App call, restore `skipped`) and `test_word_confirm_retry_probe_recovers_the_chat_window` (pre-probe "Idle" → retry "msedge.exe" → exactly one `App switch msedge.exe`) |
| Regression suite | `pytest tests/unit tests/contract -q` | pass | **1,576 passed** — whole unit+contract battery, incl. all mcp-action contracts (screenshot/report routes, MCP tool set) |
| Lint | `ruff check src/agentic_rag_mcp/mcp_action/ tests/unit/test_mcp_action_tool.py` | pass | All checks passed |
| Deployment carries the fix | `docker exec agentic-rag python3 -c "import …service"` | pass | Running container's `_FOREGROUND_PROCESS_SCRIPT` contains the `[IntPtr]::Zero`/PID-0 guard and `Split-Path -Leaf` emission; `_Foreground_REJECTS` (`idle`, `dwm`, …) present; `_restore_foreground` retry present |
| Audit visibility (`:restore=` suffix) | covered by unit tests | pass | `test_health_confirm_…` asserts every executed mcp-action audit row carries `:restore=skipped`; word audit equality asserts extended with the suffix |
| Reproduction (live) | owner-present confirmed default-printer action from `a301-11120` | skipped | Mutates the real default printer and needs the owner watching the remote desktop; gated by the repo's own live-test rules (`MCP_ACTION_ALLOW_PRINTER_CHANGE=1`, owner-approved test printer) — not run without consent |

## Output Excerpts

```text
# targeted suites
209 passed in 5.36s

# full battery
1576 passed, 191 warnings in 406.90s

# running container
DEPLOYED CODE OK: PID-0 guard + exe leaf + rejects + restore retry present in running container
```

## Residual Risks

- The App-tool name-matching assumption (`.exe` executable leaf, per the `WINWORD.EXE` precedent) is enforced by contract and unit tests but still awaits one live confirm — if the tool matches the bare `ProcessName` instead, the first live restore will report `failed` and the script needs a one-line flip.
- The locked-screen retry (remedy 3) can only be validated live — a unit test pins its no-App-call-on-failure behavior, but whether the retry probe actually finds the browser at restore time depends on the real desktop.
- The doomed-switch timeout bound (assessment remedy 4) remains unimplemented by recorded deviation — the sentinel rejection removes the observed 24 s path, but a mismatched-but-real process name would still cost the App tool's internal timeout inside the 240 s budget.

## Recommendation

Hold for one live confirmation, then close. Everything machine-verifiable passed, including the deployed container carrying the fix and the exact production payload pinned by test. Re-run your set-default-printer test from `a301-11120`: the chat window should now come back to front after "finished" (or the answer honestly reports `restore: skipped`). Watch `restore_s` in the tool timing — seconds, not 24. If the window still does not return and `restore.status` is `failed` with a real browser name, reopen via `/speckit.bug.assess` with that one data point (the App-tool name semantics would then differ from the `.exe` assumption).
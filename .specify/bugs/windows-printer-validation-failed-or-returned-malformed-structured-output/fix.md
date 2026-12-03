# Bug Fix: default-printer validation failure now names its cause (lane recovery hint, marker/malformed distinction)

- **Slug**: windows-printer-validation-failed-or-returned-malformed-structured-output
- **Fixed**: 2026-12-03
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

`validate_default_printer` and `validate_word_printer_duplex` now catch `_ActionError` ahead of the generic `except Exception` and append its sanitized detail to the base reason — the actionable WindowsMCP lane recovery hint (`schtasks /run /tn windows-mcp-server`) when the transport is down, else our own fixed class message (marker missing vs payload malformed vs transport failed) — mirroring the existing `execute_default_printer` pattern. No host text crosses the public boundary; the base string is unchanged, so substring assertions keep passing.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `src/agentic_rag_mcp/mcp_action/actions.py` | modified | new `_action_detail()` helper (reason-or-fixed-message, both sanitized by the `_ActionError` contract); `except _ActionError` added before the generic catch in both validation loops |
| `tests/unit/test_mcp_action_actions.py` | added tests | lane-hint relay (default-printer + duplex), marker-vs-malformed distinction, retries-exhausted honesty |

## Diff Highlights

```python
def _action_detail(action_exc: _ActionError) -> str:
    """The sanitized detail a validation failure may relay: the actionable
    hint when set (e.g. the WindowsMCP lane recovery), else our own fixed
    class message — never host text, per the _ActionError contract."""
    return action_exc.reason or str(action_exc)
```

```python
            except _ActionError as action_exc:
                result = _validation_failure(
                    "Windows printer validation failed or returned malformed structured output. "
                    + _action_detail(action_exc)
                )
            except Exception:  # noqa: BLE001 - public boundary returns sanitized outcomes
                result = _validation_failure(
                    "Windows printer validation failed or returned malformed structured output."
                )
```

(The duplex loop gets the identical pair with `_duplex_validation_failure` / the Word-duplex base text.)

## Tests Added or Updated

- `tests/unit/test_mcp_action_actions.py::test_validation_error_names_the_windows_mcp_lane_recovery_hint` — a lane-unavailable error envelope makes the draft-time validation reason carry `windows-mcp-lane-unavailable` + `schtasks /run /tn windows-mcp-server`, both retries spent (`host.call_count == 2`), honest `status: error`, sanitized.
- `tests/unit/test_mcp_action_actions.py::test_validation_error_distinguishes_missing_marker_from_malformed_payload` — ok-envelope without the marker → "structured marker missing"; marker with garbage base64/JSON → "structured payload malformed" (and not marker-missing).
- `tests/unit/test_mcp_action_actions.py::test_duplex_validation_error_names_the_windows_mcp_lane_recovery_hint` — the duplex twin relays the same sanitized hint.

## Local Verification

- Commands run: `.venv/bin/python -m pytest tests/unit/test_mcp_action_actions.py -q` → **134 passed** (was 131).
- Commands run: `.venv/bin/python -m pytest tests/unit tests/contract -q` → **1,646 passed** (was 1,643), 0 failures.
- Manual checks: reason-string sweep — only substring assertions exist on the validation reasons (`tests/integration/test_remote_callback_transport.py:144` pins `"validation failed"`, which the unchanged base text still satisfies); the schtasks phrase is the same one already pinned in `test_mcp_action_tool.py:848` and spec-040 contracts.

## Deviations from Assessment

None. The assessment's optional suggestion (distinct `parse_marked_json` classes in the reason) is covered by `_action_detail` relaying the fixed class messages — no extra machinery was needed. The alternative remediations (audit handle into `_invoke`, higher text_bound) were explicitly optional and skipped: the copy fix alone satisfies the contract.

## Follow-ups

- The three `[NEEDS CLARIFICATION]` items from the assessment (machine, service state, audit rows at incident time) remain open — they are hands-on-the-fleet evidence, not repo work.
- Deploy: the sidecar must be rebuilt (`python -m agentic_rag_mcp.deploy redeploy`) for the new reasons to reach chat; publish both "AGI Assistant" apps by explicit ID (194e1edf… Chat UI lane / 7863fbe2… problem-bug twin).
- If a live incident re-occurs after deploy, the draft answer now names its own cause — the pasted reason becomes the next assessment's evidence (same loop as `new-register-user-cannot-change-default-printer`).
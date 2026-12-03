# Bug Verification: default-printer validation failure names its cause (lane hint, marker/malformed distinction)

- **Slug**: windows-printer-validation-failed-or-returned-malformed-structured-output
- **Tested**: 2026-12-03
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: partial

## Summary

The fix holds at every deterministic layer: the symptom's code path (both validation loops) now relays the sanitized `_ActionError` detail — the three new tests simulate the incident's failure classes (lane-unavailable with the `schtasks` recovery hint, marker-missing, malformed payload) and pass; the regression battery, the spec-053 transport integration suite, ruff, and mypy are all clean. The full live reproduction (assessment steps 1–2: a real chat draft through the deployed sidecar against the incident machine) was **not** exercised — the sidecar is not yet redeployed and the incident's machine/service state remains unclarified — so the verdict is partial, not verified.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix, deterministic equivalent) | `pytest tests/unit/test_mcp_action_actions.py -q` — the 3 new tests drive `validate_default_printer` / `validate_word_printer_duplex` through the exact failing classes | pass | 134 passed; reason now carries `windows-mcp-lane-unavailable` + `schtasks /run /tn windows-mcp-server`, distinguishes marker-missing vs malformed, both retries spent honestly |
| Reproduction (live, assessment steps 1–2) | real chat draft → deployed sidecar → incident machine | not-run | requires `deploy redeploy` + publish by explicit ID (fix follow-up), the incident machine, and its WindowsMCP state — all three assessment clarification items still open |
| New / updated tests | `.venv/bin/python -m pytest tests/unit/test_mcp_action_actions.py tests/integration/test_remote_callback_transport.py -q` | pass | 138 passed (134 + the 4 spec-053 transport tests, which pin the `"validation failed"` substring at `test_remote_callback_transport.py:144` — unchanged base text satisfies it) |
| Regression suite | `.venv/bin/python -m pytest tests/unit tests/contract -q` (fix-time, identical tree) | pass | 1,646 passed (was 1,643; +3 new, 0 failures); no source changes since that run — the only post-battery writes were the bug reports themselves |
| Lint / type-check | `.venv/bin/python -m ruff check src/agentic_rag_mcp/mcp_action/actions.py tests/unit/test_mcp_action_actions.py`; `.venv/bin/python -m mypy src/agentic_rag_mcp/mcp_action/actions.py` | pass | "All checks passed!"; "Success: no issues found in 1 source file" |

## Output Excerpts

```
tests/unit/test_mcp_action_actions.py + tests/integration/test_remote_callback_transport.py
138 passed in 5.67s

ruff: All checks passed!
mypy: Success: no issues found in 1 source file
```

## Residual Risks

- The sidecar is **not redeployed**: live chat answers keep the old bare generic reason until `python -m agentic_rag_mcp.deploy redeploy` + publish of both "AGI Assistant" apps by explicit ID (`194e1edf-2eba-442c-b10b-231bebb79c37` Chat UI lane, `7863fbe2-47f8-48c9-b096-6fda8536b08` problem-bug twin) — the identical names make name-based `deploy all` publish to the wrong twin.
- The incident's actual trigger class is still unidentified (machine, service state, audit rows — all three clarification items open). The fix makes every class name itself, but no live self-diagnosing failure has been observed in a real chat yet.
- The generic `except Exception` path remains as defense-in-depth for non-`_ActionError` failures (now mostly unreachable — `call_tool`, `_invoke`, and the result parsers all raise `_ActionError`); it keeps the unchanged bare base string, by design.
- Remote (spec-053) sessions multiply transport classes; the new detail relay covers them, but the remote path was verified only via the respx-mocked integration suite, never against a real client bridge.

## Recommendation

Hold — the repo-side fix is verified end-to-end at every deterministic layer (unit, contract, integration, lint, types) and nothing regressed; what remains is deployment plus one live confirmation. Next: (1) `python -m agentic_rag_mcp.deploy redeploy`, publish both apps by explicit ID, run `deploy verify`; (2) paste the incident's audit.jsonl draft-failure rows (the open clarification items) so the actual trigger class is confirmed; (3) have the affected user retry the printer draft from their machine — the answer now names its own cause, and a passing draft (`pending-confirmation` with the offer) closes this bug as verified. If it instead fails with a new self-named reason, paste it — that becomes the next assessment's evidence.
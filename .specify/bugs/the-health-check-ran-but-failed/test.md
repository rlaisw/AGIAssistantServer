# Bug Verification: Remote system health check fails (spec-053 SC-007)

- **Slug**: the-health-check-ran-but-failed
- **Tested**: 2026-11-30
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: partial

## Summary

The original symptom cannot reproduce through the fixed path: a **full live end-to-end run of the exact production scripts against the real client `a301-11120`** (read-only wrapper → new bridge fetch → local byte validation) produced a genuine client health summary (`warn`, score 80) — on the pre-fix code this identical run died at the sidecar's local-mount read. All 225 fix tests and the 1,592-test regression battery pass, and the deployed container carries the fix. Downgraded from `verified` for one unexercised link only: the Dify **chat confirm** layer of the reproduction (proposal → plain "yes" from a chat session on the client) requires the owner at that machine — that final acceptance (SC-007 ×3) is pending by design.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (automated equivalent) | `pytest tests/unit/test_mcp_action_health.py tests/unit/test_mcp_action_actions.py tests/unit/test_windows_mcp_lane.py -q` | pass | 225 passed — remote-bridge fixture reproduces the exact failure context (wrapper on client, artifacts absent from local mount) and asserts the fetch path publishes; refusal paths never fall back to the host mount |
| Reproduction (live, fixed path) | Python probe: production `build_health_wrapper` → `build_health_fetch_script` → `decode_health_json`/`normalize_health_payload`/`validate_health_html`, all through the real client bridge `http://10.161.92.34:18800/sse` | pass | Wrapper marker `ok` (exit 0, json+html written on client); fetch returned both artifacts untruncated (json 13,876 B, html 17,175 B — over the old 4,000-char bound, proving `FETCH_TEXT_BOUND` was required); validation recomputed a real summary: `warn`, score 80, 14 pass / 4 warn / 0 fail / 4 info / 2 skip, confidence `reduced`; read-only, client artifacts cleaned by the production cleanup script (verified absent afterwards) |
| Reproduction (live, chat layer — SC-007) | proposal → confirm from a chat session on `a301-11120`, ×3 | skipped | Owner-gated: needs a human chat confirm from that machine; also the spec-053 SC-007 acceptance evidence (audit rows with `target`). Consent layer is unchanged by the fix and was never implicated (the 11-29/11-30 confirms did reach execution) |
| New / updated tests | (same as targeted run above) | pass | 15 new tests: remote happy path, missing/too-large/error fetch refusals, truncated-fetch refusal, malformed-remote-JSON, invalid-remote-HTML partial, fetch-script fixed/read-only/bounded/no-interpolation, byte validators, byte↔path reader parity, explicit `bound_text` bound, `current_bridge_url` context tracking |
| Regression suite | `.venv/bin/python -m pytest tests/unit tests/contract -q` | pass | 1,592 passed (fresh run, 6:30) — zero failures |
| Lint | `.venv/bin/ruff check <7 touched files>` | pass | All checks passed; the 209 repo-wide findings are pre-existing and untouched |
| Deployment | `curl localhost:28080/healthz` + `docker exec agentic-rag python -c …` | pass | `{"status":"ok"}`; container `1d0e…` imports the fix (`FETCH_TEXT_BOUND = 2800304` in-container matches source); deployed ~35 min before these checks |
| Client staging (assessment open question) | Read-only `Test-Path` + `Get-FileHash` probe via the client bridge | pass — already staged | `C:\ProgramData\agentic-rag\health\health-check.ps1` exists on the client with SHA-256 matching the pinned hash exactly |
| Bridge liveness | `probe_windows_mcp(url='http://10.161.92.34:18800/sse')` | pass | `{'status': 'ok', 'reachable': True}` |
| Post-fix audit trail | `grep system_health_check ~/.config/…/audit.jsonl` | n/a | No remote health attempts since the fix (expected — SC-007 reruns are owner-gated) |

## Output Excerpts

Live e2e on the real client (read-only probe, production code path):

```text
wrapper transport: ok truncated: False
wrapper marker: {'status': 'ok', 'json': True, 'html': True, 'userHtml': True, 'exitCode': 0}
fetch transport: ok truncated: False
fetch marker status: ok
validated: json 13876 bytes; html 17175 bytes; html valid: yes
health summary: {'status': 'warn', 'score': 80, 'counts': {'pass': 14, 'warn': 4, 'fail': 0, 'info': 4, 'skip': 2}, 'confidence': 'reduced'}
```

Suites:

```text
225 passed in 5.84s        (targeted, fresh)
1592 passed, 191 warnings in 390.27s (0:06:30)
All checks passed!         (ruff, touched files)
```

## Residual Risks

- **SC-007 ×3 acceptance is still pending** — the spec-053 T020 correction keeps it re-opened until 3 passing remote health audit rows (with `target=a301-11120`) exist from real chat sessions. This verification covers everything beneath the chat layer; it does not substitute for the acceptance record.
- **Root cause refined by live evidence**: the pinned script was already staged on the client (hash matches), so the 11-29/11-30 failures were assessment sub-mode **(b)** — the wrapper ran on the client (~31 s durations confirm it) and the sidecar's local-mount artifact read failed — not sub-mode (a) (absent script). The fix covers both modes; no code change needed.
- **Pre-existing quirk discovered during verification** (not introduced by this fix): `build_cleanup_script` emits `MCP_ACTION_CLEANUP:ok`, but `_cleanup_health_artifacts` (`actions.py`) parses the response with `parse_marked_json` (`MCP_ACTION_JSON:` marker) — so cleanup always *reports* `failed` even though the deletion itself executes (proven live: my run's artifacts were removed). Harmless to report validity (the contract sanitizes cleanup status), but the status is wrong, and **error-path runs return before cleanup, leaving artifacts behind**: 4 stale files (two pre-fix failed-run pairs from 11-29/11-30) remain in the client's reports dir. Local report dir is clean. Recommend a separate `/speckit.bug.assess` for the cleanup-status fix + stale-artifact sweep.
- Display/screenshot/capture stages on a remote run were not exercised (service layer unchanged by this fix; same code as local runs, which pass daily).
- Artifacts over `FETCH_TRANSPORT_CAP_BYTES` (1 MiB each) are honestly refused on remote runs (documented in the spec-048 contract amendment); real observed sizes are ~14–18 KB.
- Graph not re-synced for this report (docs-only change; no code modified after the last graph rebuild — picked up on the next update).

## Recommendation

Hold → close after acceptance. The fix is verified as far as any automated check can reach, and the previously-broken path is now proven live end-to-end on the real client machine, read-only and self-cleaning. The one remaining link — the Dify chat confirm from `a301-11120` — is exactly the pending SC-007 acceptance: have the owner run **3 remote health checks from that machine's chat** (script is already staged there, hash verified). If the 3 runs publish (`system_health_check:ok:...:report=published`, `target=a301-11120` in the audit), close this bug and the SC-007 record together. If a run fails, reopen with `/speckit.bug.assess` and the new audit row as evidence.
# Bug Fix: Remote system health check fails (spec-053 SC-007)

- **Slug**: the-health-check-ran-but-failed
- **Fixed**: 2026-11-30
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

Made the spec-048 health path remote-native (assessment **Option A**): a confirmed
`system_health_check` from a registered remote client now carries its run artifacts back
through that client's own Windows-MCP bridge (fixed read-only fetch script, one marked
JSON envelope, bounded) instead of reading this host's `/mnt/c` mount — which is empty for
client runs, the fatal bug. Local runs keep the mount read byte-for-byte. The pinned
script must also be staged on each registered client (new documented operator step,
DEPLOY.md); the run-time SHA-256 fail-closed check is unchanged and covers a wrong copy.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `src/agentic_rag_mcp/windows_mcp/client.py` | modified | `bound_text(text, bound=TEXT_BOUND)` optional bound; `call_tool(text_bound=...)` keyword plumbing (default unchanged for every chat-facing relay); new `current_bridge_url()` getter |
| `src/agentic_rag_mcp/windows_mcp/__init__.py` | modified | export `current_bridge_url` |
| `src/agentic_rag_mcp/mcp_action/health.py` | modified | `FETCH_TIMEOUT_S` / `FETCH_TRANSPORT_CAP_BYTES` (1 MiB) / `FETCH_TEXT_BOUND` constants; new fixed read-only `build_health_fetch_script()`; JSON/HTML validation refactored into byte-level `decode_health_json()` / `validate_health_html()`; new `read_health_json_bytes()` / `read_health_html_bytes()`; path readers delegate (same rules, same messages) |
| `src/agentic_rag_mcp/mcp_action/actions.py` | modified | new `_fetch_health_artifacts()` (bridge fetch → marked JSON → b64 → bytes; refusal on non-ok marker, truncation, or malformed transport); `execute_system_health_check()` splits remote fetch vs local-mount read via `current_bridge_url()` |
| `tests/unit/test_windows_mcp_lane.py` | added tests | explicit `bound_text` bound honored; `current_bridge_url` defaults to None and tracks `bridge_target`/`bridge_reset` |
| `tests/unit/test_mcp_action_health.py` | added tests | fetch script is fixed/read-only/bounded/no-interpolation/injection-refused; byte validators enforce the mount rules; byte↔path readers agree |
| `tests/unit/test_mcp_action_actions.py` | added tests | remote happy path (fetched artifacts published, client `report_file.path`, cleanup); missing / too-large / error fetch markers never fall back to the mount; truncated fetch refused; malformed remote JSON fails closed; invalid remote HTML keeps the summary (partial) |
| `specs/048-system-health-check/contracts/host-health-script.md` | modified | new **"Remote-client runs (spec 053)"** amendment section: client staging requirement, fetch transport + caps + raised internal text bound, unchanged validation/audit |
| `DEPLOY.md` | modified | client-registration step: stage `windows/health-check.ps1` at the client's `C:\ProgramData\agentic-rag\health\health-check.ps1` |
| `specs/053-remote-client-callback/tasks.md` | modified | T020 dated correction: the 2026-11-28 "SC-007 remote health ×3" claim is contradicted by the append-only audit; SC-007 re-opened, re-acceptance pending |
| `AGENTS.md` | modified | spec-048 health bullet gains the remote-fetch + client-staging sentence |

## Diff Highlights

Executor remote/local split (`actions.py`, marker-ok path):

```python
# spec 053: the wrapper runs on the session's target machine, so a
# remote client's artifacts never reach this host's /mnt/c mount —
# carry them back through that same client bridge, bounded. Local
# runs keep today's mount read byte-for-byte.
json_bytes = html_bytes = None
if current_bridge_url():
    fetched = await _fetch_health_artifacts(run_id)
    if fetched is None:
        return _health_error(
            "The remote system health report could not be fetched from the client; it was not retried."
        )
    json_bytes, html_bytes = fetched

try:
    if json_bytes is None:
        json_bytes = health.read_health_json_bytes(run_id)
    payload = health.decode_health_json(json_bytes)
    summary = health.normalize_health_payload(payload)
except Exception:
    return _health_error("The system health check returned malformed health data.")
```

Fetch call (one round-trip, bounded, never truncated-then-used):

```python
out = await call_tool(
    "PowerShell",
    {"command": health.build_health_fetch_script(run_id),
     "timeout": health.FETCH_TIMEOUT_S},
    "mcp-action-system-health-check",
    audit=None,
    consent_attempts=2,
    text_bound=health.FETCH_TEXT_BOUND,
)
if (not isinstance(out, dict) or out.get("status") != "ok"
        or out.get("truncated")):
    return None
```

The PowerShell fetch is `Test-Path` + `ReadAllBytes` only, each artifact capped at 1 MiB
before encoding, one `MCP_ACTION_JSON:<base64-json>` line back.

## Tests Added or Updated

- `test_system_health_remote_run_fetches_client_artifacts` — happy path: fetch call is
  the fixed script with `FETCH_TEXT_BOUND`/`FETCH_TIMEOUT_S`, host mount never touched,
  client path in `report_file`, cleanup `removed`.
- `test_system_health_remote_fetch_failure_never_falls_back_to_the_mount` — missing /
  too-large / error markers → sanitized error, zero mount reads (no silent host fallback).
- `test_system_health_remote_truncated_fetch_is_refused` — truncation never parsed.
- `test_system_health_remote_malformed_artifacts_fail_closed` — malformed/NUL remote JSON.
- `test_system_health_remote_invalid_html_keeps_the_summary` — partial mirrors local.
- `test_fetch_script_is_fixed_read_only_and_bounded` — read-only regex set, no
  interpolation, run-id-only delta, injection rejected.
- `test_byte_validators_enforce_the_same_rules_as_the_mount_read`,
  `test_byte_readers_and_path_readers_agree`, `test_fetch_text_bound_covers_both_artifacts_base64`.
- `test_explicit_bound_only_the_internal_fetch_raises_it`,
  `test_current_bridge_url_defaults_to_local_and_tracks_the_context`.

## Local Verification

- Commands run:
  - `.venv/bin/python -m pytest tests/unit/test_mcp_action_health.py tests/unit/test_mcp_action_actions.py tests/unit/test_windows_mcp_lane.py -q` → **225 passed**
  - `.venv/bin/python -m pytest tests/unit tests/contract -q` → **1592 passed** (15 new; zero failures)
  - `.venv/bin/ruff check <the 7 touched files>` → **All checks passed** (repo-wide 209 pre-existing findings untouched)
  - `.venv/bin/python -m agentic_rag_mcp.deploy redeploy` → **ok: 6 steps** (host-assets re-staged, container `1d0e0cbe33bb`, health-wait ok, tools 59→59 unchanged — no DSL/tool-schema change, so no Dify twin publish needed)
  - `curl localhost:28080/healthz` → `{"status":"ok"}`
- Manual checks: `deploy verify` full battery stalled > 20 min (live USER_CONTROL probes
  hang while the desktop owner is active — known behavior, not rerun); behavior is
  covered by the unit battery, and the next live remote run will carry audit evidence.

## Deviations from Assessment

1. **Staging is a documented manual operator step (DEPLOY.md), not a programmatic
   `deploy/host_assets.py` extension** as the assessment sketched. Rationale: deploy
   cannot write the client's `C:\` except through the bridge (a new mutation surface
   through deploy tooling); the client bridge script itself is staged exactly this way
   (manual copy + schtasks), and the run-time SHA fail-closed check makes a wrong/missing
   copy an honest error, never a wrong run. `host_assets.py` untouched.
2. **Single-shot fetch with a raised internal text bound, not chunked reads.** Discovered
   during implementation: every successful tool text result is truncated by the house
   relay rule (`bound_text`, `TEXT_BOUND = 4000`, `client.py`) — a marked JSON carrying
   the real artifacts (~50 KB b64 typical) would always be cut. Fix: `call_tool(text_bound=...)`
   (default unchanged) + `FETCH_TEXT_BOUND` (covers both artifacts b64). The 4,000-char
   chat-relay rule is untouched; the raised bound is internal, never chat-relayed, and
   truncation is a refusal. This transport nuance was outside the assessment's model.
3. **Transport cap set to 1 MiB/artifact** (assessment said "explicit size caps" without a
   number). PS-side enforced pre-encoding; Python revalidates with the same 5 MiB/NUL/BOM
   rules as mount reads. Oversized-but-legit (>1 MiB) client reports are an honest remote
   refusal — documented in the contract amendment.
4. No `spec-053 spec.md`/`test-plan.md` edits: FR-001/SC-007 already *require* this
   behavior — the code was wrong, not the spec. Only the T020 acceptance record was
   corrected (dated correction appended, history not rewritten).

## Follow-ups

- **SC-007 re-acceptance (owner-present, pending)**: stage the pinned script on
  `a301-11120` (DEPLOY.md new step), then run **3 remote health checks** from that
  machine's chat sessions — acceptance = 3 `system_health_check:ok:...:report=published`
  audit rows with `target=a301-11120`. Then `/speckit.bug.test slug=the-health-check-ran-but-failed`.
- Re-run `.venv/bin/python -m agentic_rag_mcp.deploy verify` when the desktop is idle.
- Commit + push not requested — working tree left dirty for review.
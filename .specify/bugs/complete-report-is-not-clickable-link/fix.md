# Bug Fix: "Complete report file" link not clickable in the Chat UI

- **Slug**: complete-report-is-not-clickable-link
- **Fixed**: 2026-11-30
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

The finalizer's `file:///` href (shipped ~05:30Z today per the owner request) was blanked by react-markdown v10's default `urlTransform` (`safeProtocol = /^(https?|ircs?|mailto|xmpp)$/i` — no override in `markdown.tsx`) and would have been blocked by browsers from http(s) pages regardless. The finalizer now linkifies the "Complete report file" line against the sidecar's published 15-minute `/mcp-action/reports/{43}` URL — a family the Chat UI already rewrites same-origin (`lib/mcp-action-url.ts`) and proxies (`app/mcp-action/[[...path]]/route.ts`), so the link is clickable from any browser on any machine with zero UI changes.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `dify/AGIAssistant/AGI_Assistant.yml` | modified | finalizer `healthFileLink`: href is now `healthReportUrl` (was `file:///`); plain-text fallback when no report was published; ordered single-pass joins (plain path → link, `[Open the system health report](url)` → link); bare-URL join dropped (prompt forbids bare URLs; the honesty gate covers mismatched routes). Injected-route/honesty-gate interplay: the injected route equals `healthReportRouteValue` so the gate validates |
| `src/agentic_rag_mcp/mcp_action/service.py` | modified | `report.usage` guidance: linkified-path form, `file://` wording removed |
| `specs/048-system-health-check/contracts/system-health-check.md` | modified | `usage` contract string: same |
| `AGENTS.md` | modified | spec-048 health bullet: clickable-link sentence + the react-markdown/browser mechanism + bug reference |
| `tests/unit/test_mcp_action_dsl.py` | modified | `HEALTH_PATH`/`HEALTH_LINK` constants; fixture reuses `HEALTH_PATH`; guard test pins `"file://" not in code`; 6 existing health offline tests re-pinned to the new link form; forged-URL test pins the honest-message link; 3 new tests (below) |

## Diff Highlights

Finalizer link construction + ordered joins (`AGI_Assistant.yml`):

```js
if (healthReportHostPath) { var healthFileLink = healthReportUrl
  ? '[Complete report file: ' + healthReportHostPath + '](' + healthReportUrl + ')'
  : 'Complete report file: ' + healthReportHostPath; }
if (healthReportHostPath && healthReportUrl) {
  var healthLink = '[Open the system health report](' + healthReportUrl + ')';
  var healthPathPlain = 'Complete report file: ' + healthReportHostPath;
  answer = String(answer).split(healthPathPlain).join(healthFileLink);
  answer = String(answer).split(healthLink).join(healthFileLink);
  visible = String(answer);
}
```

(The prompt-driven real case — the model writes `Complete report file: <path>` as plain text — is linkified by the first join; join order matters: the plain-path join runs before any injected link exists, so no nested-split corruption. The bare-URL join was dropped deliberately: it would split inside injected links.)

## Tests Added or Updated

- `test_offline_honesty_linkifies_the_prompted_report_file_path` — **the 06:28 scenario**: model writes the prompted plain path → finalizer emits exactly one `HEALTH_LINK`, no `file:` scheme, honesty gate not tripped.
- `test_offline_honesty_report_file_path_without_publication_stays_plain` — failed publication → path stays honest plain text, no `](http`, no `file://`.
- `test_offline_honesty_rewrites_open_link_to_complete_file_link` — fallback `[Open the system health report](url)` → one `HEALTH_LINK`, never two references.
- `test_health_honesty_guard_tracks_real_health_evidence` — now pins `"file://" not in code` (the scheme can never come back).
- Updated: 5 suffix-injection tests now assert `guarded.count(HEALTH_LINK) == 1` (was `HEALTH_URL not in guarded` — the URL is now *in* the answer, as the link href); forged-URL and failed-publication tests keep `HEALTH_URL not in guarded` (their honest messages carry no URL… forged carries `HEALTH_LINK`, failed carries none — both pinned exactly).

## Local Verification

- Commands run:
  - `.venv/bin/python -m pytest tests/unit/test_mcp_action_dsl.py -q` → **130 passed** (127 + 3 new)
  - `.venv/bin/python -m pytest tests/unit tests/contract -q` → **1595 passed** (1592 + 3), zero failures
  - `.venv/bin/ruff check src/agentic_rag_mcp/mcp_action/service.py tests/unit/test_mcp_action_dsl.py` → **All checks passed**
  - `.venv/bin/python /tmp/kilo/publish_twins.py` → **both twins published by explicit ID** (`194e1edf…` chat lane, `7863fbe2…` problem-bug) — never name-based
- Manual checks: rendered-route reasoning pinned by tests — react-markdown allows `http(s)`, `mcpActionHref` rewrites the 43-token route same-origin, proxy route serves it (all pre-existing, live-proven by the screenshot fix).

## Deviations from Assessment

1. **Bare-URL join dropped** (assessment's remediation implied keeping the URL rewrite set). Discovered during implementation: `healthFileLink` *contains* `healthReportUrl` (as its href), so a bare-URL join after any link injection would split inside injected links and corrupt them; before injection it would mangle `[Open …](url)` occurrences. The prompt contract already forbids bare URLs in answers (pinned by `test_health_check_prompt_requires_real_report_link_evidence`), and the honesty gate blocks *mismatched* routes. Net: fewer joins, same guarantees, no corruption path.
2. **`service.py` usage text + contract + AGENTS.md** were updated *again* (they were written 50 min earlier in the day for the `file://` change) — not a deviation, just the same three sites re-worded to the URL-href design.

## Follow-ups

- Next real health-check run from the Chat UI will show the clickable link (15-minute URL); an owner-present glance is the live UAT — no code path remains untested.
- The link expires with the temp report (15 min); the label keeps the permanent host path and the full report is appended verbatim above — accepted spec-048 behavior (documented in the contract).
- `channel_ok.txt`/`direct_channel.txt` (repo-root debug probes from 2026-11-29) and the 3 stopped anonymous containers (~6.8 G) still await the owner's delete-or-keep call — unrelated to this bug.
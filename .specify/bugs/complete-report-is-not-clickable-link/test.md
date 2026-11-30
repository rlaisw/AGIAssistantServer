# Bug Verification: "Complete report file" link not clickable in the Chat UI

- **Slug**: complete-report-is-not-clickable-link
- **Tested**: 2026-11-30
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: partial

## Summary

The original symptom is reproduced and gone at every layer this phase could reach: with the project's actual renderer (react-markdown v10 + the app's remark plugins), the old `file:` emission renders as `<a href="">` (the dead link — bug reproduced) while the new emission renders a full working href; the fix's DSL tests pass (130), the full battery passes (1,595), the frontend suite passes (342), and both **live Dify drafts** carry the fix (no `file://`, `healthFileLink` present). One **deployment gap was found and closed by this phase**: the sidecar image was stale (still carrying the old `file:// link` usage string — the fix turn published the Dify twins but never re-staged the sidecar after the `service.py` edit); redeployed and re-probe clean. Downgraded from `verified` for one unexercised link only: a live browser click-through on a fresh chat answer (owner-gated UAT).

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (mechanism, real renderer) | `node /tmp/kilo/link_repro.mjs` — renders both finalizer emissions with the project's installed `react-markdown@10` + `remark-gfm` + `remark-breaks`, plus `defaultUrlTransform` direct | pass | Old `file:` href → `defaultUrlTransform` → `""` → markup `<a href="">` (the original symptom: dead link — **bug reproduced**). New http href → survives verbatim → `<a href="http://localhost:28080/mcp-action/reports/<43×H>">Complete report file: …</a>` (**fix works in the real renderer**) |
| Reproduction (automated, finalizer emission) | `pytest tests/unit/test_mcp_action_dsl.py -q` | pass | 130 passed — the real finalizer code from the repo DSL runs under node: `linkifies_the_prompted_report_file_path` (the 06:28 scenario), `path_without_publication_stays_plain`, `rewrites_open_link`, `file://` pinned absent from the code |
| Regression suite | `.venv/bin/python -m pytest tests/unit tests/contract -q` | pass | 1,595 passed (fresh run, 7:18), zero failures |
| Lint (Python, touched files) | `.venv/bin/ruff check src/agentic_rag_mcp/mcp_action/service.py tests/unit/test_mcp_action_dsl.py` | pass | All checks passed (run in the fix phase; no source changed since) |
| Frontend suite (cross-impact) | `pnpm test` in `ai-chat-landing/` | pass | 342 passed / 61 files; `tsc --noEmit` clean; `pnpm lint` = 1 pre-existing warning (`scripts/stop-button-check.mjs`), 0 errors — frontend files untouched by this fix |
| Sidecar deployment state | `docker exec agentic-rag python …` probe of `service.py` usage string | **gap found → closed** | Container carried the OLD usage text (`file:// link` present) — the fix's `service.py` edit was never re-staged (fix republished the Dify twins only). Redeployed: `ok: 6 steps`, container `01102b036b68`, tools 59→59, healthz `{"status":"ok"}`; re-probe: `old: False new: True` |
| Live Dify drafts (both twins) | `console.export_app(<id>)` for `194e1edf…` and `7863fbe2…` | pass | Both live drafts: `file://` **absent**, `healthFileLink` **present** — the deployed chatflow is the fixed one |
| Reproduction (live chat + browser click) | fresh health-check answer in the Chat UI, click the line | skipped | Owner-gated UAT (a confirmed mutating action from a real chat session); every underlying layer is verified as above |

## Output Excerpts

Real-renderer reproduction (installed packages, no mocks):

```text
defaultUrlTransform(old file: href) -> ""
defaultUrlTransform(new http href) -> "http://localhost:28080/mcp-action/reports/HHH…(43)"
OLD form markup: <p><a href="">Complete report file: C:\Users\RLWC145\…\selfcheck.html</a></p>
NEW form markup: <p><a href="http://localhost:28080/mcp-action/reports/HHH…">Complete report file: …</a></p>
REPRO OK: old form is href-less (bug reproduced), new form carries the href
```

Suites and deployment:

```text
130 passed in 4.48s                        (DSL contract suite)
1595 passed, 191 warnings in 438.54s       (tests/unit tests/contract)
Test Files  61 passed (61) · Tests  342 passed (342)   (frontend vitest)
194e1edf … file:// present: False | healthFileLink present: True
7863fbe2 … file:// present: False | healthFileLink present: True
old: False new: True                       (container re-probe after redeploy)
```

## Residual Risks

- **Live click-through not exercised** (the downgrade reason): the end-to-end chat→browser round trip needs a real confirmed health-check from a chat session — owner-present UAT. All its layers are individually verified (finalizer, renderer, drafts, proxy).
- The href is the **15-minute** temp report URL: a click after expiry shows the route's gone response. The label keeps the permanent host path and the full report is appended verbatim above — accepted spec-048 behavior.
- In the real UI the link href is rewritten same-origin by `mcpActionHref` and served through `app/mcp-action/[[...path]]` — that reports-family proxy path was contract-tested and the same-origin/proxy pattern was live-proven earlier today (screenshot fix), but this phase did not issue a live GET of a reports URL from a browser.
- The `service.py` usage string is advisory guidance for the agent model (the finalizer enforces presentation) — the stale container would not have broken the fix, but deployed-vs-repo drift is now closed.

## Recommendation

Hold → close on the next real run. Everything this phase could exercise passed, including both deployment surfaces (sidecar redeployed and probe-clean; both live Dify drafts carry the fix), and the original symptom is reproduced and eliminated with the project's own renderer packages. Ask the owner to run one real system health check from the Chat UI (any machine's session) and click the "Complete report file" line — if it opens the report, close the bug as verified end-to-end; if it does not, reopen with `/speckit.bug.assess` and the new audit row as evidence. Also worth folding into the next fix cycle: the fix command's definition of done should include the sidecar redeploy whenever `src/` changes (this is the second time this session a Dify-only publish left the sidecar behind the repo).
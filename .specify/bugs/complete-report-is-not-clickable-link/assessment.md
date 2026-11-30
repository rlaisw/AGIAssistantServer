# Bug Assessment: "Complete report file" link is not clickable in the Chat UI

- **Slug**: complete-report-is-not-clickable-link
- **Created**: 2026-11-30
- **Source**: pasted text
- **Verdict**: valid
- **Severity**: medium

## Report (verbatim or summarized)

> "Complete report file: C:\Users\RLWC145\AppData\Local\Temp\selfcheck.html is not a clickable link"

Owner-reported ~40 minutes after the 2026-11-30 owner request ("change the Complete report
file text message to a clickable link") was shipped (finalizer `healthFileLink`,
DSL twins republished 05:46Z).

Audit evidence for the observed run (`~/.config/agentic-rag-mcp/hermes-mcp/audit.jsonl`):

- `2026-11-30T06:28:42Z` — `decision: executed`, `target: a301-11120`,
  `system_health_check:ok:verification=reported:display=displayed:screenshot=captured:
  restore=switching:health=warn:score=80:report=published`, 65.7 s — i.e. the run carried
  the new finalizer (post-publish), `RLWC145` is the user on client `a301-11120`, and a
  report URL was published (so the answer's final line was the new
  `[Complete report file: C:\Users\RLWC145\…\selfcheck.html](file:///C:/Users/RLWC145/…/selfcheck.html)`).

## Symptom

After a confirmed `system_health_check`, the answer's "Complete report file: <path>" line
is rendered by the Chat UI as plain text — not clickable — even though the finalizer
emits it as a markdown link. Expected (owner request, 2026-11-30): the line is a
clickable link that opens the report.

## Reproduction

1. Request the system health check from a chat session (observed: session on remote
   client `a301-11120`, 2026-11-30T06:28:42Z, `report=published`).
2. Confirm the draft at N+1; the action executes and the answer streams back.
3. The answer's final reference line renders as plain text: hovering shows no href,
   clicking does nothing.
4. Root mode confirmed from the renderer source (below): the emitted markdown is
   `[Complete report file: C:\Users\RLWC145\AppData\Local\Temp\selfcheck.html](file:///C:/Users/RLWC145/AppData/Local/Temp/selfcheck.html)`.

## Suspected Code Paths

- `dify/AGIAssistant/AGI_Assistant.yml` — finalizer code node, `healthFileLink`
  construction (shipped 2026-11-30 ~05:30Z): `[Complete report file: <host_path>](file:///<forward-slash path>)`.
  The href scheme is the bug.
- `ai-chat-landing/components/markdown.tsx:34-35` — `<ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} …>`
  passes **no `urlTransform` override**, so react-markdown v10's default sanitizer applies.
- `ai-chat-landing/node_modules/react-markdown/lib/index.js:124,421,438` — `const safeProtocol =
  /^(https?|ircs?|mailto|xmpp)$/i` inside `defaultUrlTransform`: any URL whose scheme is not
  http/https/irc/ircs/mailto/xmpp (and not relative) is blanked to `''` → the anchor renders
  **without href** → plain text. `file:` is blanked. This is the immediate mechanism.
- Second, independent blocker: Chromium-family browsers refuse `file://` navigation from
  `http(s)` pages (the Chat UI is served over http(s)) — even a whitelisted `file:` href
  would not open. Both layers must be avoided, not appeased.
- The working alternative is already plumbed end-to-end:
  `ai-chat-landing/lib/mcp-action-url.ts:7` (`MCP_ACTION_PATH` includes **reports**,
  `mcpActionHref` rebuilds `http://localhost:28080/mcp-action/reports/<43>` same-origin) and
  `ai-chat-landing/app/mcp-action/[[...path]]/route.ts:10` (`PATH_RE = /^(?:screenshots|reports)\/[A-Za-z0-9_-]{43}$/`
  proxies the reports family to `127.0.0.1:28080`). The finalizer's `healthReportUrl` is
  exactly that URL.

## Root Cause Hypothesis

Confidence: high.

The 2026-11-30 "clickable link" fix chose `file:///` as the href. react-markdown v10's
default `urlTransform` (no override in `markdown.tsx`) blanks non-whitelisted schemes
(`safeProtocol = /^(https?|ircs?|mailto|xmpp)$/i`), so the emitted markdown link renders as
an href-less `<a>` — plain text; and independently, browsers block `file://` links from
http(s) pages, so the scheme could never work in this UI regardless. The correct href was
available in the same tool result: the sidecar's published 15-minute temp copy at
`/mcp-action/reports/{43-char token}`, which the Chat UI already rewrites same-origin
(`mcpActionHref`) and proxies (`app/mcp-action/[[...path]]`), opening the report in a new
tab from any browser on any machine (including remote-client runs — the sidecar fetches
and publishes the client's HTML itself).

## Proposed Remediation

**Preferred**: keep the owner-visible label as the real host path, but make the href the
published report URL instead of a `file:///` path.

In the finalizer (`AGI_Assistant.yml`):

- `healthFileLink = '[Complete report file: ' + healthReportHostPath + '](' + healthReportUrl + ')'`
  (instead of the `file:///` form) — used in the same 4 presentation sites (the
  `[Open the system health report](url)` join, the bare-URL join, the appended suffix line,
  and both honesty-check messages).
- Fallback: when a host path exists but no report was published (rare partial), append the
  plain text `Complete report file: <path>` (no link) — never a `file:` link.
- Honesty-check interplay is already designed for this: the injected URL equals
  `healthReportRouteValue`, so `emittedHealthReportRoutes(visible)` finds it and
  `healthReportValid = healthReportPublished && route === healthReportRouteValue` passes.
  The DSL test must pin this so the injection can never trip the honesty check.

**Alternatives** (rejected):

- Custom `urlTransform` in `markdown.tsx` whitelisting `file:` — dead end: browsers block
  `file://` navigation from http(s) origins anyway; also widens the UI's URL attack surface.
- Chat UI "copy path" affordance for the path text — extra UI surface, and still not a
  clickable link that opens the report.
- Non-expiring report URL — changes the spec-048 capability-URL contract (15-min TTL,
  no-store) for no real benefit; the label keeps the permanent path.

**Files likely to change**:

- `dify/AGIAssistant/AGI_Assistant.yml` — finalizer `healthFileLink` href + plain-text fallback
- `src/agentic_rag_mcp/mcp_action/service.py` — `report.usage` guidance text (says "a file:// link", ~line 1036)
- `specs/048-system-health-check/contracts/system-health-check.md` — `usage` string (same wording)
- `AGENTS.md` — spec-048 health bullet ("clickable file link — `[Complete report file: <path>](file:///…)`")
- `tests/unit/test_mcp_action_dsl.py` — pin the new link form + fallback + honesty-check interplay

**Tests to add or update**:

- DSL contract test: with `host_path_status: written` and `status: published`, the final
  answer contains `[Complete report file: <host_path>](<report_url>)` and contains **no
  `file:` URL**; the emitted `/mcp-action/reports/<43>` route matches the published one
  (honesty-check interplay).
- DSL contract test: published without host path → `[Open the system health report](<url>)`
  unchanged (pre-existing behavior).
- DSL contract test: host path written without a published URL → plain-text
  `Complete report file: <path>` (no link).
- Re-publish both Dify twins by explicit ID (`194e1edf…`, `7863fbe2…` — never name-based)
  and re-run the mcp-action battery.

## Risks & Considerations

- The report-URL link targets the sidecar's **15-minute** temp copy: a click after expiry
  shows the route's expired/gone response. The visible label keeps the permanent host path,
  and the full report is appended verbatim to the answer anyway — accepted (spec-048
  contract unchanged).
- The fix is DSL-side only; the Chat UI needs **no change** (the reports-family rewrite +
  proxy already exist and are live). No new attack surface: `mcpActionHref` only rewrites
  the already-valid 43-token route family.
- The `emittedHealthReportRoutes` honesty check now sees a route in every host-path answer —
  a regression there would block legitimate health answers; the DSL test must cover it.
- Remote-client runs publish the temp copy from the sidecar-fetched client HTML — already
  proven (bug `the-health-check-ran-but-failed` e2e) — so the link works from any machine's
  browser, not just the wrapper machine.
- Twin publish discipline: both "AGI Assistant" apps must be published by explicit ID.

## Open Questions

- [NEEDS CLARIFICATION: none blocking — the mechanism is confirmed from the installed
  renderer source and the 06:28:42Z audit row. Optional owner input: whether a 15-minute
  link expiry is acceptable for the label's href (the permanent path stays visible as
  the link text).]
# Bug Assessment: Verification screenshot does not display in chat (default-printer action works)

- **Slug**: verification-screenshot-does-not-display
- **Created**: 2026-11-29
- **Source**: pasted text
- **Verdict**: valid
- **Severity**: medium

## Report (verbatim or summarized)

> "i just tested to set default printer, although it works, but 'Verification screenshot' does not display"

No URL was supplied; no fetch was performed.

## Symptom

A confirmed `windows_default_printer` action executes and verifies correctly (the default printer really changes on the target machine), but the "Verification screenshot" image the answer is supposed to inline does not render in the Chat UI — the browser shows a broken/no image. Expected: `![Verification screenshot](…)` renders the captured evidence in the chat bubble.

## Reproduction

1. Open the Chat UI from a machine other than the WSL host (e.g. the registered remote client `a301-11120 @ 10.161.92.34`, the spec-053 primary topology).
2. Ask for default-printer help, then confirm the automatic action with an explicit yes.
3. The action runs and verifies on the target machine (this part works — confirmed by the user).
4. The answer inlines the screenshot URL; the `<img>` fails to load.

[NEEDS CLARIFICATION: which machine the browser ran on during the failing test — WSL-host Windows or the remote client — and whether the answer was viewed fresh (< 15 min; the screenshot token/file TTL is 900 s).]

## Suspected Code Paths

- `src/agentic_rag_mcp/mcp_action/screenshots.py:16` — `DEFAULT_PUBLIC_BASE_URL = "http://localhost:28080/mcp-action/screenshots"`; `get_screenshot_store()` (line 147–152) constructs with this default and **no env override**, so every `image_url` is an absolute loopback literal.
- `src/agentic_rag_mcp/mcp_action/service.py:301-311` — `capture()` returns `image_url` plus `usage: "Inline this temporary image once as ![Verification screenshot](<image_url>)."` → the agent inlines the loopback URL verbatim into the answer.
- `ai-chat-landing/components/markdown.tsx:109-117` — `img: ({src, alt}) => <img src={src} …/>` renders the src **raw**; the only render-time URL rewriting is the spec-052 infographic family (`lib/infographic-link.ts:6`), which does not cover `/mcp-action/*`.
- `src/agentic_rag_mcp/mcp_action/reports.py:16` — same loopback literal for the spec-048 report URL family.
- Topology: sidecar container `agentic-rag` publishes `0.0.0.0:28080->28080` **on the WSL host only** (verified via `docker ps`); spec-052 research already documents "the sidecar port (28080) is host-only; remote browsers cannot reach it".
- `ai-chat-landing/scripts/mcp-action-check.mjs:418` — acceptance selects `img[src*='/mcp-action/screenshots/']` via CDP against the **host-side** Chrome, where `localhost:28080` resolves — the acceptance gate could never catch the remote-browser case.

## Root Cause Hypothesis

The screenshot URL baked into the answer is `http://localhost:28080/mcp-action/screenshots/<token>`. `localhost` resolves **against the machine running the browser**: it works only when the Chat UI is browsed from the WSL host (WSL2 localhost port-forward → docker publish), which is how spec 047/048 were accepted live. Any other browser — the spec-053 remote client, any LAN machine — resolves `localhost:28080` to itself, nothing listens there, and the image silently breaks. Spec 053 (2026-11-28) made remote-client sessions the primary Hermes-lane topology, so every confirmed action from a remote session now produces invisible evidence. This is the exact bug spec 052 already diagnosed and fixed for the infographic URL family (`localhost:28080/infographics/…`), but the `/mcp-action/*` family was left out of that spec's scope. Confidence: **high** on the code path; the browser location in the user's test is the one open variable (see Reproduction).

## Proposed Remediation

**Preferred** — mirror the proven spec-052 pattern for the `/mcp-action/` family, entirely in the Chat UI (sidecar and DSL untouched):

1. Same-origin proxy route: `ai-chat-landing/app/mcp-action/[[...path]]/route.ts` proxies `GET /mcp-action/…` → `http://127.0.0.1:28080/mcp-action/…` with status/content-type passthrough and streaming, no listing/traversal, no redirect following (copy the shape of `app/infographics/[[...path]]/route.ts`). The capability-token model is unchanged — the 43-char token is still required, and `Cache-Control: no-store` passes through.
2. Render-time rewrite in `components/markdown.tsx` (small helper beside `lib/infographic-link.ts`): rewrite any `http://localhost:28080/mcp-action/…` (and `<host>:28080/mcp-action/…`) occurrence in answers to the same-origin path — fresh and historical conversations alike, no data migration, exactly spec-052 D4.

Why renderer-side and not sidecar-side: the DSL `honesty_check` compares the tool-returned `image_url` verbatim against the URL emitted in the answer (`screenshotUrlPattern`/`mcpActionScreenshotUrls` equality), so the answer text must keep the absolute URL; rewriting at render time leaves stored answers intact and the DSL check valid. The `capInlineImages` exemption is path-based (`match.indexOf('/mcp-action/screenshots/') !== -1`) so same-origin paths remain exempt.

**Alternatives**:

- Reuse `/api/image-proxy?url=…` for the `<img>` rewrite instead of a new route: fewer files, and the proxy already allows loopback ("sidecar images live on localhost:28080"). Trade-off: the `?url=` form on the live-render path widens the SSRF surface (the server will fetch any `http(s)` URL a page asks for) and it follows redirects — spec 052 was burned by exactly such a loopback leak. The path-based route is tighter and keeps the capability semantics scannable in access logs.
- Configurable base URL in the sidecar (`PUBLIC_BASE_URL` env) pointed at the WSL host LAN address: rejected — spec 052 FR-005 already rejected exposing 28080 beyond the host, and it breaks the DSL URL-equality check above.
- Do nothing; browse only from the WSL host: rejected — defeats the spec-053 remote-client topology that is now the primary way these lanes are used.

**Files likely to change**:

- `ai-chat-landing/app/mcp-action/[[...path]]/route.ts` (new)
- `ai-chat-landing/lib/mcp-action-url.ts` + `ai-chat-landing/lib/mcp-action-url.test.ts` (new, or fold into `infographic-link.ts` conventions)
- `ai-chat-landing/components/markdown.tsx` (img/link rewrite via the helper)
- Docs: `ai-chat-landing/AGENTS.md`, root `AGENTS.md` spec-047/048 "Temporary screenshots" notes
- Not changed: `src/agentic_rag_mcp/mcp_action/*`, the Dify DSL, `.env.local`

**Tests to add or update**:

- vitest: markdown renders `![Verification screenshot](http://localhost:28080/mcp-action/screenshots/<token>)` as `<img src="/mcp-action/screenshots/<token>">`; report links rewrite too; non-`28080` remote images untouched; historical answers with the loopback literal load.
- Route contract test mirroring spec 052's proxy-route contract: 200 passthrough with content-type + `no-store`, 404 for unknown token, no listing, no traversal, upstream `Location` not followed.
- Existing suites stay green unchanged: `tests/unit/test_mcp_action_*.py`, `tests/contract/test_mcp_action_screenshot_route.py` (sidecar untouched); `ai-chat-landing/scripts/mcp-action-check.mjs` selector `img[src*='/mcp-action/screenshots/']` still matches same-origin paths, so the acceptance gate carries over as-is.

## Risks & Considerations

- The report URL family (`/mcp-action/reports/{token}`) is HTML, not an image: if the fix covers links as well as `<img>`, the proxy route must pass through the spec-048 CSP sandbox headers generically, not just image content types.
- New unauthenticated same-origin route surface: same local-trust capability model as the spec-052 route and the existing image-proxy shortcut ("single-user self-hosted deployment… add an allowlist if the UI is ever exposed") — document in the route header.
- Mixed content: if the UI is ever served over HTTPS (spec 050 production), same-origin paths eliminate the `http://localhost` mixed-content risk too.
- PDF export (`lib/pdf-export`) already rewrites images through `/api/image-proxy`; same-origin images post-fix make that path simpler but both should keep working.
- No audit changes: tokens/URLs stay out of the audit by design; the renderer rewrite happens client-side and never enters the stored answer.

## Open Questions

- [NEEDS CLARIFICATION: where the browser ran during the failing test — WSL host vs remote client — and whether the answer was fresh; if host + fresh, re-check port publish/mixed-content instead.]
- [NEEDS CLARIFICATION: scope — screenshots only, or also the spec-048 report link family in the same fix?]
# Bug Fix: Verification screenshot does not display (loopback `/mcp-action/` URLs)

- **Slug**: verification-screenshot-does-not-display
- **Fixed**: 2026-11-29
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

Applied the assessment's preferred remediation: the `/mcp-action/` URL family now gets the spec-052 treatment — a same-origin Next proxy route plus a render-time loopback rewrite in the markdown renderer — so verification screenshots (and spec-048 report links) display from any browser, not just one on the WSL host. Sidecar, Dify DSL, and `.env.local` are untouched.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `ai-chat-landing/app/mcp-action/[[...path]]/route.ts` | added | Same-origin proxy `GET /mcp-action/…` → `http://127.0.0.1:28080/mcp-action/…`; only the two 43-char token families (`screenshots`/`reports`) pass (no listing, no traversal); status/content-type/`Cache-Control: no-store`/CSP passthrough; `redirect: "manual"` with any upstream `Location` rewritten same-origin (spec-052 307 lesson); 502 when the sidecar is unreachable |
| `ai-chat-landing/lib/mcp-action-url.ts` | added | `isMcpActionUrl()` + `mcpActionHref()`: rebuilds any `/mcp-action/(screenshots\|reports)/<43-char token>` URL same-origin regardless of host (covers the loopback literal and fabricated hosts); non-matching hrefs pass through unchanged |
| `ai-chat-landing/components/markdown.tsx` | modified | `img` src and generic `a` href run through `mcpActionHref` (typed narrowing for react-markdown's `string \| Blob` img src); infographic/deck branches unchanged |
| `ai-chat-landing/lib/mcp-action-url.test.ts` | added test | 6 cases: loopback screenshot + report rewrite, fabricated-host strip, already-same-origin + undefined untouched, non-mcp URLs untouched (incl. the spec-052 infographic loopback), malformed-token non-rewrite, `isMcpActionUrl` detection |
| `ai-chat-landing/app/mcp-action/[[...path]]/route.test.ts` | added test | 5 cases: 404 non-token paths incl. traversal, screenshot passthrough with `no-store` + bytes + upstream call shape (`redirect: "manual"`), report CSP passthrough, upstream `Location` → same-origin rewrite, 502 on fetch failure |
| `AGENTS.md` + `ai-chat-landing/AGENTS.md` | modified | "Temporary screenshots" paragraphs now name the loopback-only constraint, the rewrite + proxy, and the bug slug |

## Diff Highlights (optional)

Renderer (the actual bug surface):

```tsx
// components/markdown.tsx — img
src={typeof src === "string" ? mcpActionHref(src) : src}
// a (generic branch)
href={typeof href === "string" ? mcpActionHref(href) : href}
```

Helper (spec-052 pattern, path-based rebuild):

```ts
const MCP_ACTION_PATH = /\/mcp-action\/(screenshots|reports)\/([A-Za-z0-9_-]{43})([?#][^\s)]*)?/
export function mcpActionHref(href?: string): string | undefined {
  if (typeof href !== "string") return href
  const m = href.match(MCP_ACTION_PATH)
  if (!m) return href
  return `/mcp-action/${m[1]}/${m[2]}${m[3] ?? ""}`
}
```

## Tests Added or Updated

- `lib/mcp-action-url.test.ts` — pins the rewrite for both token families, host-independence (loopback and fabricated), and non-interference with infographic/deck/remote URLs.
- `app/mcp-action/[[...path]]/route.test.ts` — pins the route contract: strict token-family paths (404 otherwise), `no-store`/CSP/type passthrough, byte passthrough, upstream URL + `redirect: "manual"`, same-origin `Location` rewrite, 502 on unreachable sidecar.

## Local Verification

- Commands run: `cd ai-chat-landing && pnpm test` → **342 passed (61 files)**, incl. the 11 new cases
- Commands run: `cd ai-chat-landing && pnpm typecheck` → clean (`tsc --noEmit`, 0 errors)
- Commands run: `cd ai-chat-landing && pnpm lint` → 0 errors, 1 warning — **pre-existing** (`scripts/stop-button-check.mjs:16` `'ONLY' unused`, untouched by this fix)
- Python suites not re-run: no server-side file changed (`src/agentic_rag_mcp/**`, DSL, contracts untouched — assessed as unnecessary for a Chat-UI-only change)
- Existing acceptance script `ai-chat-landing/scripts/mcp-action-check.mjs` still applies: its selector `img[src*='/mcp-action/screenshots/']` matches the same-origin paths the renderer now emits
- pdf-export checked, not changed: `lib/pdf-export/image-proxy.ts` rewrites only cross-origin srcs, so same-origin `/mcp-action/…` srcs pass through to html2canvas directly (the pre-fix loopback URL was already proxy-rewritten there; post-fix it is same-origin — both work)

## Deviations from Assessment

- The assessment's "vitest: markdown renders … as `<img src=…>`" test was realized as lib + route handler tests instead of a component-render test: this repo's vitest setup includes `components/**/*.test.ts` but has no component-render tests or @testing-library setup, and AGENTS.md scopes `pnpm test` to pure-logic unit tests. The lib tests pin the exact helpers `markdown.tsx` applies (its img/a branches are one-line delegations to `mcpActionHref`), so the regression coverage is equivalent without adding test infrastructure.
- Assessment listed optional doc targets `ai-chat-landing/AGENTS.md` and root `AGENTS.md` — done; `DEPLOY.md` not touched (no deployment-relevant change: the proxy runs inside the existing Next app).

## Follow-ups

- Optional live check from a non-host browser: confirm a fresh confirmed action renders the screenshot via the same-origin route (`node ai-chat-landing/scripts/mcp-action-check.mjs` covers host-side only).
- If spec 050 (HTTPS production) lands, same-origin paths remove the mixed-content risk automatically; no action needed now.
- The DSL's verbatim-URL honesty check keeps the loopback literal in stored answers — if the sidecar ever gains a configurable `PUBLIC_BASE_URL`, re-check the DSL URL-equality before changing it (recorded in the assessment as a rejected alternative).
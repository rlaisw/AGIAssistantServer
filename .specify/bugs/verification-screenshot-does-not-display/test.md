# Bug Verification: Verification screenshot does not display (loopback `/mcp-action/` URLs)

- **Slug**: verification-screenshot-does-not-display
- **Tested**: 2026-11-29
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: partial

## Summary

Every code-level check passes — the new unit/route tests, the full frontend regression suite, typecheck, and a live end-to-end of the fixed display path (real PNG fixture → sidecar store → `:28080` → new same-origin route → identical bytes with `no-store` preserved, 404 for bad paths, no loopback leak on the trailing-slash 308). The result is **partial** only because the assessment's literal reproduction — a confirmed default-printer action from a remote browser in the live chat UI — was not exercised: it mutates the real default printer and is owner-present/gated by the repo's own rules (`MCP_ACTION_ALLOW_PRINTER_CHANGE=1`, test-printer vars, `RUN_MCP_ACTION_E2E=1`).

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix, display path) | Fixture PNG (43-char token) stored in the live sidecar store via `docker exec`; `curl http://127.0.0.1:3000/mcp-action/screenshots/<token>` | pass | 200 `image/png`, 73 bytes, `cache-control: no-store, max-age=0` (no-store preserved; `max-age=0` appended by the dev server, harmless), bytes identical to sidecar-direct fetch |
| Reproduction (pre-fix vs post-fix URL) | `curl :28080/.../<token>` (what the old `<img src=http://localhost:28080/...>` hit) vs `:3000/mcp-action/...` (new same-origin src) | pass | Same bytes both ways from the host; the fix removes the host-dependence by making the src origin-relative — structurally pinned by `mcpActionHref` unit tests |
| Renderer wiring | `grep mcpActionHref components/markdown.tsx` | pass | img src (line 117) + generic a href (line 76) both route through the helper |
| Route hardening (live) | `curl` bad paths via `:3000` | pass | `/mcp-action/screenshots/short` → 404, `../../etc/passwd` → 404, bare `/mcp-action/` → 308 → `/mcp-action` (same-origin `Location`, no loopback leak) → handler 404 |
| New / updated tests | `cd ai-chat-landing && pnpm test` | pass | **342 passed / 61 files** — includes the 11 new cases (`lib/mcp-action-url.test.ts` ×6, `app/mcp-action/[[...path]]/route.test.ts` ×5) |
| Regression suite | `pnpm test` (full frontend vitest) | pass | All pre-existing suites green (deck-url, follow-up, infographic-link, pdf-export, auth, history, …) |
| Lint / type-check | `pnpm typecheck` → clean; `pnpm lint` → 0 errors | pass | 1 warning, pre-existing (`scripts/stop-button-check.mjs:16` `'ONLY' unused`, untouched) |
| Server-side regression | Python mcp-action suites | skipped | No server file changed (`src/agentic_rag_mcp/**`, DSL, `.env.local` untouched); sidecar behavior verified live instead |
| Live CDP confirmed-action E2E | `RUN_MCP_ACTION_E2E=1 node scripts/mcp-action-check.mjs` | skipped | Destructive (changes the real default printer) and owner-present; repo rules require explicit gates/consent — not run |

## Output Excerpts

```text
# full frontend suite
Test Files  61 passed (61)
     Tests  342 passed (342)

# display-path reproduction (fixture token, 73-byte 1x1 PNG)
sidecar direct  : status:200 type:image/png size:73   cache-control: no-store
new route :3000 : status:200 type:image/png size:73   cache-control: no-store, max-age=0
cmp sidecar.png route.png → bytes identical

# route hardening
/mcp-action/                -> 308 location: /mcp-action  (same-origin, no leak)
/mcp-action                 -> 404
/mcp-action/screenshots/short -> 404
```

## Residual Risks

- The literal scenario from the report — user confirms a real default-printer action and views the screenshot **from the remote client** (`a301-11120`) in the chat UI — is confirmed by construction (origin-relative src + route proven live) but not by an actual click-through.
- The dev server must be running (or the next deploy must include the new route) for the fix to be active in a given environment; the route file is new, so a **production build/deploy of the Chat UI is required** for the deployed instance.
- `max-age=0` appended alongside the passed-through `no-store` on dev responses — no semantic impact (`no-store` governs), noted for accuracy.
- PDF export path unchanged (same-origin srcs need no proxy) — verified by reasoning + existing suite, not re-rasterized by hand.

## Recommendation

Hold for one live confirmation, then close. Everything machine-checkable passed, including a real end-to-end through the live sidecar and the new route. Re-run your original failing test from the remote machine — ask for default-printer help, confirm the action, and check the "Verification screenshot" renders (the answer's old loopback URL is rewritten same-origin at render time, so even the earlier conversation should now display). Optionally run `RUN_MCP_ACTION_E2E=1 MCP_ACTION_ALLOW_PRINTER_CHANGE=1 node scripts/mcp-action-check.mjs` with an owner-approved test printer. If that visual check passes, mark the bug verified/closed; if it does not, reopen with `/speckit.bug.assess` and the new evidence.
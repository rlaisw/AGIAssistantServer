# Research: "Install AGI Client" header icon (spec 055)

**Date**: 2026-12-01 | **Status**: complete | **Markers resolved**: 0 (spec carried none)

## R1 — Where the button goes and what it reuses

**Decision**: `app/page.tsx` header block — a `Button variant="ghost" size="icon-sm"` (matching the theme toggle's variant) inserted **between `<PdfExportButton />`+Share group and the theme `DropdownMenu`**, i.e. exactly between the Share `Button` and the theme trigger. It is a pure client-side anchor/link: `href` = the existing download route `/api/client-app/install.ps1`, `download` semantics come from the route's `Content-Disposition: attachment` (already live and contract-tested — spec 054 `route.test.ts`). No server change, no fetch wrapper: a plain `<a>` styled as the header icon button gives native download + middle-click/copy-url for free.

**Rationale**: the route already returns `attachment` + `no-store`; an anchor avoids a JS fetch → blob dance and keeps zero new client logic.
**Alternatives considered**: onClick handler with `fetch` + `URL.createObjectURL` — rejected (more code, breaks open-in-new-tab); a `DropdownMenu` item — rejected (extra click, invisible until opened).

## R2 — Icon + label + a11y (FR-003)

**Decision**: `MonitorSmartphone` (or `MonitorCog`) from `lucide-react` (already the app's icon set), imported into the existing block. Accessible name exactly **"Install AGI Client"** via `aria-label` (icon-only button; the theme toggle sets the same pattern with `aria-label="Toggle theme"`). Keyboard: native anchor semantics — tab-focusable, Enter activates; no extra key handling. Tooltip: the `title` attribute (`Install AGI Client App — downloads install.ps1; run it in an elevated PowerShell`).

**Rationale**: matches the header's existing icon-button conventions (variant/size/aria-label) — house component style wins (Constitution III).
**Alternatives considered**: text+icon `Button variant="outline" size="sm"` like Share — rejected: user asked for an *icon* between Share and the theme icon; labeled button would crowd md widths. Icon-only + aria-label is the a11y-correct form.

## R3 — Honest failure (FR-004)

**Decision**: The route already 404s/502s honestly. A plain anchor surfaces failure as the browser's own download-failed affordance, and the route's 502 body ("installer unavailable") renders in the browser; no JS error path can silently no-op. **No toast infra exists in this app** (no sonner/toaster in `components/ui/`), so none is added — the anchor's native behavior *is* the honest failure (FR-004 satisfied by the route contract + native download semantics, not by new UI machinery).

**Rationale**: adding a toast library for one failure path violates minimal-dependency (III); the browser's download-failure UI is visible and honest.
**Alternatives considered**: adding a `toast` — rejected (new dependency + machinery for a path the browser already handles visibly).

## R4 — Testing (Constitution II)

**Decision**: `app/page-header.test.tsx`-style component test is not the repo's pattern — `app/page.tsx` is a single large client component with **no existing component tests** (repo pattern: pure-logic units in `lib/` + route tests + CDP acceptance scripts). So:
- **Unit**: none new for the header (no new logic — the button is declarative markup; SC-002 hash-identity is already pinned by the spec-054 route test).
- **CDP acceptance**: extend the existing acceptance-script family with `scripts/install-client-check.mjs` — CDP `:9240` against `pnpm dev :3000`: assert the header renders an "Install AGI Client" control between Share and the theme trigger (DOM order), click it, assert the download URL responds 200 + `attachment` + `no-store`, and compare served bytes to the repo installer hash (SC-001/SC-002). Mobile order via a narrow viewport (SC-001).
- **Existing suites stay green** (the change is additive markup).

**Rationale**: tests live where the repo already tests this surface; CDP is the established acceptance layer for UI placement (wide-layout/stop-button/mcp-action scripts).
**Alternatives considered**: React Testing Library component test — rejected (no RTL setup in the app; adding the harness for one static anchor is scaffolding, not testing).

## Resolved clarifications → spec impact

None pending — spec carried 0 markers. R3's "no toast" resolution is recorded as the FR-004 implementation posture (native honest failure), not a spec change.
# Quickstart: "Install AGI Client" header icon (spec 055)

**Spec**: [spec.md](spec.md) | **Contracts**: [header-button](contracts/header-button.md)

## Prerequisites

- `pnpm dev` running in `ai-chat-landing/` (Chrome CDP on `:9240`, app on `:3000`)
- The spec-054 route live (`GET /api/client-app/install.ps1`)

## Validate

1. **Placement + download (CDP acceptance):**

   ```bash
   node ai-chat-landing/scripts/install-client-check.mjs
   ```

   Expected: header renders an "Install AGI Client" control **after Share and before the theme control** (DOM order), click yields a 200 download with `attachment` + `no-store`, and the downloaded bytes hash-equal the repo `windows/client-install.ps1` (SC-001/SC-002). The script also re-checks the order at a mobile width.

2. **Existing suites stay green** (additive markup only):

   ```bash
   cd ai-chat-landing && pnpm test && pnpm typecheck && pnpm lint
   ```

3. **Manual spot-check:** sign out → the button is still present and downloads identically (SC-003); tab through the header → the control announces "Install AGI Client" and activates on Enter (SC-004).
# Contract: Download route (`GET /api/client-app/install.ps1`)

**Spec**: FR-001 | **Layer**: Chat UI (Next.js route handler, Node runtime).

## Endpoint

`GET /api/client-app/install.ps1`

- 200 → the installer file bytes, headers:
  - `Content-Type: text/plain; charset=utf-8`
  - `Content-Disposition: attachment; filename="install.ps1"`
  - `Cache-Control: no-store` (re-pin must never be shadowed)
- Served bytes MUST byte-equal the repo file `windows/client-install.ps1` (via `CLIENT_INSTALLER_PATH`, default resolved repo-relative).
- Unknown path / traversal / extra segments → 404 (the route serves exactly one filename).
- No credentials, no query params, no auth dependency: the artifact is credential-free by construction (FR-006).

## Answer-link contract (FR-001)

- The chat answer renders `[Install AGI Assistant Client App](/api/client-app/install.ps1)` as a same-origin href (relative-path markdown link survives the react-markdown sanitizer — http(s)/relative are the allowed schemes; the `file:` lesson from bug `complete-report-is-not-clickable-link` does not apply).
- **Spec 056 pointer (2026-12-01)**: the answer/icon download target is now the **launcher** `install-agi-client.cmd` (`../../056-cmd-launcher/contracts/launcher-route.md`); THIS `.ps1` route remains served unchanged — it is the launcher's fetch source and the manual recipe's target.
- No Dify DSL change required for v1: the lane instructions/finalizer pass same-origin http links through unchanged.
- Download is user-consented manual execution (Run as Administrator); the route never triggers execution (browsers do not execute downloads).
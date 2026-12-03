# Contract: the launcher download route (`GET /api/client-app/install-agi-client.cmd`)

**Spec**: [spec.md](../spec.md) FR-001 | **Layer**: Chat UI (Next.js route handler, Node runtime) — sibling of the spec-054 [download route](../../054-client-app-installer/contracts/download-route.md).

## Endpoint

`GET /api/client-app/install-agi-client.cmd`

- 200 → the repo launcher file bytes (`windows/install-agi-client.cmd`, resolved via a path env defaulting to the repo checkout), headers:
  - `content-disposition: attachment; filename="install-agi-client.cmd"`
  - `cache-control: no-store` (the launcher is static, but a stale cache must never shadow a redeploy)
  - `content-type: text/plain; charset=utf-8` (batch is plain text)
- Served bytes MUST byte-equal the repo file (route test pins the hash).
- Any other filename / traversal / query → 404 (the route serves exactly one file).
- Read failure → honest 502 ("launcher unavailable").
- No credentials, no auth dependency (the launcher is credential-free by construction).

## Answer/icon surface (the spec-055/054 pointer)

- The header icon anchor (`app/page.tsx`) and the Hermes-lane answer link point at **this route** — `[Install AGI Assistant Client App](/api/client-app/install-agi-client.cmd)`.
- The `.ps1` route (spec 054) remains served unchanged — it is the launcher's fetch source and the manual recipe's target; neither route redirects to the other.
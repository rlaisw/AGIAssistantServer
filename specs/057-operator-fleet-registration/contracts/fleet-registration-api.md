# Contract: Fleet Registration API + page (spec 057)

**Spec**: [spec.md](../spec.md) FR-001…FR-010 | **Research**: [research.md](../research.md) R1–R6 | **Gate**: spec-050 `requireIdentity()` + operator allow-list

## Surfaces

### `GET /api/fleet/registration`

The page's data load (the current fleet list). Requires operator identity.

- 200 → `{ clients: [{ ip, name, bridgeUrl, enabled }] }` (parsed from the registry file, server-side)
- 401 `signin_required` (anonymous) / 403 `role_required` (signed-in non-operator)

### `POST /api/fleet/registration`

Register (validate → probe → write → restart → re-verify). Requires operator identity.

- Request: `{ snippet: string }` — the installer's verbatim printed output (tolerated surrounding prose)
- 200 `ok: true, mode: "registered" | "already_current"` + `steps[]` all-pass + `machine {name, ip, bridgeUrl}`
- Refusals (each `ok: false, mode: "refused"` + the reason class + recovery — **nothing written**):
  - 400 `snippet_invalid` (grammar/shape, reason names the line)
  - 400 `extra_fields_refused` (unknown key — "extra fields are refused, never ignored")
  - 400 `snippet_mismatch` (bridge URL host ≠ origin IP)
  - 409 `conflict` (IP registered to a different name — both named)
  - 502 `bridge_unreachable` (which bridge/port + the client-side recovery command)
- Partials (write path began — **reported exactly**):
  - 500 `registry_write_failed` (atomic — nothing written)
  - 500 `gateway_write_failed` (registry written — named in the response + the manual command)
  - 200-with-failed-step `restart: failed` / `verify: failed` (steps[] shows which; `ok: false` overall, `mode: "partial"`)

### `PATCH /api/fleet/registration/<ip>` — `{ enabled: boolean }`

Enable/disable (Story 4). 200 on success + audit row; same identity gate; 404 for an unregistered IP.

### `DELETE /api/fleet/registration/<ip>`

Remove (Story 4). 200 + audit row; same gate; 404 unknown IP.

### `app/fleet/registration/page.tsx`

The operator page: paste field + submit + steps checklist rendering + the fleet list with per-machine disable/remove. Server-side gated (the page shell refuses before any client JS runs); anonymous → sign-in redirect; non-operator → role-refusal card.

## Invariants

- **The six-step order is fixed** (validate → probe → registry_write → gateway_write → restart → verify); a step after a failed step is `skipped`, never silent.
- **`ok` is true only when all steps passed** (SC-003); partials name exactly what wrote and what didn't (FR-007).
- **Idempotency**: same-name same-IP resubmit → `already_current`, no file touched (FR-006/SC-006); same-IP different-name → `conflict`, no write.
- **No credential material** in any request field, response, page, or audit row (SC-004).
- **Registry file shape**: byte-preserved for untouched entries/comments; only the one block inserted/updated; written via temp+rename behind a lockfile. **Bridge URLs are hostname form** (`http://<fqdn>:18800/sse`, derived from the snippet's machine name by forward-resolution round-trip — never rDNS; IP form only on round-trip failure, reported in the checklist) *(amendment 2026-12-02, owner decision "A" — DHCP mobility; the spec-053 resolver hostname fallback matches moved IPs)*. The **Python resolver (`load_registry`/`resolve_target`) must read the result correctly** — pinned by `tests/contract/test_fleet_registration_contract.py`.
- **Gateway files**: `~/.hermes/config.yaml` + every `~/.hermes/profiles/*/config.yaml` gain/update `WindowsMCP-<name>` + `OfficeMCP-<name>` with **hostname-form URLs** (canonical Host headers) per the DEPLOY.md registration block.
- **Restart**: the documented `hermes gateway restart -y --detach`, 30 s bound, captured output; failure → the manual command rides the response.
- **Audit**: one append-only row per action in the sidecar's audit stream (`operation: fleet-registration | fleet-disable | fleet-remove`, `actor`, machine, outcome).
- The manual runbook path remains valid; this flow never prevents hand-repair.
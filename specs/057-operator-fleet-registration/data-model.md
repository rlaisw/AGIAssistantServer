# Data Model: Operator fleet registration flow (spec 057)

**Date**: 2026-12-02 | **Derived from**: `spec.md` FR-001…FR-010, Key Entities

## Entities

### Registration snippet (input, `lib/fleet/snippet.ts`)

| Field | Type | Rules |
|---|---|---|
| `name` | string | `^[a-z0-9][a-z0-9-]{1,40}$` — the registry reader's own `_NAME_RE` (`remote_clients.py`): 2–41 chars, no leading dash, no trailing anything else; a name the reader would refuse makes every remote route refuse, so the writer must enforce the reader's grammar exactly |
| `ip` | IPv4 literal | The registry key AND the host inside `bridgeUrl` (cross-checked) |
| `bridgeUrl` | URL | Accepted from the installer verbatim in **IP form** (`http://<ip>:18800/sse`); the writer emits **hostname form** (`http://<fqdn>:18800/sse`, derived from `name` by forward-resolution round-trip — never rDNS, stale on the fleet VLAN) into the registry + gateway configs *(amendment 2026-12-02, owner decision "A")* |
| *source* | literal | The installer's verbatim printed output (spec 054) — surrounding prose tolerated by the parser; **no credentials ever** (SC-004) |
| *rejection* | enum | `snippet_invalid` \| `extra_fields_refused` \| `snippet_mismatch` — each names the offending line/key |

### Operator allow-list (`lib/auth/operators.ts`)

| Field | Type | Rules |
|---|---|---|
| `operatorEmails` | list[string] | `OPERATOR_EMAILS` env, comma-separated, exact-match against the spec-050 identity email |
| *default* | literal | **Empty list = deny-all** (fail-closed — an unset env never opens the gate) |

### Registration request (API, `app/api/fleet/registration/route.ts`)

| Field | Type | Rules |
|---|---|---|
| `body.snippet` | string | The pasted text; parsed server-side (never trusted client-side) |
| `actor` | Identity | From `requireIdentity()` + `isOperator()` — anonymous → 401, non-operator → 403 |
| `result` | RegistrationResult | Never a bare ok/error — see below |

### RegistrationResult (the checklist IS the response)

| Field | Type | Rules |
|---|---|---|
| `ok` | boolean | True **only** when every step passed (SC-003); partials are partial |
| `steps[]` | list[Step] | Fixed order: `validate → probe → registry_write → gateway_write → restart → verify` |
| `steps[].name` | enum | The six step names |
| `steps[].status` | enum | `pass` \| `fail` \| `skipped` (skipped only after an earlier fail — never silent) |
| `steps[].reason` | string? | On fail: the class name + recovery action (R5 matrix); sanitized — no OS paths, no secrets |
| `machine` | object | `{name, ip, bridgeUrl}` echoed back for the operator's eye |
| `mode` | enum | `registered` \| `already_current` (FR-006) \| `refused` \| `partial` (a write-path step failed after the registry — restart/verify — contract `contracts/fleet-registration-api.md` "200-with-failed-step") |

### Registry entry + gateway registration (written artifacts)

Both are **borrowed entities** — the spec-053 registry entry and the DEPLOY.md gateway `mcp_servers` block, byte-shapes unchanged; this flow only *writes* them (R4). The **Python resolver is the canonical reader** (contract test pins writer↔reader agreement). Registry uniqueness = origin IP (one entry per IP; conflict refused, never overwritten).

### Registration audit row

| Field | Type | Rules |
|---|---|---|
| `ts` | ISO 8601 | |
| `operation` | enum | `fleet-registration` \| `fleet-disable` \| `fleet-remove` |
| `actor` | string | The operator identity email (FR-008) |
| `machine` | string | `<name>` (never raw IP in the answer; IP in the row is fine — it's host-side) |
| `outcome` | string | `registered` / `already_current` / the refusal class |
| *location* | literal | Appends to the same audit file the sidecar uses (`~/.config/agentic-rag-mcp/hermes-mcp/audit.jsonl`) — one stream, append-only |

## Validation rules (cross-entity)

- No write occurs before validate + probe **both pass** (FR-003/004 — the R5 matrix's first eight rows are all refuse-before-write).
- The registry write and gateway writes are **atomic per file** (temp + rename); the *multi-file* sequence may be partial and is then reported as partial (FR-007).
- Concurrent registrations serialize on the registry lockfile; the second reads the first's state and reconciles (idempotent or conflict — never interleaved).
- Disabled entries keep spec-053 local-fallback semantics (the sidecar resolves them to local — the disable takes effect on the next tool call, no restarts).
- The audit row is written even when a write-attempt was refused **if validation passed** (a refused-at-gate empty-handed attempt is logged only in the access sense — the API log — not the fleet audit; FR-008's "refusal-with-write-attempt" wording governs).
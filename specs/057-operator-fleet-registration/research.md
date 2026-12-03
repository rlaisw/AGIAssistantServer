# Research: Operator fleet registration flow (spec 057)

**Date**: 2026-12-02 | **Status**: complete | **Markers resolved**: 0 (spec carried none — the clarify pass ran clean)

## R1 — Where the flow lives: Next.js API routes on the host

**Decision**: The entire flow lives in the Chat UI (`ai-chat-landing/`), as two surfaces:

| Surface | Path | Role |
|---|---|---|
| Page | `app/fleet/registration/page.tsx` | The operator UI — paste field, submit, per-step checklist, disable/remove controls |
| API | `app/api/fleet/registration/route.ts` | `POST` = register (validate → probe → write → restart → re-verify → audit); `GET` = current registry state (for the page's list) |
| API | `app/api/fleet/registration/[ip]/route.ts` | `PATCH` (enable/disable), `DELETE` (remove) — Story 4 lifecycle |

**Rationale**: The Next.js host runs on the service host box, beside `~/.config/agentic-rag-mcp/remote-clients.toml` and `~/.hermes/config.yaml` — it is the only component that can write them. The sidecar deliberately gains no write tool (the trust boundary stays: no agent lane can write the registry).
**Alternatives considered**: a sidecar HTTP endpoint for the writes — rejected (adds a network surface to a component whose tool list is the security perimeter; the Node host is already trusted with `.env.local` secrets); a standalone CLI script — rejected (no UI, no identity gate re-use, worse operator UX than today's manual loop).

## R2 — The identity gate: spec-050 seam, server-side

**Decision**: `requireIdentity()` (`lib/auth/guard.ts:22`) guards both routes and the page render. The operator check is a **server-side allow-list** — new `lib/auth/operators.ts`: `isOperator(identity) → boolean`, loading an `OPERATOR_EMAILS` env (comma-separated, exact-match on the spec-050 identity email, `GetIdentity` → `identity.email`). Anonymous → `signin_required` (401, the page redirects to sign-in); signed-in non-operator → `403 role_required` (page shows a role-refusal card; the API returns the same code). The acting operator email rides every audit row.

**Rationale**: spec 050's own design named `requireIdentity()` as "the Phase 2 seam" — this is that phase. Server-side only; UI hiding is not enforcement (the spec's FR-002).
**Alternatives considered**: a role claim in the Entra token — deferred (needs app-registration manifest changes in the tenant; the allow-list achieves the same gate with zero tenant changes and is owner-config); `requireIdentity()` alone without a list — rejected (that gates on *signed-in*, not on *operator* — the spec explicitly requires the role split).

## R3 — The snippet: parser + strict validation

**Decision**: The input is the installer's existing printed snippet (spec 054 — 4 toml lines + now the handoff warning text around it). New `lib/fleet/snippet.ts`: `parseSnippet(text) → {name, ip, bridgeUrl} | SnippetError`:

- Accepts the **verbatim installer output** — extracts the `[clients."<ip>"]` block by line-regex (name/bridge_url lines), tolerating surrounding prose (the installer prints warnings after the block).
- Validates: name grammar `^[a-z0-9-]+$`; IPv4 literal (the registry key); bridge URL `http://<ip>:18800/sse` **exactly matching the origin IP** (a wrong-fleet URL is refused); no extra keys inside the block (unknown key → `extra_fields_refused`).
- Never evaluates toml generically (no `toml` dep in the frontend) — a fixed-shape parser; the registry side (`remote_clients.py`) already refuses extras when it *reads*, and this parser refuses them at *entry*.

**Rationale**: FR-003/FR-010 — the installer's output is the source; strict shape beats general parsing (smaller trust surface, exact refusals).
**Alternatives considered**: a REQUEST CODE wrapper (base32 + signature) — **deferred to a v2** (the spec's Assumptions allow "possibly with a light wrapper"); the verbatim snippet works today with zero client changes, and validation + probes already refuse the dangerous cases (impersonation requires a *reachable* bridge at the claimed IP answering correctly — the probe is the liveness proof).

## R4 — The write path: registry + gateway configs + restart

**Amendment 2026-12-02 (owner decision "A" — DHCP mobility)**: the writer emits **DNS-hostname bridge URLs** (`http://<fqdn>:18800/sse`), not IP-form — the fleet draws IPs from DHCP, so an IP-form URL breaks (or worse, mis-targets) on address reuse. Derivation: forward-resolve the snippet's machine `name` (`getaddrinfo(name)` → FQDN + addresses) and verify the snippet's origin IP is among the resolved addresses; write the FQDN form. **Never rDNS** — the fleet VLAN's reverse records are stale/wrong (verified live 2026-12-02: `10.161.92.32` rDNS → `A401-6190`, not `nmgl-6130`). If the name round-trip fails, write the IP form and report the limitation honestly in the checklist. The registry key stays the origin IP (the spec-053 fast path); the resolver's hostname fallback (same-day amendment) matches moved IPs.

**Decision**: `lib/fleet/writer.ts` (Node, server-side only):

1. **Registry**: read-modify-write `~/.config/agentic-rag-mcp/remote-clients.toml` — parse with a minimal line-based toml editor (preserve all existing entries + comments byte-for-byte; insert/replace only the one `[clients."<ip>"]` block), **behind a file lock** (`proper-lockfile`-style atomic lockfile in the same dir) to serialize concurrent operators (spec edge case) — write via temp-file + rename (atomic).
2. **Gateway**: edit `~/.hermes/config.yaml` + every `~/.hermes/profiles/*/config.yaml` `mcp_servers` block — same read-modify-write discipline (add/update `WindowsMCP-<name>` + `OfficeMCP-<name>` entries per the DEPLOY.md block, Host headers included).
3. **Restart**: `hermes gateway restart -y --detach` via `child_process` (the documented command, DEPLOY.md line 444), 30 s timeout, output captured; non-zero/timeout → honest `restart_failed` with the manual command in the response.
4. **Re-verify**: re-read the registry entry + probe both bridges (`probe_windows_mcp` logic re-implemented in TS as a simple TCP/HTTP reachability check with canonical Host).

**Rationale**: automates exactly the runbook section (DEPLOY.md's registration block), file-locking because the registry is read-per-call by the sidecar — an interleaved write must never be half-visible; atomic rename is the house pattern (`stage_client_installer`, the sidecar's own atomic writes).
**Alternatives considered**: calling `python -m agentic_rag_mcp...` from Node — rejected (spawns the venv into the web host's request path; the TS editor is ~100 lines and keeps the flow auditable in one place); editing only the registry and skipping the gateway — rejected (breaks the agent lanes for that client, which the incident taught to check).

## R5 — Error handling design (owner addendum)

**Decision** — the failure matrix (every cell is a named refusal or an honest partial, Constitution IV):

| Failure class | Detection | Response | State |
|---|---|---|---|
| Anonymous | `requireIdentity()` | 401 `signin_required`, page redirects to sign-in | nothing touched |
| Non-operator | `isOperator()` | 403 `role_required` (page card + API) | nothing touched |
| Malformed snippet | parser | 400 `snippet_invalid` + the specific line/grammar reason | nothing touched |
| Extra fields | parser | 400 `extra_fields_refused` ("extra fields are refused, never ignored" — the registry's own rule) | nothing touched |
| Name/IP mismatch in bridge URL | parser (cross-check) | 400 `snippet_mismatch` | nothing touched |
| IP conflict (registered to another name) | pre-write registry read | 409 `conflict` naming both machines | nothing touched |
| Bridge(s) unreachable | probe (both, before any write) | 502 `bridge_unreachable` naming bridge+port + the client-side recovery (`schtasks /run /tn windows-mcp-server`) | nothing touched |
| Registry write fails | writer step | 500 `registry_write_failed` + the OS error class (no path/secret detail) | nothing written (atomic) |
| Gateway config write fails | writer step | 500 `gateway_write_failed` + **the honest partial: "registry written; gateway not"** + the manual command | registry written (reported) |
| Restart fails/times out | restart step | checklist step `restart: failed` + manual command; overall = partial | registry+configs written (reported) |
| Re-verify finds entry missing/unreachable | verify step | checklist step `verify: failed` + what to re-run | partial (reported) |

Every API response carries `steps[]` (validate/probe/registry_write/gateway_write/restart/verify with pass/fail/reason — the binding six-step order splits "write" into its two files) — the **checklist IS the response shape** (SC-003's "specific reason and recovery action in the response"). A top-level `ok` is true **only** when every step passed; partials name exactly which did not.
**Rationale**: the manual loop's worst failure was a silently broken config; this matrix makes each class impossible to misreport.
**Alternatives considered**: rolling back the registry write on restart failure — rejected (a registered-but-gateway-stale machine is *better* than unregistered — v2 lanes work immediately, agent lanes need the restart; the partial is the honest, more useful state).

## R6 — Testing strategy (owner addendum: unit + e2e + the error matrix)

| Layer | Location | Scope |
|---|---|---|
| **Unit — parser** | `lib/fleet/snippet.test.ts` | verbatim installer output (with surrounding warning prose) → parsed; grammar violations, extra fields, URL/IP mismatch → exact error codes; empty/whitespace; unicode names |
| **Unit — writer** | `lib/fleet/writer.test.ts` (tmp-dir fixtures) | insert new block preserving existing entries+comments byte-for-byte; idempotent re-write ("already current"); conflict refusal; lock serialization (two concurrent writes, one waits); atomic (simulated crash → no half file); gateway multi-profile edit |
| **Unit — gate** | `lib/auth/operators.test.ts` | allow-list match/miss; empty env = deny-all (fail-closed); email normalization |
| **Unit — route handlers** | `app/api/fleet/registration/route.test.ts` | mock writer/probe: the full R5 matrix (every row → the right code + steps[]); idempotent submit; disable/remove; 401/403 both on page-load API and action API |
| **Contract — registry semantics** | `tests/contract/test_fleet_registration_contract.py` | after a TS-written registry file: the **Python resolver** (`load_registry` + `resolve_target`) reads it correctly (cross-language contract — the sidecar's read is the consumer); extra-field refusal still enforced by the reader; conflict behavior |
| **E2E — owner-gated** | `scripts/fleet-registration-check.mjs` | CDP: sign in as operator → paste a fresh client's real snippet → checklist all-✓ → the completion probe (audit row `target: <name>` from a real chat from that machine); non-operator account → 403 card; each refusal class exercised against the live page |

**Acceptance gates** (spec SCs): SC-001/002/005 = the E2E run; SC-003 = the unit matrix; SC-004 = no credential-shaped strings in any fixture/snippet/parser output (a dedicated test); SC-006 = 3× idempotent resubmit in unit + live.
**Rationale**: repo convention (vitest for the Next host, pytest contract for the Python consumer, CDP for placement/flows) — the Python contract test is the load-bearing one: it proves the *writer* and the *reader* (sidecar) agree on the file format.
**Alternatives considered**: a full integration test against a real gateway — deferred (the gateway restart in tests is heavy; the E2E script covers it owner-gated).

## Resolved clarifications → spec impact

None pending — the spec carried 0 markers; R2 (allow-list vs token roles), R3 (verbatim vs REQUEST CODE), R4 (TS writer vs python subprocess) were resolved with documented defaults matching the spec's own Assumptions.
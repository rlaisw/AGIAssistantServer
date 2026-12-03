# Implementation Plan: Operator fleet registration flow (spec 057)

**Branch**: `057-operator-fleet-registration` | **Date**: 2026-12-02 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/057-operator-fleet-registration/spec.md`; owner addenda (2026-12-02): **original plan + unit tests + end-to-end test cases + error handling** as first-class sections.

## Summary

A Chat UI operator surface that turns fleet registration into one paste: `app/fleet/registration` (page + API) parses the installer's printed snippet, gates on the spec-050 identity + an operator allow-list, probes the client's bridges, then atomically writes the spec-053 routing registry + the Hermes gateway registrations, restarts the gateway, re-verifies, audits, and returns a per-step checklist. Every failure class is a named refusal before any write — or an exactly-reported partial. It automates the runbook registration section that was the root cause of the bill.test/NMGL-6130 incident ("installed but never registered" → host-desktop execution). Research [research.md](research.md) R1–R6; contract [contracts/fleet-registration-api.md](contracts/fleet-registration-api.md).

## Technical Context

**Language/Version**: TypeScript (Next.js route handlers + a client page), Python contract tests against the existing resolver.

**Primary Dependencies**: none new — `requireIdentity()` (spec 050, existing), a `~30`-line file-lock (lockfile pattern, no dep or `proper-lockfile` if needed — decide at implementation; prefer zero-dep lockfile), `child_process` for the gateway restart, vitest + pytest (existing).

**Storage**: `~/.config/agentic-rag-mcp/remote-clients.toml` (read-modify-write, byte-preserving) + `~/.hermes/config.yaml` + `~/.hermes/profiles/*/config.yaml` (same) + the audit stream (append-only). No database.

**Testing**: the R6 table — `lib/fleet/snippet.test.ts`, `lib/fleet/writer.test.ts`, `lib/auth/operators.test.ts`, `app/api/fleet/registration/route.test.ts` (all vitest, tmp-dir fixtures); `tests/contract/test_fleet_registration_contract.py` (TS-written registry → Python resolver); `scripts/fleet-registration-check.mjs` (CDP E2E, owner-gated).

**Target Platform**: the Chat UI host on the service host box (the only writer-capable component; the sidecar gains no write surface).

**Project Type**: web UI + API addition with a config-writer core.

**Performance Goals**: registration < 30 s end-to-end (SC-002 — probe ≈s, writes ms, restart is the long pole); page load trivial.

**Constraints**: server-side-only enforcement (FR-002); refuse-before-write for every validation class (FR-003/004); atomic + locked writes (concurrency edge); zero credentials anywhere (SC-004); registry/gateway byte-shapes preserved (consume, don't redefine).

**Scale/Scope**: one page, three route files, three lib modules, one contract test, one E2E script.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Verdict | Notes |
|---|---|---|
| I. Contract Preservation | **PASS** | Spec 053/054 contracts consumed unchanged (registry shape, snippet source); the sidecar's tool list untouched; the resolver's read semantics pinned by the new contract test rather than altered. |
| II. Tests-First | **PASS (plan)** | R6: the unit suite (incl. the full refusal matrix) + the writer↔resolver contract test land before/with the writer; the E2E script is the SC gate. |
| III. Minimal Dependencies | **PASS** | Zero new packages planned (zero-dep lockfile preferred; decide at implementation, note the trade-off if `proper-lockfile` wins). |
| IV. Honest Answers | **PASS (load-bearing)** | The R5 matrix *is* the design: every failure class named, refuse-before-write or exactly-reported partial; `ok` only on all-steps-pass. |
| V. Spec-Driven Replacement | **PASS** | The manual runbook path remains valid (degraded path); this flow automates, not supersedes. |

No violations → no Complexity Tracking entries.

## Project Structure

### Documentation (this feature)

```text
specs/057-operator-fleet-registration/
├── plan.md              # This file
├── research.md          # Phase 0 output (R1–R6)
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── fleet-registration-api.md
└── tasks.md             # Phase 2 output (/speckit.tasks)
```

### Source Code (repository root)

```text
ai-chat-landing/
├── app/
│   ├── fleet/registration/page.tsx            # the operator page (paste + checklist + fleet list)
│   └── api/fleet/
│       ├── registration/route.ts             # GET (fleet list) + POST (register)
│       ├── registration/[ip]/route.ts        # PATCH (enable/disable) + DELETE (remove)
│       └── registration/route.test.ts        # unit: the refusal matrix + idempotency
├── lib/
│   ├── auth/operators.ts (+ .test.ts)        # allow-list gate (empty = deny-all)
│   └── fleet/
│       ├── snippet.ts (+ .test.ts)           # verbatim-snippet parser + validation
│       └── writer.ts (+ .test.ts)             # locked atomic registry/gateway writer + restart
└── scripts/fleet-registration-check.mjs      # CDP E2E (owner-gated)

tests/contract/test_fleet_registration_contract.py   # TS-written registry ↔ Python resolver

DEPLOY.md                                          # registration section gains the flow pointer
```

**Structure Decision**: single project, repo-native — the flow is a Next.js surface; the writer is `lib/` (unit-testable with tmp fixtures); the Python contract test joins `tests/contract/` beside the resolver's own tests.

## Complexity Tracking

> None — Constitution Check passed with no violations.

## Test plan (owner addenda: unit + E2E + error handling)

**Unit — parser (`lib/fleet/snippet.test.ts`)**: verbatim installer output (with warning prose) parses; each grammar violation → `snippet_invalid` with the line named; extra key → `extra_fields_refused`; bridge-URL/IP mismatch → `snippet_mismatch`; empty/garbage → refused.

**Unit — writer (`lib/fleet/writer.test.ts`)**: insert preserves existing entries + comments byte-for-byte; idempotent resubmit → `already_current`, file untouched; conflict (same IP, different name) → refused before write; two concurrent writers → serialized by the lockfile, both consistent; simulated crash mid-write → no half file (temp+rename); gateway multi-profile edit touches every profile config.

**Unit — gate (`lib/auth/operators.test.ts`)**: allow-list hit/miss; **empty env = deny-all** (fail-closed); email trimming/case.

**Unit — routes (`route.test.ts`)**: the **full R5 matrix** — 401 anonymous, 403 non-operator (page API + action API), each validation refusal (400/409 classes), bridge-unreachable 502, registry-write-failed 500, gateway-write-failed partial (registry state reported), restart-failed partial with manual command, verify-failed partial; idempotent 200 `already_current`; disable/remove round-trip.

**Contract (`test_fleet_registration_contract.py`)**: a fixture registry file written by the TS writer's byte-shape → `load_registry` + `resolve_target` resolve it to `remote <name>`; extra-field entry → the reader refuses (semantics unchanged); disabled entry → local fallback.

**E2E owner-gated (`scripts/fleet-registration-check.mjs`)**: quickstart §Validate — gate (anonymous/non-operator/operator), register fresh client < 30 s, the completion record (real chat from the client → audit `target: <name>`), idempotency ×3, each refusal class live, lifecycle disable/re-enable/remove, audit rows carry the operator email.

## Error handling design (owner addendum)

The R5 matrix ([research.md](research.md) §R5) is the binding design: eleven failure classes, each a named refusal **before any write** (the first eight classes) or an **exactly-reported partial** (the write-path classes — registry written but gateway not, restart failed with the manual command, verify failed). The six-step checklist is the response shape — `ok` true only when all steps passed; a step after a failure is `skipped`, never silent; every `reason` carries its recovery action; nothing in any response names OS paths or secret material. Rollback-on-restart-failure is deliberately rejected: registered-but-gateway-stale is the more useful honest state (v2 lanes work immediately), reported as exactly that.

## Phases 0/1 outputs

- Phase 0: [research.md](research.md) — R1–R6 decided (Next-host placement; spec-050 allow-list gate; verbatim-snippet parser; locked atomic TS writer + documented restart; the R5 failure matrix; the R6 test strategy), 0 open markers.
- Phase 1: [data-model.md](data-model.md), [contracts/fleet-registration-api.md](contracts/fleet-registration-api.md), [quickstart.md](quickstart.md).
- Constitution re-check post-design: **PASS** — additive surfaces, zero new deps (lockfile decision noted), honest-failure matrix complete, consumed contracts pinned by tests.
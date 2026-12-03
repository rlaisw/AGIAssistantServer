# Tasks: Operator fleet registration flow (spec 057)

**Input**: Design documents from `specs/057-operator-fleet-registration/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/fleet-registration-api.md, quickstart.md — all present.

**Tests**: Explicitly requested (owner addenda 2026-12-02: unit + end-to-end test cases + error handling — the R6 table in research.md is the test plan). Tests are written first and fail before their implementation (Constitution II).

**Organization**: Four stories (US1 register P1, US2 refusals P2, US3 trust gate P3, US4 lifecycle P4). US3 (the gate) is foundational in fact — every surface routes through it — so it lands in Phase 2; US2/US4 behaviors live in the same files as US1 (parser/writer/routes), so stories are **sequentially** testable against a running flow; the page, E2E script, contract test, and docs are parallelizable files.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: different files, no dependencies
- **[Story]**: user story the task belongs to (Setup/Foundational/Polish carry no label)
- Exact file paths in every description

---

## Phase 1: Setup

**Purpose**: Verify the surfaces this feature builds on (no scaffolding — all libs/routes are new files created in their phases).

- [X] T001 Verify the anchors: `ai-chat-landing/lib/auth/guard.ts` (`requireIdentity()` — the spec-050 seam, `GuardResult` shape), the registry file `~/.config/agentic-rag-mcp/remote-clients.toml` (current two entries), `~/.hermes/config.yaml` + `~/.hermes/profiles/*/config.yaml` (`mcp_servers` blocks), and the DEPLOY.md registration section (the gateway block + `hermes gateway restart -y --detach`); confirm no `app/fleet/` or `lib/fleet/` exists yet

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The trust gate (US3's substance, FR-002) and the verbatim-snippet parser (FR-003) — every route and the page route through both. Test-first.

### Tests first

- [X] T002 [P] Write `ai-chat-landing/lib/auth/operators.test.ts` (fails until T003): allow-list hit → `isOperator` true; miss → false; **empty/unset `OPERATOR_EMAILS` = deny-all** (fail-closed — `data-model.md` `Operator allow-list.default`); whitespace/comma trimming; case normalization on comparison
- [X] T003 Implement `ai-chat-landing/lib/auth/operators.ts`: `isOperator(identity) → boolean` — reads `OPERATOR_EMAILS` (comma-separated) at call time (never cached across env changes), exact-match against `identity.email`; empty = deny-all; make T002 pass
- [X] T004 [P] Write `ai-chat-landing/lib/fleet/snippet.test.ts` (fails until T005): the installer's **verbatim** printed output (toml block + surrounding handoff-warning prose) parses to `{name, ip, bridgeUrl}` (`data-model.md` `Registration snippet.name/ip/bridgeUrl`); grammar violation → `snippet_invalid` naming the line; unknown key → `extra_fields_refused`; bridge host ≠ origin IP → `snippet_mismatch` (`data-model.md` `Registration snippet.rejection`); empty/garbage → refused; no toml dependency (fixed-shape parser)
- [X] T005 Implement `ai-chat-landing/lib/fleet/snippet.ts`: `parseSnippet(text) → ParsedSnippet | SnippetError` per contracts/fleet-registration-api.md — line-regex extraction of the `[clients."<ip>"]` block tolerating surrounding prose; validates name grammar `^[a-z0-9-]+$`, IPv4 literal, `http://<ip>:18800/sse` (the installer's **verbatim IP form** — the writer normalizes to hostname per the 2026-12-02 amendment) cross-checked against the IP, extra-keys refusal; make T004 pass

**Checkpoint**: gate + parser ready (both deny-by-default). No story routes exist yet.

---

## Phase 3: User Story 1 — One-paste registration (Priority: P1) 🎯 MVP

**Goal**: Operator pastes a fresh client's installer snippet → validate → probe both bridges → atomic locked writes (registry + gateway configs) → gateway restart → re-verify → six-step checklist all-✓ → the client's next chat routes to it.

**Independent Test**: quickstart §Validate live drill 2–3: paste fresh snippet → checklist all-✓ < 30 s (SC-002) → a real chat from that machine → audit row `target: <name>` (SC-005, the completion record).

### Tests for User Story 1 (write first)

- [X] T006 [P] Write `ai-chat-landing/lib/fleet/writer.test.ts` (fails until T008) — tmp-dir fixtures: insert a new block **preserving existing entries + comments byte-for-byte**; idempotent resubmit → `already_current`, file untouched (FR-006/SC-006); same-IP different-name → conflict refused **before write**; two concurrent writers → serialized by the lockfile, both consistent (spec edge case); simulated crash mid-write → no half file (temp+rename atomicity — R4); gateway write touches **every** `~/.hermes/profiles/*/config.yaml` (multi-profile fixture)
- [X] T007 [P] Write `ai-chat-landing/app/api/fleet/registration/route.test.ts` (fails until T009–T010) — the **full R5 refusal matrix** (research.md §R5, `data-model.md` `RegistrationResult`): 401 anonymous, 403 non-operator, 400 `snippet_invalid`/`extra_fields_refused`/`snippet_mismatch`, 409 `conflict` naming both, 502 `bridge_unreachable` naming bridge+recovery — **all refuse before any write** (SC-003); write-path partials: 500 `registry_write_failed` (nothing written — atomic), 500 `gateway_write_failed` (registry written — reported), restart-failed and verify-failed checklist rows with the manual command; `ok` true only on all-six-pass; steps after a fail are `skipped`; 200 `already_current` on idempotent resubmit

### Implementation for User Story 1

- [X] T008 [US1] Implement `ai-chat-landing/lib/fleet/writer.ts`: the locked atomic writer per R4 — a zero-dep lockfile (create-with-O_EXCL + pid + staleness handling; note the trade-off vs `proper-lockfile` in a comment per plan's Constitution III flag) serializing the registry read-modify-write (minimal line-based toml edit preserving untouched bytes, temp+rename); **hostname-form bridge URLs** (2026-12-02 amendment, owner decision "A" — DHCP mobility): derive the FQDN from the snippet's machine `name` by forward resolution (`dns.lookup`), verify the round-trip against the snippet's origin IP, and emit `http://<fqdn>:18800/sse` in the registry entry + gateway blocks — **never rDNS** (the fleet VLAN's reverse records are stale: `10.161.92.32` → `A401-6190`, verified 2026-12-02); on round-trip failure, write the IP form and report the limitation in the checklist; the gateway edit (`WindowsMCP-<name>` + `OfficeMCP-<name>` with canonical Host headers, hostname URLs, in `~/.hermes/config.yaml` + every profile config); `hermes gateway restart -y --detach` via `child_process` (30 s bound, captured output, non-zero → honest failure); the re-verify read-back; make T006 pass
- [X] T009 [US1] Implement `ai-chat-landing/lib/fleet/probe.ts`: bridge reachability (TCP connect + canonical-Host HTTP probe for `:18800` and `:18888`, bounded seconds) — the pre-commit gate (FR-004) with the named-bridge + client-side-recovery refusal shape
- [X] T010 [US1] Implement `ai-chat-landing/app/api/fleet/registration/route.ts` (`GET` + `POST`): `requireIdentity()` → `isOperator()` gate → `parseSnippet` → probe → writer pipeline → the six-step `RegistrationResult` checklist response per contracts/fleet-registration-api.md (every refusal class + partial from the R5 matrix); audit row append (`operation: fleet-registration`, `actor` = the identity email, machine, outcome — FR-008); make T007 pass

**Checkpoint**: US1 functional end-to-end at the API level — the R5 matrix is fully pinned; registration works against tmp fixtures.

---

## Phase 4: User Story 2 — Honest refusals at the UI (Priority: P2)

**Goal**: The operator *sees* every refusal class with its reason and recovery — the checklist renders, partials name what wrote.

**Independent Test**: quickstart refusal drills — each class live against the page: extra field, bad name, mismatched URL, stopped client (unreachable bridge), conflicting name — all refuse before write with the class + recovery shown.

### Implementation for User Story 2

- [X] T011 [US2] Implement `ai-chat-landing/app/fleet/registration/page.tsx`: the operator page — paste field + submit → the six-step checklist rendering (`pass`/`fail`/`skipped` + reason + recovery action), the fleet list (from `GET`) with per-machine state; refusal classes render as the named error cards (SC-003's "specific reason and recovery action in the response" made visible); extend `route.test.ts` with a render-level assertion (page shell refuses before client JS for non-operators)

**Checkpoint**: US1+US2 — the operator-facing flow is complete; every failure is named and actionable on screen.

---

## Phase 5: User Story 3 — Trust gate surfaces (Priority: P3)

**Goal**: Anonymous → sign-in redirect; non-operator → refusal card + 403 on direct API calls; operator identity on every audit row.

**Independent Test**: quickstart drill 1 — anonymous (redirect), a real non-operator account (card + API 403), the operator account (page renders); the audit rows carry the operator email.

### Implementation for User Story 3

- [X] T012 [US3] Extend `ai-chat-landing/app/fleet/registration/page.tsx` + `route.test.ts` with the gate assertions: server-side shell refusal for anonymous (sign-in redirect) and non-operator (role-refusal card) — the page render is gated where the API already is (FR-002's "page + API alike"); direct API-call 403 already pinned in T007 — this task closes the page side and re-runs the matrix

**Checkpoint**: The gate is uniform across page + API; the trust decision (FR-002) is enforced server-side everywhere.

---

## Phase 6: User Story 4 — Disable/remove lifecycle (Priority: P4)

**Goal**: Disable (registry `enabled=false`, local fallback next tool call), re-enable, remove — all gated, audited, honest.

**Independent Test**: quickstart drill 6 — disable → a chat from that machine executes locally → re-enable → routing resumes → remove + re-register round-trip; audit rows for each action.

### Implementation for User Story 4

- [X] T013 [US4] Implement `ai-chat-landing/app/api/fleet/registration/[ip]/route.ts` (`PATCH` enable/disable, `DELETE` remove): same gate; the writer's block-update/remove under the same lock; disable preserves spec-053 local-fallback semantics (no restarts — registry read-per-call is the existing behavior); audit rows (`fleet-disable`/`fleet-remove`); extend `route.test.ts` with the lifecycle tests + 404 unknown-IP refusal

**Checkpoint**: All four stories complete — register, refuse, gate, decommission; the fleet is manageable through the page.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T014 [P] Write the cross-language contract `tests/contract/test_fleet_registration_contract.py`: fixture registry files in the **TS writer's byte-shape** (hostname-form bridge URLs per the 2026-12-02 amendment, from `writer.test.ts` fixtures or a checked-in sample) → `load_registry` + `resolve_target` resolve them to `remote <name>` — both the IP-key fast path and (with a monkeypatched resolver) the spec-053 hostname fallback for a moved IP; an extra-field entry → the reader refuses (reader semantics unchanged); disabled entry → local fallback; registry file with comments → comments preserved by the reader's tolerance
- [X] T015 [P] Write the CDP E2E `ai-chat-landing/scripts/fleet-registration-check.mjs` per quickstart §Validate: gate drill (anonymous redirect / non-operator card+403 / operator page), register fresh client < 30 s (SC-002), the completion record (a real chat from the client → audit `target: <name>` — SC-005), idempotency ×3 (SC-006), each refusal class live, lifecycle disable/re-enable/remove, audit rows carry the operator email — owner-gated live mode
- [X] T016 [P] Docs: DEPLOY.md registration section gains the flow pointer (the page is the primary path; the manual edit remains the degraded path); AGENTS.md gains the spec-057 blurb (gate, snippet parser, locked writer, checklist response, audit stream, tests/E2E); `ai-chat-landing/AGENTS.md` notes the new routes/lib
- [X] T017 Run the deterministic batteries: `cd ai-chat-landing && pnpm vitest run lib/fleet lib/auth app/api/fleet/registration` green + full `pnpm test && pnpm typecheck && pnpm lint` green + `.venv/bin/python -m pytest tests/contract/test_fleet_registration_contract.py -q` green + full `pytest tests/unit tests/contract -q` green; **no Dify publish** (no DSL change — the flow is Chat-UI-side only); the sidecar carries **one redeploy** for the spec-053 resolver amendment (already applied with this task list — the hostname fallback in `remote_clients.py`; 057's own scope touches no `src/agentic_rag_mcp` file)
- [ ] T018 Run the quickstart.md live drills (owner-gated): gate ×3 accounts, register the fresh client, the completion-record chat, idempotency ×3, refusal classes, lifecycle; record results

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (T001)**: read-only verification — first
- **Foundational (T002–T005)**: T002∥T004 (different test files), then T003/T005 (implementations, parallel to their sibling tests); **blocks all stories** (every route flows through gate + parser)
- **US1 (T006–T010)**: tests first (T006∥T007), then T008 → T009 → T010 (writer → probe → route; the route composes the first two)
- **US2 (T011)**: after T010 (the page renders the route's responses)
- **US3 (T012)**: after T011 (the page shell exists to gate)
- **US4 (T013)**: after T008 (reuses the locked writer); can follow T010 directly if sequenced tight
- **Polish (T014–T018)**: T014∥T015∥T016 parallel; T017 after all code; T018 owner-gated last

### Within Each User Story

- Tests fail before implementations (T002→T003, T004→T005, T006→T008, T007→T010)
- Writer before probe before route (T008 → T009 → T010 — the route composes both)

### Parallel Opportunities

- T002 ∥ T004 (gate vs parser tests — different files)
- T003 ∥ T005 (implementations)
- T006 ∥ T007 (writer vs route tests)
- T014 ∥ T015 ∥ T016 (contract test vs E2E script vs docs)

---

## Parallel Example: Foundational + US1

```bash
# Foundational tests (parallel, different files):
Task: "operators.test.ts in ai-chat-landing/lib/auth/operators.test.ts"      # T002
Task: "snippet.test.ts in ai-chat-landing/lib/fleet/snippet.test.ts"        # T004
# Then implementations (parallel):
Task: "operators.ts in ai-chat-landing/lib/auth/operators.ts"               # T003
Task: "snippet.ts in ai-chat-landing/lib/fleet/snippet.ts"                 # T005
# US1 tests (parallel):
Task: "writer.test.ts in ai-chat-landing/lib/fleet/writer.test.ts"          # T006
Task: "route.test.ts in ai-chat-landing/app/api/fleet/registration/route.test.ts"  # T007
```

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. T001 verify → 2. Foundational (gate + parser, tests-first) → 3. US1 (writer + probe + route, tests-first) → 4. **STOP and VALIDATE**: `pnpm vitest run lib/fleet lib/auth app/api/fleet/registration` — the R5 matrix green against tmp fixtures → the flow is usable by API (curl) even before the page

### Incremental Delivery

1. Setup + Foundational → the gate and parser deny-by-default (safe to merge)
2. + US1 → MVP: one-paste registration via the API
3. + US2 → the page: checklist + named refusal cards
4. + US3 → gate uniform on the page shell
5. + US4 → lifecycle; Polish → contract test + E2E + docs + batteries
6. T018 (owner-gated) closes acceptance

---

## Notes

- [P] tasks = different files, no dependencies
- The R5 matrix (research.md) is the binding error-handling contract — every matrix row is pinned by a named test (T007/T011)
- No Dify DSL change and no sidecar change in this feature — the writer is Next-host-side; the sidecar's resolver is pinned by T014 (reader semantics unchanged)
- The zero-dep lockfile decision (vs `proper-lockfile`) is made at T008 with the trade-off noted in code — Constitution III
- Live drills (T018) need the operator account + a fresh client machine — owner-gated

---

## Phase 8: Convergence

*Converge 2026-12-03 (after an interrupted `/speckit.implement` run). Phase 1 anchors verified read-only (registry, `~/.hermes/config.yaml` + 3 profiles, DEPLOY.md registration section, `guard.ts` seam); Phase 2's gate + parser exist and are green (`operators.ts`/`snippet.ts` + tests, 367/367 with the full frontend suite). Everything from T006 onward has no code behind it; the parser itself is partial against the contract's typed-refusal shape. Existing task checkboxes stay as written — the tasks below complete them (append-only: nothing above is renumbered or rewritten).*

- [X] T019 Extend `ai-chat-landing/lib/fleet/snippet.ts` (+ `snippet.test.ts`) to the contract's typed refusal shape: `parseSnippet(text) → ParsedSnippet | SnippetError` where `SnippetError` carries the named class — `snippet_invalid` (grammar/shape, naming the offending line), `extra_fields_refused` (unknown key, named), `snippet_mismatch` (bridge URL host ≠ origin IP) — per data-model `Registration snippet.rejection`, and add the missing `name` ≤63-char rule (FR-003) (partial; completes T004/T005 — the current implementation collapses every class to `null`, which T022's route cannot map to the 400/409/502 response classes)
- [X] T020 Implement `ai-chat-landing/lib/fleet/writer.ts` (writing `lib/fleet/writer.test.ts` first) — the locked atomic registry/gateway writer per plan R4: zero-dep lockfile (create-with-O_EXCL + pid + staleness; trade-off vs `proper-lockfile` noted in a comment — Constitution III), serialized read-modify-write preserving untouched bytes/comments, temp+rename atomicity, hostname-form bridge URLs derived from the snippet `name` by forward resolution with round-trip verification against the origin IP (never rDNS — fleet VLAN reverse records are stale), IP-form fallback reported in the checklist, idempotent resubmit → `already_current` file-untouched, same-IP different-name → conflict refused before write, gateway edits touch `~/.hermes/config.yaml` + every `~/.hermes/profiles/*/config.yaml` (FR-005, FR-006, SC-006) (missing; completes T006/T008)
- [X] T021 Implement `ai-chat-landing/lib/fleet/probe.ts` — bridge reachability pre-commit gate: TCP connect + canonical-Host HTTP probe of the client's `:18800` (WindowsMCP) and `:18888` (OfficeMCP) bridges, bounded seconds, refusal naming the bridge/port and the exact client-side recovery (FR-004, US2/AC2) (missing; completes T009)
- [X] T022 Implement `ai-chat-landing/app/api/fleet/registration/route.ts` (writing `route.test.ts` first) — GET (operator-gated fleet list from the registry: 200 `{clients:[…]}` / 401 `signin_required` / 403 `role_required`) + POST (gate → T019 parser → T021 probe → T020 writer → `hermes gateway restart -y --detach` 30 s bound → re-verify → six-step `RegistrationResult` checklist, fixed order validate → probe → registry_write → gateway_write → restart → verify, `ok` true only on all-pass, steps after a fail `skipped`, every failure class from the R5 matrix with its recovery, audit-row append `operation: fleet-registration` with the operator email), per contracts/fleet-registration-api.md (FR-001, FR-002 API-side, FR-007, FR-008, SC-003) (missing; completes T007/T010)
- [X] T023 Write `tests/contract/test_fleet_registration_contract.py` — fixture registry files in the TS writer's byte-shape (hostname-form bridge URLs) → `load_registry` + `resolve_target` resolve to `remote <name>` (IP-key fast path + monkeypatched spec-053 hostname fallback for a moved IP); extra-field entry → reader refuses; disabled entry → local fallback; comments preserved — pinning writer↔resolver agreement so the TS writer never breaks the Python reader (Constitution I, contract invariant; completes T014)
- [X] T024 Implement `ai-chat-landing/app/fleet/registration/page.tsx` — the operator page: paste field + submit → checklist rendering (`pass`/`fail`/`skipped` + reason + recovery action as named refusal cards), fleet list with per-machine state and disable/remove actions, and the server-side shell gate (anonymous → sign-in redirect, non-operator → role-refusal card — the page refuses before any client JS, FR-002's "page + API alike"); extend `route.test.ts` with the render-level gate assertions (FR-001, FR-002 page-side, US2/AC, US3/AC1-2) (missing; completes T011/T012)
- [X] T025 Implement `ai-chat-landing/app/api/fleet/registration/[ip]/route.ts` — PATCH `{enabled: boolean}` (disable/re-enable preserving spec-053 local-fallback semantics, no restarts) + DELETE (remove), both under the same identity gate and lockfile, audit rows `fleet-disable`/`fleet-remove`, 404 for an unregistered IP (FR-009, US4/AC1-2) (missing; completes T013)
- [X] T026 Write `ai-chat-landing/scripts/fleet-registration-check.mjs` — the owner-gated CDP E2E per quickstart §Validate: gate drill (anonymous redirect / non-operator card+403 / operator page), register a fresh client < 30 s (SC-002), the completion record (a real chat from the client → audit row `target: <name>`, SC-005), idempotency × 3 (SC-006), each refusal class live, lifecycle disable/re-enable/remove, audit rows carry the operator email (missing; completes T015/T018)
- [X] T027 Docs: DEPLOY.md registration section gains the flow pointer (the page as the primary path, the manual edit remains the degraded path), the root AGENTS.md gains the spec-057 blurb (gate, parser, locked writer, checklist response, audit stream, tests/E2E), `ai-chat-landing/AGENTS.md` notes the new routes/lib; then run the deterministic batteries (`pnpm test && pnpm typecheck && pnpm lint` in `ai-chat-landing/`, full `pytest tests/unit tests/contract -q`) — no Dify publish (no DSL change) (plan docs decision; completes T016/T017)

---

## Phase 9: Convergence

*Converge 2026-12-03 (second pass, after Phase 8's `/speckit.implement`). All Phase 8 code is in and green (397 frontend / 1,643 Python). Three residual gaps: the R5 sanitization constraint is violated by the write-path refusal reasons (raw `err.message` + config paths reach the response), and two data-model rows misquote their canonical sources. T018 (owner-gated live drills) stays open as written — not re-appended. Append-only: nothing above is renumbered or rewritten.*

- [X] T028 Sanitize the refusal/partial `reason` fields in `ai-chat-landing/app/api/fleet/registration/route.ts` + `app/api/fleet/registration/[ip]/route.ts` + `lib/fleet/writer.ts` per plan.md error-handling design + data-model `RegistrationResult.steps[].reason` ("sanitized — no OS paths") + R5 ("the OS error class, no path/secret detail"): map errno → a short error class (`EACCES`→"permission denied", `ENOENT`→"missing parent directory", `EEXIST`→"lock contention", …), never echo raw `err.message` or the gateway config file path into any response `reason` (machine names, IPs, bridge ports stay — R5 names those); extend `route.test.ts`/`writer.test.ts` with an assertion that no refusal reason contains a `/`-bearing absolute path (contradicts; currently `route.ts:74,151,241`, `writer.ts:354,369,420`, `[ip]/route.ts:48,75`)
- [X] T029 Amend `specs/057-operator-fleet-registration/data-model.md:11` (`Registration snippet.name` rules) to the registry reader's actual name grammar — `^[a-z0-9][a-z0-9-]{1,40}$`, 2–41 chars, no leading dash — citing `src/agentic_rag_mcp/remote_clients.py:36` (`_NAME_RE`) as canonical; the current `^[a-z0-9-]+$`; ≤63 misquote would let a future implementer write a registry entry the Python reader refuses (the TS parser/writer already enforce the stricter real grammar — the doc is what lags) (contradicts; doc amendment)
- [X] T030 Amend `specs/057-operator-fleet-registration/data-model.md:42` (`RegistrationResult.mode` enum) to `registered | already_current | refused | partial` — the contract's 200-with-failed-step rows (contracts/fleet-registration-api.md:29) and the implementation both produce `mode: "partial"` for restart/verify partials; the enum row is the only artifact that omits it (partial; doc amendment)

---

## Phase 10: Convergence

*Converge 2026-12-03 (third pass, after Phase 9's `/speckit.implement`). All implementation is done and green (398 frontend / 1,643 Python batteries this session; the T028 sanitization + T029/T030 doc amendments landed). Three residual doc-level gaps: the contract's partials row never names the `mode` value the data-model now cites it for (F1), and two spec-internal wording drifts (F2/F3) surfaced by the analyze pass. T018 stays open as written — owner-gated acceptance. Append-only: nothing above is renumbered or rewritten.*

- [X] T031 Amend `specs/057-operator-fleet-registration/contracts/fleet-registration-api.md:29` (the write-path partials bullet) to name the mode value the row already implies: `200-with-failed-step restart: failed / verify: failed (steps[] shows which; ok: false, mode: "partial")` — closing the traceability chain opened by T030 (data-model.md:42 cites exactly this contract row for the `partial` enum value; the implementation emits it and `route.test.ts` pins the partials, so the contract is the only artifact lagging) (partial; doc amendment)
- [X] T032 Align two spec-internal wordings in `specs/057-operator-fleet-registration/spec.md`: reword US4 (:58) from "falls back to local **immediately**" to "on the **next tool call**" (matching the spec's own :76 edge case, data-model.md:64, and the implemented read-per-call semantics), and reframe SC-001 (:98) from the post-launch reading "100% of freshly installed clients" to acceptance-drill framing ("every acceptance drill (T018): one operator paste → checklist all-✓, zero manual config edits, zero manual gateway restarts") so the criterion is buildable-gated rather than a business KPI (contradicts + underspecified, LOW; spec wording only — no behavior change, no code touched)
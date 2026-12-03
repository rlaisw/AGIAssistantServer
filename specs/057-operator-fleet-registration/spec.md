# Feature Specification: Operator fleet registration flow (spec 057)

**Feature Branch**: `057-operator-fleet-registration`

**Created**: 2026-12-02

**Status**: Draft

**Input**: Owner request: "add 057-operator-fleet-registration flow" — the operator-authenticated registration automation scoped in the testuser1/test-1234 scenario review (2026-12-02): a Chat UI surface where an **operator** pastes a client installer's printed registration snippet; the server validates, writes the routing registry + gateway configs, restarts the gateway, auto-verifies, and audits — replacing the manual two-file-edit loop that caused the bill.test/NMGL-6130 incident ("installed but never registered" → every chat from that machine executed on the service host).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Operator registers a freshly installed client with one paste (Priority: P1)

A user (testuser1) has run the AGI client installer on their machine (`test-1234`) — it printed a registration snippet (machine name, origin IP, bridge URL). The user sends that snippet to the operator by any means. The operator — signed in to the Chat UI with their organizational account — opens the **Fleet Registration** page, pastes the snippet, and submits. The server validates the snippet (format, machine-name grammar, no extra fields), probes the client's bridges before committing, then writes the routing registry entry and the gateway registrations, restarts the gateway, re-verifies, and shows the operator a step-by-step result checklist. From that moment, every chat from `test-1234` routes its desktop actions to that machine (`target: test-1234`), and the next desktop action from testuser1 opens on their screen.

**Why this priority**: This is the core automation — it replaces the manual loop (two hand-edited config files + gateway restart + eyeball audit) that is today's friction and was the incident's root cause.

**Independent Test**: On a freshly installed (but unregistered) client, take the installer's printed snippet → operator pastes it on the page → the checklist shows every step ✓ → from that client, ask "open excel" → the answer's audit row carries `target: test-1234` and the window opens on that machine's screen.

**Acceptance Scenarios**:

1. **Given** an operator signed in to the Chat UI, **When** they open the Fleet Registration page, **Then** it renders with one snippet input and a submit action (and its access is enforced — see Story 3).
2. **Given** a pasted snippet matching a freshly installed client whose bridges answer, **When** the operator submits, **Then** the server validates, probes, writes, restarts, re-verifies, and returns a checklist with every step passing.
3. **Given** a completed registration, **When** the target machine's user next asks a desktop question, **Then** the action routes to their machine (audit `target: <name>`), not the service host.
4. **Given** a completed registration, **When** the operator re-submits the same snippet, **Then** the flow is idempotent — no duplicate entries, no gateway breakage, an honest "already current" result.

### User Story 2 - Refusal and honest failure states (Priority: P2)

The page never silently does the wrong thing. An invalid snippet (bad grammar, extra fields, wrong shape) is refused with the specific reason. A snippet whose client bridges do **not** answer (service down, wrong IP, firewall) is refused before anything is written, naming the unreachable bridge — and the failure text tells the operator what to do (the exact client-side recovery). A gateway restart failure names the step and reports the registry write status honestly (written but gateway not restarted — with the manual command). Nothing is ever half-claimed.

**Why this priority**: The stack's honesty law (Constitution IV) applied to a write path — the manual loop's worst failure mode is a silently broken config; this flow must make that impossible.

**Independent Test**: For each failure class — malformed snippet, unreachable bridge, gateway restart failure — submit and confirm the refusal names the class, writes nothing (or reports exactly what it did write), and includes the recovery action.

**Acceptance Scenarios**:

1. **Given** a snippet with an extra field (e.g. anything resembling a credential), **When** submitted, **Then** refused, reason "extra fields are refused, never ignored" (the registry's own rule), nothing written.
2. **Given** a snippet whose bridges don't answer, **When** submitted, **Then** refused before any write, reason naming the bridge/port and the client-side recovery.
3. **Given** a write that succeeded but a restart that failed, **When** reported, **Then** the checklist shows the registry step ✓ and the restart step ✗ with the exact manual command — never a blanket success.

### User Story 3 - The trust gate: operators only (Priority: P3)

A signed-in but non-operator user (testuser1, billy.test — any normal account) who navigates to the Fleet Registration page is refused: the page is for the operator role only. The enforcement is server-side (the page and its API both check the signed-in identity against the operator allow-list — not a hidden UI link). Anonymous visitors are redirected to sign in. The operator identity that performs each registration is recorded.

**Why this priority**: Registration is the trust decision (it grants a machine's desktop to fleet routing); the automation must not turn it into self-service. This is the gate the whole design stands on.

**Independent Test**: With a non-operator account, attempt both the page and a direct API call → both refused with the same role error; with the operator account → both succeed; the audit row of a completed registration names the operator.

**Acceptance Scenarios**:

1. **Given** an anonymous visitor, **When** opening the registration page, **Then** redirected to sign in.
2. **Given** a signed-in non-operator, **When** opening the page or calling its API directly, **Then** both refuse with a role error (server-side check — the UI hiding is not the enforcement).
3. **Given** a completed registration, **When** reviewing the audit, **Then** the row names the acting operator identity.

### User Story 4 - Decommissioning and disable (Priority: P4)

An operator can reverse a registration: disable a client (routing falls back to local on the **next tool call** — the registry's existing `enabled`/read-per-call semantics) or remove it. The same trust gate and honesty rules apply, and the action is audited. This keeps the fleet manageable as machines retire — without it, the flow is one-way and the registry rots.

**Why this priority**: Completing the lifecycle; lower urgency than registering (the fleet is growing now, not shrinking), but the flow is incomplete without the reverse path.

**Independent Test**: Register a client, disable it via the page → a chat from that machine falls back to local (unchanged audit behavior) → the disable is audited with the operator identity.

**Acceptance Scenarios**:

1. **Given** a registered client, **When** the operator disables it on the page, **Then** the registry entry is disabled, the next chat from that machine executes locally (the designed fallback), and an audit row records the disable.
2. **Given** a disabled client, **When** the operator re-enables it, **Then** routing resumes to that machine.

### Edge Cases

- The same machine registered twice (re-install printed a new snippet with the same IP) → idempotent update, no duplicate entry.
- The origin IP in the snippet is already registered to a **different** machine name → refused as a conflict naming both — never a silent overwrite.
- The snippet's machine name violates the name grammar (the registry reader's `[a-z0-9][a-z0-9-]{1,40}` — see data-model `Registration snippet.name`) → refused before any write.
- The gateway restart takes longer than the request → the flow reports the restart as in-progress/failed per its real outcome; no fabricated completion (the same restore-status honesty pattern as mcp-action).
- Two operators register two different machines concurrently → both succeed; registry writes are serialized (the registry file is read per call today — the writer must not interleave).
- A client is registered while its user is mid-chat → the next **tool call** picks up the routing (registry read-per-call is the existing behavior); no session restart needed.
- The operator pastes a snippet from a different fleet/installation (wrong URL shape) → refused by validation (bridge URL grammar).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The Chat UI MUST provide a Fleet Registration page, reachable in the operator UI, with a single paste field for the client registration snippet and a submit action.
- **FR-002**: Access to the page AND its registration API MUST be restricted server-side to signed-in identities on the operator allow-list; non-operators and anonymous users are refused (page + API alike).
- **FR-003**: On submit, the server MUST validate the snippet before any write: machine name grammar (the registry reader's `[a-z0-9][a-z0-9-]{1,40}`, per data-model `Registration snippet.name`), a valid origin IP, a bridge URL of the expected shape, no extra fields (extra fields refused, never ignored), no conflicting existing registration for that IP.
- **FR-004**: The server MUST probe the client's WindowsMCP and OfficeMCP bridges before committing; unreachable bridges abort the registration before any write, with the named bridge and the client-side recovery in the refusal.
- **FR-005**: A validated registration MUST atomically write the routing registry entry and the gateway registrations (per the deployment runbook's registration section), then restart the gateway, then re-verify (registry reload + bridges answering), returning a per-step checklist. *(Amendment 2026-12-02, owner decision "A" — DHCP mobility): the bridge URLs the writer emits MUST be DNS-hostname form (`http://<fqdn>:18800/sse`), derived from the snippet's machine `name` by forward resolution and verified to round-trip to the snippet's origin IP; IP-form URLs are written only when the round-trip fails, with the checklist reporting that registration honestly (DHCP mobility limited). The registry key stays the origin IP (the fast match path). The gateway `mcp_servers` URLs likewise take the hostname form. Never rDNS: reverse records for the fleet VLAN are stale/wrong (verified live 2026-12-02 — `10.161.92.32` rDNS returns `A401-6190`, not `nmgl-6130`); the machine name is authoritative.*
- **FR-006**: The flow MUST be idempotent: re-submitting a current registration changes nothing and reports "already current"; a changed machine name at the same IP is refused as a conflict (never a silent overwrite).
- **FR-007**: Every failure state (invalid snippet, unreachable bridge, write failure, restart failure) MUST be reported honestly with the specific failed step and its recovery action; partial completion is reported as partial (e.g. registry written but gateway not restarted), never as success.
- **FR-008**: Every registration, disable, removal, and refusal-with-write-attempt MUST write an audit row recording the acting operator identity, the machine, and the outcome.
- **FR-009**: The flow MUST also support disable and removal of a registered client (operator-gated, same page), preserving the registry's existing local-fallback semantics for disabled entries.
- **FR-010**: The registration snippet format MUST be produced by the existing client installer's printed output (no separate tool for the user) and MUST be safe to transit via chat/email (no credentials, no secrets — by the installer's existing construction).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Every acceptance drill (T018): a freshly installed client is fully registered (checklist all-✓) via one operator paste, with zero manual config-file edits and zero manual gateway restarts.
- **SC-002**: An end-to-end registration (paste → checklist complete) completes in under 30 seconds when the client is online and healthy.
- **SC-003**: 100% of the refusal classes (malformed snippet, extra fields, name-grammar violation, unreachable bridge, conflicting IP, non-operator access) refuse **before any write** (or report the partial state exactly), with the specific reason and recovery action in the response.
- **SC-004**: Zero credential material enters any snippet, page, or audit row (verified by inspection/tests).
- **SC-005**: A registered machine's next desktop action routes to it (audit `target: <machine-name>`) — the completion record — in 100% of post-registration acceptance runs.
- **SC-006**: Registration idempotency: 3 consecutive re-submits of the same snippet produce no duplicate entries and report "already current".

## Key Entities *(include if feature involves data)*

- **Registration snippet**: what the installer prints — machine name, origin IP, bridge URL; credential-free by construction; the only client-side input to this flow.
- **Operator allow-list**: the server-side list of identities permitted to register/disable/remove; a deployment configuration, not user-editable.
- **Routing registry entry**: the per-machine routing record (origin IP → name, bridge URL, enabled) — the spec-053 registry, now written by this flow instead of by hand.
- **Gateway registration**: the per-machine MCP-server entries the gateway needs for the agent lanes — written by this flow alongside the registry entry.
- **Registration audit row**: the record of who (operator identity) registered/disabled/removed which machine when, with the outcome.
- **Registration checklist**: the per-step result returned to the operator (validate → probe → registry write → gateway write → restart → re-verify), each step pass/fail with its reason.

## Assumptions

- The operator performs this in the Chat UI on the service host's deployment (where the registry + gateway configs live); the flow runs server-side on that host.
- The operator identity set is small and configured by the owner (an allow-list in deployment config — not self-service, not dynamic).
- The snippet format is exactly what the installer prints today (spec 054) — possibly with a light wrapper for safe transit; no client-side changes are required for v1.
- *(Amendment 2026-12-02)* The installer's printed `bridge_url` keeps its IP form (no client change); the flow's writer derives the DNS-hostname form server-side from the snippet's machine `name` (forward-resolved, round-trip verified against the snippet IP — never rDNS, which is stale on the fleet VLAN). Combined with the spec-053 resolver hostname fallback (same date), a DHCP address change no longer breaks either connections (hostname URLs) or routing (fallback matching).
- The gateway restart is acceptable within the registration request (it is brief; agent lanes reconnect) — same manual step this automates.
- The existing registry's read-per-call semantics are preserved: a disable/remove takes effect on the next tool call; no sidecar restart.
- The manual registration path (documented in the deployment runbook) remains valid as the degraded path.
- Out of scope (v1): user self-service registration, automatic snippet transit (the user still pastes into chat/email to reach the operator), multi-tenant/multi-deployment registries, and any change to the client installer.

## Dependencies & Notes

- Depends on spec 050 (Entra sign-in + `requireIdentity()` — the operator gate is exactly its "Phase 2 seam").
- Depends on spec 053 (the registry semantics: read-per-call, local fallback, extra-field refusal, `registry-change` audit) and spec 054 (the installer's printed snippet).
- The gateway config files and restart command are documented in the deployment runbook's registration section — this flow automates that section, it does not redefine it.
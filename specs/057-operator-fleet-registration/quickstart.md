# Quickstart: Operator fleet registration flow (spec 057)

**Spec**: [spec.md](spec.md) | **Contract**: [contracts/fleet-registration-api.md](contracts/fleet-registration-api.md)

## Prerequisites

- The Chat UI running (dev or production) on the service host; spec-050 Entra sign-in configured.
- `OPERATOR_EMAILS` env set on the host (your operator email; **unset = deny-all** — the gate fails closed).
- A **freshly installed but unregistered** client for the live drill (the installer printed its snippet; the machine online).
- Chrome CDP `:9240` for the acceptance script.

## Validate (deterministic, host)

```bash
cd ai-chat-landing
pnpm vitest run lib/fleet/snippet.test.ts lib/fleet/writer.test.ts lib/auth/operators.test.ts app/api/fleet/registration
# or the whole battery:
pnpm test && pnpm typecheck && pnpm lint
```

```bash
# the cross-language contract: the TS-written registry file is read correctly by the sidecar's Python resolver
.venv/bin/python -m pytest tests/contract/test_fleet_registration_contract.py -q
```

## Validate (live, owner-gated — the E2E)

1. **Trust gate**: CDP-run `scripts/fleet-registration-check.mjs` (or by hand):
   - anonymous → the page redirects to sign-in;
   - a signed-in **non-operator** account → the role-refusal card (and the API direct-call → 403);
   - the operator account → the page renders with the paste field.
2. **Register**: from the fresh client, copy the installer's printed snippet (it printed at install time; re-running the installer prints it again — idempotent). Operator pastes → submit → **every checklist step ✓** in under 30 s (SC-002).
3. **Completion record** (SC-005): from that client's browser, ask the assistant "open excel" → the window opens **on that machine** and the audit row carries `target: <name>` (`fronted: true`).
4. **Idempotency** (SC-006): paste the same snippet twice more → `already_current`, no duplicates, no restart churn.
5. **Refusals** (SC-003): one live case per class — extra field, bad name, mismatched URL, unreachable bridge (stop the client's service), conflicting name at the same IP → each refuses **before any write**, names the class + recovery.
6. **Lifecycle**: disable the entry → a chat from that machine executes locally (the designed fallback) → re-enable → routing resumes → (owner-gated) remove + re-register round-trip.
7. **Audit**: the audit stream carries the rows with your operator email as actor.

## Automated gates summary

| Gate | Command | Expected |
|---|---|---|
| Parser/writer/gate/routes units | `pnpm vitest run lib/fleet lib/auth app/api/fleet/registration` | all pass (incl. the R5 refusal matrix) |
| Registry writer↔resolver contract | `pytest tests/contract/test_fleet_registration_contract.py -q` | TS-written file resolves correctly in Python |
| Full batteries | `pnpm test && pnpm typecheck && pnpm lint`; `pytest tests/unit tests/contract -q` | green |
| E2E acceptance | `node scripts/fleet-registration-check.mjs` (owner-gated) | gate ×2 ✓, register ✓ <30 s, completion row `target: <name>`, idempotency ×3, refusal classes, lifecycle |
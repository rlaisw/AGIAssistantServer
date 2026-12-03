# Bug Fix: Excel window not foregrounded — bill.test's client never registered (runs execute on the service host)

- **Slug**: the-excel-window-was-not-brought-to-the-foreground
- **Fixed**: 2026-12-02
- **Assessment**: ./assessment.md
- **Status**: partial

## Summary

The root cause was operational, not code: NMGL-6130 was installed 2026-12-01 but its printed registration snippet was never applied to the spec-053 registry, so every chat from that machine fell back to local (service-host desktop) execution — bill.test's Excel opened on the host, invisible to them (raymond.lai's registered machine routes correctly). Fixed by **registering the client** (parts 1) and **closing the installer→operator handoff gap in the docs and the installer's own output** (part 2), so the next install cannot silently end at "machine-ready but not fleet-routed". A second, client-side issue was found during verification: NMGL-6130's WindowsMCP bridge is currently **unreachable** (its office bridge answers) — the registry fix alone would not have restored bill.test's windows lane; the client's `windows-mcp-server` task needs a restart on that machine (operator action, listed under Follow-ups).

## Changes

| File | Change | Notes |
|------|--------|-------|
| `~/.config/agentic-rag-mcp/remote-clients.toml` | modified (operator config) | Added `[clients."10.161.92.32"] name="nmgl-6130" bridge_url="http://10.161.92.32:18800/sse" enabled=true` with a dated comment tracing the bug. Read per call — no restart. **Operator approval: the `/speckit.bug.fix` invocation was treated as the registration sign-off** (the assessment called it out as the operator-gated decision) |
| `DEPLOY.md` | modified | New **"INSTALL IS NOT REGISTRATION"** completion rule in the registry section: install = machine-ready, not fleet-routed; the handoff (snippet → operator adds entry → **verify a run carries `target=<name>` / `fronted: True` in the audit**) is the completion record; `RESULT: OK` alone is not |
| `windows/client-install.ps1` | modified | The registration-snippet block now prints an explicit handoff warning ("installed but NOT fleet-registered yet… until then your desktop actions open on the host") + the verify-from-this-machine instruction |

## Diff Highlights

Registry (the actual fix):

```toml
[clients."10.161.92.32"]
name = "nmgl-6130"
bridge_url = "http://10.161.92.32:18800/sse"
enabled = true
```

Installer output (the handoff closure):

```powershell
Write-Host 'IMPORTANT: this machine is installed but NOT fleet-registered yet.'
Write-Host 'Send the snippet above to the operator; after they add it, run a test'
Write-Host 'chat from THIS machine (e.g. open excel) and confirm the answer says the'
Write-Host 'window opened here — until then your desktop actions open on the host.'
```

## Tests Added or Updated

- None new (parts 1–2 are operator config + prose; the assessment scoped it that way). Verified by the resolver probes and the acceptance drill below; part 3 (disclosure envelope) would carry its own unit test if taken — it is deliberately **not** applied here.

## Local Verification

- Commands run:
  - Resolver end-to-end (real `load_registry`/`resolve_target` API, per-call read):
    `10.161.92.32` → `TargetResolution(status='remote', client=RemoteClient(name='nmgl-6130', bridge_url='http://10.161.92.32:18800/sse', enabled=True))` ✓; local origin → `local` ✓; unregistered → `local` (designed fallback) ✓
  - `pytest tests/unit/test_client_installer_script.py tests/contract/test_client_installer_contract.py tests/contract/test_client_launcher_contract.py -q` → **33 passed** (installer suites re-verified against the edited summary text; launcher byte-stable, sha unchanged)
  - `pytest tests/unit/test_remote_clients.py tests/unit/test_remote_transport.py -q` → **71 passed** (resolver/transport surface untouched and green)
  - Full battery `pytest tests/unit tests/contract -q` → **1,628 passed**
  - `host_assets.stage_client_installer` dry-run → `status=current` (the installer edit touched prose only; pins/embeds unchanged — no redeploy required)
- Manual checks / live probes:
  - Office bridge `http://10.161.92.32:18888/sse` → **HTTP 200** (the office lane is ready to route remotely)
  - **WindowsMCP bridge `http://10.161.92.32:18800/sse` → UNREACHABLE (ReadTimeout)** with the lane's own honest recovery hint ("start the Scheduled Task: `schtasks /run /tn windows-mcp-server`") — see Follow-ups; this is a client-side service state, not a registry or routing issue.

## Deviations from Assessment

1. **Part 1 executed as part of this fix** (the assessment framed registration as "operator step — one decision for you"). The user invoked `/speckit.bug.fix` on this assessment immediately after reading that framing; treated as the approval. Reverting is a 4-line config delete if that reading was wrong.
2. **Part 3 (unregistered-origin disclosure envelope) deliberately not applied** — the assessment itself scoped it as "follow-up spec-level work"; it changes the office/v2 result envelope and lane instructions and deserves its own spec cycle (the assessment's open question to the owner stands).
3. **New finding during verification** (not in the assessment): NMGL-6130's WindowsMCP bridge is unreachable *right now* (office bridge answers). This means the report's symptom had a second, concurrent cause — even with registration, the windows-mcp/app lanes from that machine would refuse honestly (`error:windows-mcp-lane-unavailable`) until its `windows-mcp-server` task restarts. The routing fix is still correct and complete (the registry gap was real); but "bill.test can open Excel" requires the client-side restart too. Recorded here rather than silently folded into the fix.

## Follow-ups

- **Operator, on NMGL-6130 (blocking bill.test's full recovery):** elevated PowerShell → `schtasks /run /tn windows-mcp-server`, then from the WSL host re-probe `http://10.161.92.32:18800/sse` (expect `reachable: True`). The office bridge is already answering.
- **Acceptance drill (closes this bug):** after the restart, have bill.test ask "open excel" from NMGL-6130 → expect the audit row to carry **`target: nmgl-6130`** and **`fronted: True`**, window on their screen. Then `/speckit.bug.test slug=the-excel-window-was-not-brought-to-the-foreground`.
- **Part 3 (separate spec-level work, recommended):** unregistered non-host origin → honest disclosure in the office/v2 envelope (e.g. `executed_on: local (origin <ip> not registered)`), so this failure class surfaces as a named, actionable message instead of a support ticket. Say the word and it gets its own `/speckit.specify` cycle.
- **Data note:** bill.test's 04:58–05:07 files (`hello.docx`, `workbook.xlsx`) landed in the **host's** `C:\OfficeMCP\` — decide whether to move/copy them to the client or leave them (they're test artifacts by the look of the audit).
- The registry comment traces this bug; keep DEPLOY.md's new completion rule in mind for every future install (it is now the documented contract).
# Bug Verification: Excel window not foregrounded — client never registered (runs execute on the service host)

- **Slug**: the-excel-window-was-not-brought-to-the-foreground
- **Tested**: 2026-12-02
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: partial

## Summary

The registry fix is applied and verified at every layer reachable without a live chat: the resolver now routes `10.161.92.32 → remote nmgl-6130` (all four origin classes verified), the registry file carries the entry, and the client's **OfficeMCP bridge answers 200** — the exact transport the reported symptom's path (`xls_write_v2` remote) uses. The full end-to-end reproduction (bill.test's "open excel" producing an audit row with `target: nmgl-6130`, `fronted: True`) has **not run** — no chat has occurred since the fix landed (no audit rows after 05:10), and it is owner/user-gated. Two client/ops-side gaps remain for full fleet function on this machine, one confirmed open and one new: the **WindowsMCP service on NMGL-6130 is still down** (fix-flagged follow-up, verified still unreachable), and the **gateway registration for nmgl-6130 is also missing** (`~/.hermes/config.yaml` carries only `a301-11120` entries) — the same install→operator handoff gap, in the DEPLOY.md "Gateway registration" step.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction — resolver (post-fix) | `resolve_target(registry, origin)` × 4 classes | **pass** | `10.161.92.32 → TargetResolution(status='remote', name='nmgl-6130', bridge='http://10.161.92.32:18800/sse', enabled=True)`; `10.161.92.34 → remote a301-11120`; `None → local`; `10.161.92.99 → local` (designed fallback). Read-per-call confirmed — no restart needed |
| Reproduction — registry read-back | `load_registry(...)` | **pass** | both entries present, nmgl-6130 `enabled=true` |
| Reproduction — client transport (office lane) | `curl http://10.161.92.32:18888/sse -H "Host: 127.0.0.1:8888"` | **pass** | **HTTP 200** — the v2 Excel path's transport is live |
| Reproduction — client transport (windows lane) | `probe_windows_mcp(url='http://10.161.92.32:18800/sse')` | **fail (pre-existing, client-side)** | `ReadTimeout → error:windows-mcp-lane-unavailable`, honest recovery hint. The fix flagged this; verified still open. Windows-mcp/app lanes (file tasks via agent, diagnostics, mcp_action verification) from this machine will refuse honestly until its `windows-mcp-server` task restarts. Does NOT block the reported Excel-v2 symptom |
| Reproduction — end-to-end chat row | audit grep for post-fix rows | **not-run** | No chat ran after the fix (no audit rows after 05:10). Needs bill.test to ask "open excel" **from NMGL-6130**; the acceptance row is `target: nmgl-6130`, `fronted: True` — owner/user-gated |
| Gateway registration state | read `~/.hermes/config.yaml` | **missing (new finding)** | Only `WindowsMCP-a301-11120` + `OfficeMCP-a301-11120` registered; **no nmgl-6130 entries** (and 3 profiles: billy-test-tvb-com-hk, raymond-lai-tvb-com-hk, template-pc). Agent lanes (hermes_office_task deep work, hermes_file_task remote routing, launch/run_command agent turns) cannot reach this client until added — same install→operator handoff gap as the registry, one file over |
| New / updated tests + touched-module suites | `pytest tests/unit/test_remote_clients.py tests/unit/test_remote_transport.py tests/unit/test_client_installer_script.py tests/contract/test_client_installer_contract.py tests/contract/test_client_launcher_contract.py -q` | **pass** | **104 passed** (resolver/transport 71 + installer source contract + pin drift + launcher byte-stability) |
| Full regression battery | `pytest tests/unit tests/contract -q` | **pass (fix-phase run cited)** | **1,628 passed** at 05:23 (fix phase); zero source changes since — not re-run this phase (7-minute suite, unchanged tree) |
| Lint | `ruff check` on touched module | **pass** | All checks passed |
| Docs rule present | `grep "INSTALL IS NOT" DEPLOY.md` | **pass (typo noted)** | The completion rule landed at DEPLOY.md:539 — heading reads "REGISTERATION" (sic, one-word typo from the fix phase; test phase may not touch docs — noted as follow-up) |

## Output Excerpts

Resolver (the fix's core, live):

```text
resolve 10.161.92.32: remote nmgl-6130 http://10.161.92.32:18800/sse
resolve 10.161.92.34: remote a301-11120
resolve local:         local
resolve unregistered:  local            <- the designed fallback that caused this bug
```

Client bridges (same machine, same bridge process):

```text
nmgl-6130 :18888 -> HTTP 200        (office — the reported symptom's transport: WORKS)
nmgl-6130 :18800 -> ReadTimeout    (windows — still down; schtasks /run /tn windows-mcp-server on the client)
```

Gateway config (the other half of registration, still missing):

```text
~/.hermes/config.yaml: WindowsMCP-a301-11120, OfficeMCP-a301-11120, OfficeMCP, WindowsMCP
                        (no nmgl-6130 entries; profiles: billy-test-tvb-com-hk, raymond-lai-tvb-com-hk, template-pc)
```

Suites: `104 passed in 8.98s` (targeted) · full battery `1628 passed` (fix phase, tree unchanged since).

## Residual Risks

- **WindowsMCP service down on NMGL-6130** (confirmed still open): windows-mcp/app/diagnostics/mcp_action lanes from that machine refuse honestly — correct behavior, but bill.test will hit it on the next non-office desktop ask. Recovery: elevated PowerShell on the client → `schtasks /run /tn windows-mcp-server` (its onlogon task likely died in a reboot/logoff cycle; the installer verified all ports on 2026-12-01).
- **Gateway registration missing for nmgl-6130**: the agent lanes (deep office work, file tasks, launch, diagnostics agent turns) can't route to this client until `mcp_servers` entries are added to `~/.hermes/config.yaml` **and all three profiles**, then the gateway restarts. The reported Excel-v2 symptom does NOT depend on it — but "full fleet function" for this machine does. This is the same operator-handoff gap the fix closed for the registry: install prints nothing about the gateway step to the user (the installer can't — it's a host-side operator file), and DEPLOY.md's step is easy to miss in sequence.
- **The end-to-end acceptance row does not exist yet** — until bill.test's real run logs `target: nmgl-6130` + `fronted: True`, the symptom's disappearance is verified layer-by-layer (resolver, transport) but not observed end-to-end.
- DEPLOY.md:539 heading typo ("REGISTERATION") — cosmetic, fixable in any later docs pass (test phase may not touch it).
- bill.test's morning files (`hello.docx`, `workbook.xlsx`) remain in the **host's** `C:\OfficeMCP\` — data note carried from the assessment.

## Recommendation

Hold → close after three short steps. The fix's own scope (registry entry + resolver routing + handoff docs) is verified end-to-end at every deterministic layer, and the office transport for the reported symptom is live. To close: **(1)** restart the WindowsMCP service on NMGL-6130 (`schtasks /run /tn windows-mcp-server`, client-side, elevated) — restoring the windows lanes and the mcp-action verification path from that machine; **(2)** add the nmgl-6130 gateway entries to `~/.hermes/config.yaml` + the three profile configs (exact block below) and restart the gateway — completing the *other* DEPLOY.md registration step this client's install never got; **(3)** have bill.test ask "open excel" from NMGL-6130 and confirm the audit row reads `target: nmgl-6130`, `fronted: True`, window on their screen. If any of the three fails, reopen with `/speckit.bug.assess` and this report as evidence. The gateway block, for step 2:

```yaml
mcp_servers:
  WindowsMCP-nmgl-6130:
    url: http://10.161.92.32:18800/sse
    headers:
      Host: 127.0.0.1:8800
    enabled: true
  OfficeMCP-nmgl-6130:
    url: http://10.161.92.32:18888/sse
    headers:
      Host: 127.0.0.1:8888
    enabled: true
```

Say the word and I apply step 2 (operator config, same approval class as the registry write) — steps 1 and 3 need hands on the client machine and a real chat from bill.test.
# Quickstart: AGI Assistant Client App — one-click installer

**Spec**: [spec.md](spec.md) | **Contracts**: [installer-artifact](contracts/installer-artifact.md) · [installer-pins](contracts/installer-pins.md) · [download-route](contracts/download-route.md)

## Prerequisites

- A **fresh org-build Windows 11 client** (or a clean VM snapshot) the user can RDP/console into, with PowerShell 5.1+, `py` (Python 3.9+) and the org package source (uv/pip index) reachable.
- The Chat UI running with `windows/client-install.ps1` present in the repo checkout.
- Host side: the sidecar + remote-clients registry as per the deployment runbook (for later acceptance; not needed for install itself).

## Install (end-to-end happy path)

1. In the Chat UI, ask to set up the machine for AGI Assistant remote control — the answer contains **[Install AGI Assistant Client App]**; click it → `install.ps1` downloads.
2. On the client, open **PowerShell as Administrator** in the Downloads folder and run:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
   ```

   (No execution-policy change needed; the bypass is per-invocation.)

3. Read the printed summary — every component line PASS/REPAIRED, self-check all-pass, final line `RESULT: OK`, exit `$LASTEXITCODE` 0.
4. **No console windows remain on the desktop** for any MCP component (SC-007 first half).
5. Send the printed **registration snippet** to the operator; the operator completes the existing registry step.

## Validate

From the **service host** (proves the fleet view, not just the local one):

```bash
.venv/bin/python -c "from agentic_rag_mcp.windows_mcp import health; print(health.probe_windows_mcp(url='http://<client-ip>:18800/sse'))"
curl -m 5 -o /dev/null -w "%{http_code}\n" http://<client-ip>:18888/sse -H "Host: 127.0.0.1:8888"
```

Both must answer (`reachable: True` / an HTTP status, not a connection failure).

**Reboot persistence (SC-007 second half)**: reboot the client, then re-run the two probes — the onstart tasks must bring everything back hidden with zero visible windows.

**Idempotent re-run (SC-003)**: run `install.ps1` again on the installed client — all-PASS, no duplicate tasks/rules, completes in under 2 minutes.

**Stale-pin upgrade (SC-004)**: replace the staged health script with an old version, re-run — the installer reports the mismatch, upgrades in place, and reports `REPAIRED` + `RESULT: OK`.

## Failure drill (error handling)

- Run without elevation → honest refusal, exit non-zero, nothing installed.
- Disconnect the package source → the named component FAILs, dependents SKIP, `RESULT: PARTIAL`, exit non-zero; re-run after reconnecting repairs only the failed parts.

## Automated checks

| Layer | Command | Gate |
|---|---|---|
| Unit (installer source) | `.venv/bin/python -m pytest tests/unit/test_client_installer_script.py -q` | all PASS |
| Contract (pin drift) | `.venv/bin/python -m pytest tests/contract/test_client_installer_contract.py -q` | pins == repo constants |
| Unit (route) | `pnpm test` in `ai-chat-landing/` (route.test.ts) | headers/hash/404 green |
| E2E (owner-gated) | `node ai-chat-landing/scripts/client-install-check.mjs` | SC-001/003/005/007 against a real client |

After the installer-only machine passes all of the above, it also passes the existing remote acceptance battery — including the 3× remote `system_health_check` — with no operator repair step (SC-005).
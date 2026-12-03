# Contract: Installer artifact (`windows/client-install.ps1`)

**Spec**: [spec.md](../spec.md) FR-002/003/004/005/008/009/010/011 | **Pins**: [installer-pins.md](installer-pins.md)

## Form

- One self-contained PowerShell 5.1-compatible script, `windows/client-install.ps1`, no companion files, no parameters required for the default install.
- Embedded pin table at the top (bridge SHA-256, health-script SHA-256, package versions) — see [installer-pins.md](installer-pins.md).
- Requires elevation; non-elevated start → honest refusal naming the exact re-run command, exit non-zero, **no partial install** (FR-008).
- Every spawn (`Start-Process`, schtasks action strings) uses `-WindowStyle Hidden` or a windowless interpreter — no visible console window for any MCP component at install time or across reboots (FR-011).

## Component checklist (fixed order; statuses PASS/REPAIRED/FAIL/SKIP)

1. `windows-mcp` — service listening 127.0.0.1:8800; autostart task registered hidden; package version == pin.
2. `office-mcp` — service listening 127.0.0.1:8888; autostart task registered hidden; package version == pin.
3. `port-bridge` — `bridge.py` staged under `C:\ProgramData\agentic-rag\bridge\`, hash == pin; forwards 18800→8800 and 18888→8888 answer; autostart task `agentic-rag-port-bridge` registered hidden.
4. `firewall-rules` — inbound TCP 18800 and 18888 allow, `RemoteAddress` = the service host only (from the installer's config block, default `10.161.141.94`); never `Any`.
5. `health-script` — `C:\ProgramData\agentic-rag\health\health-check.ps1` hash == pin; stale → in-place upgrade (REPAIRED).

Dependency rule: a FAILed component marks its dependents SKIP (bridge→services, firewall→bridge). Health-script independent.

## Output contract (stdout)

1. Per-component status lines (`PASS`/`REPAIRED`/`FAIL: <reason>`/`SKIP: <dependency failed>`).
2. Self-check block: per-port listening, bridge answer, staged-script hash, no-visible-windows verdict.
3. Registration snippet (toml) with machine name + origin IP — **credential-free** (FR-006).
4. Final line `RESULT: OK|PARTIAL|FAILED`; exit code 0 iff OK (FR-005).

## Idempotency & repair (FR-004)

Keys: task names, rule DisplayNames, fixed file paths. Re-run: `correct→PASS` (fast), `stale→upgrade REPAIRED`, `wrong→repair REPAIRED`, duplicates impossible. Never uninstalls to re-install (no availability window on live clients).

## Error handling (FR-005 + owner request)

- Boundary refusals before any mutation: no elevation, unsupported build, `py`/Python missing, package source unreachable.
- Per-component try/catch → FAIL with one-line reason; dependents SKIP.
- No success claim for anything unverified (fresh read-back after every action).
- Summary is the paste-back support artifact: no secrets by construction.
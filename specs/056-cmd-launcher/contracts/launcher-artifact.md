# Contract: the launcher artifact (`windows/install-agi-client.cmd`)

**Spec**: [spec.md](../spec.md) FR-002/003/004/005/006/007 | **Research**: [research.md](../research.md) R2

## Form

- A static plain-text batch file, **under 1 KB**, in the repo at `windows/install-agi-client.cmd`; never regenerated, never signed/packed.
- Contents are exactly: the elevation shim (`net session` probe + self-relaunch via `Start-Process -Verb RunAs`), the fetch URL constant, the fetch (`Invoke-WebRequest -UseBasicParsing` to `%TEMP%`), the run (`powershell -NoProfile -ExecutionPolicy Bypass -File`), the manual-recipe failure text, and comments.
- **Forbidden content** (each a tested property): installer content of any kind (pins, base64, PS logic), credentials/tokens/keys, any local-file execution path.

## Behavior

1. **Unelevated run / double-click**: probes elevation (`net session`); unelevated → re-launches **itself** with `-Verb RunAs` → native UAC prompt.
   - UAC **Yes** → the elevated leg starts (below).
   - UAC **No** → Windows refuses the re-launch; the launcher exits with a clear "not elevated — nothing was run" message; zero mutation.
2. **Elevated leg — fetch (FR-003)**: downloads the current `install.ps1` from the fixed `.ps1` route to `%TEMP%\agi-install.ps1` (`-UseBasicParsing`; `no-store` upstream ⇒ current pin).
   - **Fetch failure** → named message + the manual-recipe fallback + exit 1; **never** falls back to any local file.
3. **Elevated leg — run (FR-003/004)**: `powershell -NoProfile -ExecutionPolicy Bypass -File "%TEMP%\agi-install.ps1"` — executes **only** the fetched bytes; the per-invocation policy bypass mirrors the manual recipe.
4. **Output & honesty (FR-005/006)**: the installer's own console output is the complete evidence stream; the launcher appends nothing that claims success; the window is held (`pause`) so the final `RESULT:` line is readable before close.

## Invariants

- Byte-stability: the file never changes when the installer is re-pinned (SC-004) — its hash is recorded in the contract test as evidence.
- The fetch URL is the only environment coupling and matches the deployment origin (same base URL as every fleet surface).
- The installer's own elevation gate (spec 054 FR-008) remains the inner defense — a direct unelevated run of `install.ps1` still refuses.
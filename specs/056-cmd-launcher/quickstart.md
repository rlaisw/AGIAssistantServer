# Quickstart: install-agi-client.cmd — double-click UAC launcher (spec 056)

**Spec**: [spec.md](spec.md) | **Contracts**: [launcher-artifact](contracts/launcher-artifact.md) · [launcher-route](contracts/launcher-route.md)

## Prerequisites

- The Chat UI running (`pnpm dev` / production) with `windows/install-agi-client.cmd` and `windows/client-install.ps1` in the repo checkout.
- Chrome CDP `:9240` for the acceptance script.
- A **fresh org-build Windows 11 client** (or clean VM) for the live checks; an installed client for the re-run drills.

## Validate (deterministic, host)

```bash
# launcher content contract (plain text, URL, RunAs, no installer content/secrets)
.venv/bin/python -m pytest tests/contract/test_client_launcher_contract.py -q

# launcher route (headers, byte-identity, 404s, 502)
cd ai-chat-landing && pnpm vitest run app/api/client-app/install-agi-client.cmd/route.test.ts

# placement + href target + launcher download via CDP
node scripts/install-client-check.mjs
```

## Validate (live, owner-gated — the Windows truth; US3 acceptance rows)

1. On the client, click the **Install AGI Client** header icon → the browser downloads **`install-agi-client.cmd`** (attachment). *(US3/AC file-inspection row: plain text, no credentials, no installer content — the contract test pins this; the live row confirms.)*
2. **Double-click** it → the **native UAC prompt** appears.
   - **No** → clean abort message, nothing installed (SC-003).
   - **Yes** → elevated console: fetch notice → the installer's full output (five components, self-check, port owners, registration snippet) → `RESULT: OK` (SC-001); window stays open until read.
3. **Freshness drill (SC-002)**: re-run the same downloaded launcher after any re-pin (or a served-file change) → the executed installer hash-equals the newly served build; drop an old `install.ps1` next to the launcher → it is **ignored** (never executed).
4. **Unreachable-server drill (SC-003)**: block the origin (or use a test build with a dead URL) → named fetch failure + the manual-recipe fallback text; nothing runs.
5. The manual recipe (`powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1`, elevated) still works verbatim against the `.ps1` route.

## Automated gates summary

| Gate | Command | Expected |
|---|---|---|
| Launcher contract | `pytest tests/contract/test_client_launcher_contract.py -q` | all pass (content whitelist, size, byte-stability) |
| Route unit | `pnpm vitest run app/api/client-app/install-agi-client.cmd/route.test.ts` | all pass (headers/hash/404/502) |
| Placement acceptance | `node scripts/install-client-check.mjs` | icon present between Share/theme; href = launcher route; launcher downloads 200/attachment |
| Live E2E | drills 1–4 above on the real client | `RESULT: OK`; SC-001…004 evidenced |
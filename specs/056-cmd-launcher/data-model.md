# Data Model: install-agi-client.cmd — double-click UAC launcher (spec 056)

**Date**: 2026-12-01 | **Derived from**: `spec.md` FR-001…FR-008, Key Entities

## Entities

### Launcher artifact (`windows/install-agi-client.cmd`)

| Field | Type | Rules |
|---|---|---|
| `kind` | literal | Static plain-text batch file; never regenerated; no build step |
| `size` | bound | < 1 KB (SC-004) |
| `content` | whitelist | Only the elevation + fetch + run sequence, the fetch URL, the manual-recipe fallback text, and comments — **no** installer content (no pins, no base64, no PS logic) and **no** credentials/tokens/keys (FR-003/FR-005) |
| `fetch_url` | literal | The existing `.ps1` download route on the deployment origin — `http://<origin>/api/client-app/install.ps1`; fixed at authoring time (static file) |
| `transient_target` | literal | `%TEMP%\agi-install.ps1` — per-user, transient; nothing persists for a later run to pick up (Assumption) |
| `exit_paths` | enum-set | `uac-declined` (re-launch refused → nothing runs) · `fetch-failed` (named message + manual recipe, exit 1) · `installer-result` (the installer's own `RESULT:`/exit code is the launcher's verdict — FR-005/006 honesty) |

### Launcher route (`GET /api/client-app/install-agi-client.cmd`)

| Field | Type | Rules |
|---|---|---|
| `status` | literal | 200 with the repo file bytes; 404 any other filename/traversal/query; 502 read failure |
| `headers` | set | `content-disposition: attachment; filename="install-agi-client.cmd"`, `cache-control: no-store` |
| `served_bytes` | invariant | Byte-identical to `windows/install-agi-client.cmd` (route test pins the hash) |

### Installer fetch source (borrowed — spec 054)

Unchanged entity from `specs/054-client-app-installer/contracts/download-route.md` (the `.ps1` route): headers, byte-identity, no credentials. This feature adds a **consumer** (the launcher) and changes nothing in it — `relationship: consumes`.

### Fetched run (transient)

| Field | Type | Rules |
|---|---|---|
| `source` | literal | Only the server-fetched bytes from `fetch_url` — never `%~dp0`, never Downloads (FR-003/004) |
| `policy` | literal | `-ExecutionPolicy Bypass` for that one invocation (FR-003) |
| `evidence` | literal | The installer's printed output in the elevated console — the only success evidence; window held open until read (FR-006) |
| `lifetime` | literal | The `%TEMP%` copy outlives the run only as a temp file; next launcher run fetches fresh (never reuses it) |

## Validation rules (cross-entity)

- The launcher may only claim success through the installer's own `RESULT:` line (FR-005/006); its own messages are only abort/failure notices.
- UAC decline and fetch failure are both zero-mutation exits (SC-003); no code path reads or executes any local `.ps1`.
- The `.cmd` and `.ps1` routes are independent static surfaces; neither may redirect to the other (the launcher fetches via HTTP, not by redirect).
- Spec 054/055 contracts unchanged except the one-line download-target pointer (their docs gain it at implementation time).
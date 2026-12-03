# Contract: Installer pin table

**Spec**: FR-003/FR-009 | **Owner**: `deploy` regenerates on re-pin; contract test guards drift.

## Table (embedded in `windows/client-install.ps1`)

| Key | Value source | Today |
|---|---|---|
| `BRIDGE_PY_SHA256` | `sha256(services/client-bridge/bridge.py)` | regenerated on bridge change |
| `HEALTH_SCRIPT_SHA256` | `mcp_action/health.py::HEALTH_SCRIPT_SHA256` | `7f24dc8542a2a91abd3c29f38caefa3f5c2b948e469aaff380c3c2cb6e2efbc0` |
| `WINDOWS_MCP_VERSION` | deploy host-assets constant | `0.8.8` |
| `OFFICE_MCP_VERSION` | deploy host-assets constant | pinned at build |

## Rules

- The installer MUST NOT install a component whose fetched/staged content hash (or version) ≠ the pin — refuse, name the component, SKIP dependents, continue independent components.
- `deploy redeploy` MUST regenerate the pin table when any pinned input changes (bridge.py, health-check.ps1, package versions) and verify the served file == the repo file on both sides (same discipline as `stage_health_script`).
- The Chat UI route MUST serve the repo file verbatim; the served hash MUST equal the repo hash (unit test), `no-store` so a re-pin is never shadowed by cache.
- Pins are content hashes and version strings only — **no credentials, tokens, or URLs with embedded auth** (FR-006).
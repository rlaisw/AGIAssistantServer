import { homedir } from "node:os"
import { join } from "node:path"

import type { FleetPaths } from "./writer"

/**
 * Fleet-env resolution (spec 057): the writer paths default to the service
 * host's spec-053/spec-054 locations; every knob is env-overridable so the
 * unit matrix runs against tmp fixtures instead of the live registry.
 */

export type FleetEnv = {
  registryPath: string
  gatewayConfigPath: string
  profilesDir: string
  auditPath: string
  dnsSuffix: string
  hermesBin: string
  windowsProbePort: number
  officeProbePort: number
  probeTimeoutMs: number
}

export function fleetEnv(env: NodeJS.ProcessEnv = process.env): FleetEnv {
  const home = homedir()
  return {
    registryPath: env.FLEET_REGISTRY_PATH ?? join(home, ".config", "agentic-rag-mcp", "remote-clients.toml"),
    gatewayConfigPath: env.FLEET_GATEWAY_CONFIG ?? join(home, ".hermes", "config.yaml"),
    profilesDir: env.FLEET_PROFILES_DIR ?? join(home, ".hermes", "profiles"),
    auditPath: env.FLEET_AUDIT_PATH ?? join(home, ".config", "agentic-rag-mcp", "hermes-mcp", "audit.jsonl"),
    dnsSuffix: env.FLEET_DNS_SUFFIX ?? "tvb-oa.tvb.org.hk",
    hermesBin: env.FLEET_HERMES_BIN ?? "hermes",
    windowsProbePort: Number(env.FLEET_PROBE_WIN_PORT ?? 18800),
    officeProbePort: Number(env.FLEET_PROBE_OFFICE_PORT ?? 18888),
    probeTimeoutMs: Number(env.FLEET_PROBE_TIMEOUT_MS ?? 5000),
  }
}

export function fleetPaths(env: FleetEnv): FleetPaths {
  return {
    registry: env.registryPath,
    gateway: env.gatewayConfigPath,
    profilesDir: env.profilesDir,
    audit: env.auditPath,
  }
}
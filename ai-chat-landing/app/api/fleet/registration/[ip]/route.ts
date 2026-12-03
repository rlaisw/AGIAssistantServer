export const runtime = "nodejs"

import { jsonResponse } from "@/lib/auth/session"
import { fleetEnv, fleetPaths } from "@/lib/fleet/env"
import { operatorRefusal, requireOperator } from "@/lib/fleet/guard"
import { appendAuditRow, removeClient, setClientEnabled, FleetUnknownIpError, FleetWriteError } from "@/lib/fleet/writer"

/**
 * PATCH /api/fleet/registration/<ip> — enable/disable (spec 057 US4):
 * flips the registry entry's enabled line under the same lock — routing
 * falls back to local on the NEXT tool call (the registry's read-per-call
 * semantics, no restarts).
 * DELETE /api/fleet/registration/<ip> — remove: registry entry + the
 * gateway entries for that machine (retired components take their
 * config with them — Constitution V). Both gated + audited.
 */

export async function PATCH(req: Request, ctx: { params: Promise<{ ip: string }> }): Promise<Response> {
  const env = fleetEnv()
  const gate = requireOperator(req)
  if (!gate.ok) return operatorRefusal(gate)
  const { ip } = await ctx.params

  let enabled: boolean
  try {
    enabled = ((await req.json()) as { enabled?: unknown }).enabled === true
  } catch {
    return jsonResponse({ ok: false, error: "invalid_body", reason: 'expected {"enabled": boolean}' }, 400)
  }

  try {
    const client = await setClientEnabled(fleetPaths(env), ip, enabled)
    appendAuditRow(env.auditPath, {
      operation: "fleet-disable",
      actor: gate.identity.email,
      machine: client.name,
      outcome: enabled ? "re-enabled" : "disabled",
    })
    return jsonResponse({
      ok: true,
      client: { ip: client.ip, name: client.name, bridgeUrl: client.bridgeUrl, enabled: client.enabled },
    })
  } catch (err) {
    if (err instanceof FleetUnknownIpError) {
      return jsonResponse({ ok: false, error: "unknown_ip", reason: `no registry entry for ${ip}` }, 404)
    }
    const write = err as FleetWriteError
    return jsonResponse({ ok: false, error: "registry_write_failed", reason: write.message }, 500)
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ ip: string }> }): Promise<Response> {
  const env = fleetEnv()
  const gate = requireOperator(req)
  if (!gate.ok) return operatorRefusal(gate)
  const { ip } = await ctx.params

  try {
    const client = await removeClient(fleetPaths(env), ip)
    appendAuditRow(env.auditPath, {
      operation: "fleet-remove",
      actor: gate.identity.email,
      machine: client.name,
      outcome: "removed",
    })
    return jsonResponse({
      ok: true,
      client: { ip: client.ip, name: client.name, bridgeUrl: client.bridgeUrl, enabled: client.enabled },
    })
  } catch (err) {
    if (err instanceof FleetUnknownIpError) {
      return jsonResponse({ ok: false, error: "unknown_ip", reason: `no registry entry for ${ip}` }, 404)
    }
    const write = err as FleetWriteError
    return jsonResponse({ ok: false, error: "registry_write_failed", reason: write.message }, 500)
  }
}
export const runtime = "nodejs"

import { fleetEnv, fleetPaths } from "@/lib/fleet/env"
import { operatorRefusal, requireOperator } from "@/lib/fleet/guard"
import { probeBridges } from "@/lib/fleet/probe"
import { isSnippetError, parseSnippet, type SnippetError } from "@/lib/fleet/snippet"
import {
  appendAuditRow,
  readRegistryEntries,
  restartGateway,
  resolveBridgeHost,
  writeRegistration,
  sanitizeErrno,
  FleetConflictError,
  FleetWriteError,
} from "@/lib/fleet/writer"
import { jsonResponse } from "@/lib/auth/session"

/**
 * POST /api/fleet/registration — one-paste registration (spec 057 US1):
 * validate → probe → registry_write → gateway_write → restart → verify,
 * the six-step checklist IS the response. Every failure class from the R5
 * matrix refuses BEFORE any write or is reported as an exactly-named
 * partial — `ok` is true only when every step passed (SC-003).
 * GET — the current fleet list for the operator page.
 */

const STEP_NAMES = ["validate", "probe", "registry_write", "gateway_write", "restart", "verify"] as const
type StepName = (typeof STEP_NAMES)[number]
type Step = { name: StepName; status: "pass" | "fail" | "skipped"; reason?: string }

function stepsThrough(failed: StepName, reason: string): Step[] {
  const failedAt = STEP_NAMES.indexOf(failed)
  return STEP_NAMES.map((name, i): Step =>
    i < failedAt
      ? { name, status: "pass" }
      : i === failedAt
        ? { name, status: "fail", reason }
        : { name, status: "skipped" },
  )
}

const PARSE_RECOVERY: Record<SnippetError["error"], string> = {
  snippet_invalid: "copy the installer's printed snippet verbatim (all four lines) and resubmit",
  extra_fields_refused: "remove the extra line and resubmit — the registry refuses unknown fields, never ignores them",
  snippet_mismatch: "check the client's origin IP — the bridge URL must be exactly http://<that ip>:18800/sse",
}

function refuse(
  status: number,
  error: string,
  reason: string,
  recovery: string | undefined,
  steps: Step[],
): Response {
  return jsonResponse(
    { ok: false, mode: "refused", error, reason, ...(recovery ? { recovery } : {}), steps },
    status,
  )
}

export async function GET(req: Request): Promise<Response> {
  const env = fleetEnv()
  const gate = requireOperator(req)
  if (!gate.ok) return operatorRefusal(gate)
  try {
    const clients = readRegistryEntries(env.registryPath).map((entry) => ({
      ip: entry.ip,
      name: entry.name,
      bridgeUrl: entry.bridgeUrl,
      enabled: entry.enabled,
    }))
    return jsonResponse({ ok: true, clients })
  } catch (err) {
    return jsonResponse({ ok: false, error: "registry_unreadable", reason: `the registry could not be read (${sanitizeErrno(err)}) — fix it by hand per the DEPLOY.md registration section` }, 500)
  }
}

export async function POST(req: Request): Promise<Response> {
  const env = fleetEnv()
  const gate = requireOperator(req)
  if (!gate.ok) {
    const response = operatorRefusal(gate)
    if (gate.code === "auth_config_invalid") return response
    // the gate never reached the pipeline — every step is skipped, never silent
    const body = (await response.json()) as Record<string, unknown>
    return jsonResponse(
      { ...body, mode: "refused", steps: STEP_NAMES.map((name): Step => ({ name, status: "skipped", reason: gate.code })) },
      gate.status,
    )
  }
  const actor = gate.identity.email
  const paths = fleetPaths(env)
  const audit = (machine: string, outcome: string, operation = "fleet-registration") =>
    appendAuditRow(paths.audit, { operation, actor, machine, outcome })

  // 1. validate — the verbatim snippet, refused with its named class
  let snippetText = ""
  try {
    const body = (await req.json()) as { snippet?: unknown }
    snippetText = typeof body.snippet === "string" ? body.snippet : ""
  } catch {
    // no body → the empty-snippet refusal below
  }
  const parsed = parseSnippet(snippetText)
  if (isSnippetError(parsed)) {
    return refuse(400, parsed.error, parsed.reason, PARSE_RECOVERY[parsed.error], stepsThrough("validate", parsed.reason))
  }
  const machine = parsed

  // 2. probe — both bridges before any write (FR-004)
  const probe = await probeBridges(machine.ip, {
    windowsPort: env.windowsProbePort,
    officePort: env.officeProbePort,
  })
  if (!probe.ok) {
    audit(machine.name, `refused: bridge_unreachable (${probe.failure.reason})`)
    return refuse(502, "bridge_unreachable", probe.failure.reason, probe.failure.recovery, stepsThrough("probe", probe.failure.reason))
  }

  // 3-4. resolve the emitted URL form, then the locked atomic writes
  const host = await resolveBridgeHost(machine.name, machine.ip, { dnsSuffix: env.dnsSuffix })
  const bridgeUrl = `http://${host.host}:18800/sse`
  const bridgeFormNote =
    host.form === "ip"
      ? "the machine name did not forward-resolve to the origin IP — the IP-form bridge URL was written (DHCP mobility limited)"
      : undefined

  let mode: "registered" | "already_current"
  try {
    ;({ mode } = await writeRegistration(paths, { name: machine.name, ip: machine.ip, bridgeUrl }))
  } catch (err) {
    if (err instanceof FleetConflictError) {
      audit(machine.name, "refused: conflict")
      return refuse(
        409,
        "conflict",
        err.message,
        "remove the existing entry for that IP (or re-register the existing machine) and resubmit — never a silent overwrite",
        stepsThrough("registry_write", err.message),
      )
    }
    const write = err as FleetWriteError
    if (write.step === "gateway_write") {
      // the honest partial: the registry IS written, the gateway is not
      audit(machine.name, "partial: gateway_write_failed — registry written, gateway not")
      return jsonResponse(
        {
          ok: false,
          mode: "partial",
          error: "gateway_write_failed",
          reason: write.message,
          recovery:
            "apply the gateway block by hand (DEPLOY.md registration section), then run: hermes gateway restart -y --detach",
          bridgeForm: host.form,
          ...(bridgeFormNote ? { bridgeFormNote } : {}),
          machine: { ...machine, bridgeUrl },
          steps: stepsThrough("gateway_write", write.message),
        },
        500,
      )
    }
    audit(machine.name, `refused: registry_write_failed (${write.message})`)
    return refuse(
      500,
      "registry_write_failed",
      write.message,
      "the write is atomic — nothing was written; check the registry path/permissions and retry",
      stepsThrough("registry_write", write.message),
    )
  }

  const steps: Step[] = [
    { name: "validate", status: "pass" },
    { name: "probe", status: "pass" },
    {
      name: "registry_write",
      status: "pass",
      ...(mode === "already_current" ? { reason: "already current — no change" } : {}),
    },
    {
      name: "gateway_write",
      status: "pass",
      ...(mode === "already_current" ? { reason: "already current — no change" } : {}),
    },
  ]

  if (mode === "already_current") {
    // SC-006: no duplicate entries, no restart churn on a current registration
    steps.push({ name: "restart", status: "skipped", reason: "already current — no restart churn" })
    steps.push({ name: "verify", status: "skipped", reason: "already current — nothing to verify" })
    audit(machine.name, "already_current")
    return jsonResponse(
      {
        ok: true,
        mode: "already_current",
        machine: { ...machine, bridgeUrl },
        bridgeForm: host.form,
        ...(bridgeFormNote ? { bridgeFormNote } : {}),
        steps,
      },
      200,
    )
  }

  // 5. restart the gateway (the documented command, bounded, captured)
  const restart = await restartGateway(env.hermesBin)
  if (!restart.ok) {
    steps.push({
      name: "restart",
      status: "fail",
      reason: `the gateway did not restart — run it by hand: ${env.hermesBin} gateway restart -y --detach`,
    })
    steps.push({ name: "verify", status: "skipped" })
    audit(machine.name, "partial: restart failed — registry and gateway configs are written")
    return jsonResponse(
      {
        ok: false,
        mode: "partial",
        error: "restart_failed",
        reason: "the gateway restart failed; the registry and gateway configs are written (the agent lanes need the restart)",
        recovery: `${env.hermesBin} gateway restart -y --detach`,
        bridgeForm: host.form,
        ...(bridgeFormNote ? { bridgeFormNote } : {}),
        machine: { ...machine, bridgeUrl },
        steps,
      },
      200,
    )
  }
  steps.push({ name: "restart", status: "pass" })

  // 6. verify — a fresh read-back plus a re-probe of both bridges
  let verifyReason: string | null = null
  try {
    const entries = readRegistryEntries(paths.registry)
    const entry = entries.find((e) => e.ip === machine.ip)
    if (!entry || entry.name !== machine.name || entry.bridgeUrl !== bridgeUrl || !entry.enabled) {
      verifyReason = "the registry read-back does not match the written entry — re-run the registration (paste the snippet again)"
    }
  } catch (err) {
    verifyReason = `the registry could not be read back (${sanitizeErrno(err)}) — re-run the registration`
  }
  if (!verifyReason) {
    const reprobe = await probeBridges(machine.ip, {
      windowsPort: env.windowsProbePort,
      officePort: env.officeProbePort,
      timeoutMs: env.probeTimeoutMs,
    })
    if (!reprobe.ok) {
      verifyReason = `${reprobe.failure.reason} — re-run the registration once the client's bridge task is Running`
    }
  }
  if (verifyReason) {
    steps.push({ name: "verify", status: "fail", reason: verifyReason })
    audit(machine.name, "partial: verify failed — re-run the registration")
    return jsonResponse(
      {
        ok: false,
        mode: "partial",
        error: "verify_failed",
        reason: verifyReason,
        bridgeForm: host.form,
        ...(bridgeFormNote ? { bridgeFormNote } : {}),
        machine: { ...machine, bridgeUrl },
        steps,
      },
      200,
    )
  }
  steps.push({ name: "verify", status: "pass" })

  audit(machine.name, "registered")
  return jsonResponse(
    {
      ok: true,
      mode: "registered",
      machine: { ...machine, bridgeUrl },
      bridgeForm: host.form,
      ...(bridgeFormNote ? { bridgeFormNote } : {}),
      steps,
    },
    200,
  )
}
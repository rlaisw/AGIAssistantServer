import type { AuthConfig } from "@/lib/auth/config"
import { loadAuthConfig } from "@/lib/auth/config"
import type { Identity } from "@/lib/auth/claims"
import { requireIdentity } from "@/lib/auth/guard"
import { jsonResponse } from "@/lib/auth/session"
import { isOperator } from "@/lib/auth/operators"

/**
 * The operator trust gate (spec 057 FR-002): registration is the trust
 * decision, so every fleet surface — the API routes AND the page shell —
 * routes through this server-side check. Anonymous → 401 signin_required
 * (the page redirects to sign-in); a signed-in non-operator → 403
 * role_required; UI hiding is never the enforcement.
 */

export type OperatorGate =
  | { ok: true; identity: Identity }
  | { ok: false; status: 401; code: "signin_required" }
  | { ok: false; status: 403; code: "role_required" }
  | { ok: false; status: 500; code: "auth_config_invalid" }

export function requireOperator(req: Request, cfg?: AuthConfig): OperatorGate {
  let config: AuthConfig
  try {
    config = cfg ?? loadAuthConfig()
  } catch {
    return { ok: false, status: 500, code: "auth_config_invalid" }
  }
  const identity = requireIdentity(req, config)
  if (!identity.ok) return { ok: false, status: 401, code: "signin_required" }
  if (!isOperator(identity.identity)) return { ok: false, status: 403, code: "role_required" }
  return { ok: true, identity: identity.identity }
}

export function operatorRefusal(gate: Exclude<OperatorGate, { ok: true }>): Response {
  if (gate.code === "auth_config_invalid") {
    return jsonResponse(
      {
        ok: false,
        error: gate.code,
        reason: "the Entra sign-in env is not configured on this host — the operator gate cannot run",
      },
      500,
    )
  }
  return jsonResponse(
    {
      ok: false,
      error: gate.code,
      reason:
        gate.code === "signin_required"
          ? "sign in with your organizational account first"
          : "this surface is restricted to operators (the OPERATOR_EMAILS allow-list)",
    },
    gate.status,
  )
}
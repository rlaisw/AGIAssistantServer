import type { Identity } from "./claims"

/**
 * The spec-057 operator allow-list gate: registration is the trust decision
 * (it grants a machine's desktop to fleet routing), so the Fleet Registration
 * page and its API are restricted to identities the owner has listed — a
 * server-side check, never UI hiding (FR-002). An unset or empty list
 * denies everyone (fail-closed); the env is read at call time so an
 * operator change takes effect on the next request.
 */
export function isOperator(identity: Identity | null | undefined): boolean {
  if (!identity || !identity.email) return false
  const raw = process.env.OPERATOR_EMAILS ?? ""
  const allowList = raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0)
  if (allowList.length === 0) return false
  return allowList.includes(identity.email.trim().toLowerCase())
}

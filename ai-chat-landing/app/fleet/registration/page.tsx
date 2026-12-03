import { cookies } from "next/headers"
import { redirect } from "next/navigation"

import { loadAuthConfig } from "@/lib/auth/config"
import { requireIdentity } from "@/lib/auth/guard"
import { isOperator } from "@/lib/auth/operators"

import { FleetRegistrationClient } from "./fleet-registration-client"

/**
 * The Fleet Registration page (spec 057 FR-001/FR-002): an operator-only
 * surface. The shell is a SERVER component — the gate (sign-in redirect,
 * role-refusal card) renders before any client JS runs; hiding the link
 * is never the enforcement (the API routes carry the same gate).
 */

export const dynamic = "force-dynamic"

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-2xl flex-col items-center justify-center gap-4 p-8">
      <div className="w-full rounded-lg border p-6">
        <h1 className="mb-2 text-xl font-semibold">{title}</h1>
        <div className="text-sm opacity-80">{children}</div>
      </div>
    </div>
  )
}

export default async function FleetRegistrationPage() {
  let cfg
  try {
    cfg = loadAuthConfig()
  } catch {
    return (
      <Card title="Fleet Registration">
        <p>
          Sign-in is not configured on this host (the Entra environment is missing), so the operator
          gate cannot run. Registration stays manual — see the deployment runbook&apos;s
          registration section.
        </p>
      </Card>
    )
  }

  const jar = await cookies()
  const req = new Request("http://local.invalid/", { headers: { cookie: jar.toString() } })
  const identity = requireIdentity(req, cfg)
  if (!identity.ok) {
    redirect("/api/auth/signin?returnTo=/fleet/registration")
  }
  if (!isOperator(identity.identity)) {
    return (
      <Card title="Operators only">
        <p>
          Fleet registration is restricted to operator accounts (the OPERATOR_EMAILS allow-list).
          Your account ({identity.identity.email}) is not on it. Ask the owner to add you or to
          register your machine for you.
        </p>
      </Card>
    )
  }

  return <FleetRegistrationClient />
}
"use client"

import { useCallback, useEffect, useState } from "react"

type Step = { name: string; status: "pass" | "fail" | "skipped"; reason?: string }
type Machine = { name: string; ip: string; bridgeUrl: string }
type RegistrationResponse = {
  ok: boolean
  mode?: string
  error?: string
  reason?: string
  recovery?: string
  machine?: Machine
  bridgeForm?: string
  bridgeFormNote?: string
  steps?: Step[]
}
type FleetClient = { ip: string; name: string; bridgeUrl: string; enabled: boolean }

const STEP_ICON: Record<Step["status"], string> = { pass: "✓", fail: "✗", skipped: "—" }

export function FleetRegistrationClient() {
  const [snippet, setSnippet] = useState("")
  const [result, setResult] = useState<RegistrationResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [clients, setClients] = useState<FleetClient[]>([])
  const [listError, setListError] = useState<string | null>(null)

  const loadList = useCallback(async () => {
    try {
      const res = await fetch("/api/fleet/registration", { cache: "no-store" })
      const body = (await res.json()) as { clients?: FleetClient[]; reason?: string }
      if (res.ok && body.clients) {
        setClients(body.clients)
        setListError(null)
      } else {
        setListError(body.reason ?? `list failed (${res.status})`)
      }
    } catch (err) {
      setListError((err as Error).message)
    }
  }, [])

  // deferred one tick so no setState is synchronously reachable from the effect body
  useEffect(() => {
    const t = setTimeout(() => void loadList(), 0)
    return () => clearTimeout(t)
  }, [loadList])

  async function submit() {
    setBusy(true)
    setResult(null)
    try {
      const res = await fetch("/api/fleet/registration", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ snippet }),
      })
      setResult((await res.json()) as RegistrationResponse)
      await loadList()
    } catch (err) {
      setResult({ ok: false, reason: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }

  async function lifecycle(ip: string, action: "enable" | "disable" | "remove") {
    setBusy(true)
    try {
      const res =
        action === "remove"
          ? await fetch(`/api/fleet/registration/${encodeURIComponent(ip)}`, { method: "DELETE" })
          : await fetch(`/api/fleet/registration/${encodeURIComponent(ip)}`, {
              method: "PATCH",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ enabled: action === "enable" }),
            })
      const body = (await res.json()) as { reason?: string }
      if (!res.ok) setResult({ ok: false, reason: body.reason ?? `${action} failed (${res.status})` })
      await loadList()
    } catch (err) {
      setResult({ ok: false, reason: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <h1 className="text-2xl font-semibold">Fleet Registration</h1>
      <p className="text-sm opacity-80">
        Paste a client installer&apos;s printed registration snippet (machine name, origin IP,
        bridge URL — sent to you by any means). The server validates, probes the client&apos;s
        bridges, writes the routing registry + gateway configs, restarts the gateway, and
        re-verifies.
      </p>

      <textarea
        className="min-h-32 w-full rounded-lg border p-3 font-mono text-xs"
        placeholder={'[clients."10.161.92.40"]\nname = "test-1234"\nbridge_url = "http://10.161.92.40:18800/sse"\nenabled = true'}
        value={snippet}
        onChange={(event) => setSnippet(event.target.value)}
        aria-label="Registration snippet"
      />
      <button
        type="button"
        className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
        disabled={busy || snippet.trim().length === 0}
        onClick={() => void submit()}
      >
        {busy ? "Working…" : "Register"}
      </button>

      {result ? (
        <div className="space-y-3 rounded-lg border p-4" data-testid="fleet-result">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <strong>Mode:</strong> {result.mode ?? (result.ok ? "ok" : "refused")}
            {result.error ? <span className="rounded bg-muted px-2 py-0.5">{result.error}</span> : null}
            {result.ok ? <span className="rounded bg-muted px-2 py-0.5">✓ all steps passed</span> : null}
          </div>
          {result.reason ? <p className="text-sm">{result.reason}</p> : null}
          {result.recovery ? (
            <p className="text-sm">
              <strong>Recovery:</strong> {result.recovery}
            </p>
          ) : null}
          {result.bridgeFormNote ? <p className="text-sm opacity-80">{result.bridgeFormNote}</p> : null}
          {result.steps ? (
            <ol className="space-y-1 text-sm">
              {result.steps.map((step) => (
                <li key={step.name} className="flex gap-2">
                  <span aria-label={step.status}>{STEP_ICON[step.status]}</span>
                  <span className="font-mono">{step.name}</span>
                  {step.reason ? <span className="opacity-80">— {step.reason}</span> : null}
                </li>
              ))}
            </ol>
          ) : null}
          {result.machine ? (
            <p className="text-sm">
              <strong>Machine:</strong> {result.machine.name} ({result.machine.ip}) →{" "}
              {result.machine.bridgeUrl}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="rounded-lg border">
        <h2 className="border-b px-4 py-3 text-sm font-semibold">Registered fleet</h2>
        {listError ? <p className="px-4 py-3 text-sm">{listError}</p> : null}
        {clients.length === 0 && !listError ? (
          <p className="px-4 py-3 text-sm opacity-70">No machines registered yet.</p>
        ) : null}
        <ul>
          {clients.map((client) => (
            <li
              key={client.ip}
              className="flex flex-wrap items-center gap-3 border-b px-4 py-3 text-sm last:border-b-0"
            >
              <span className="font-mono">{client.name}</span>
              <span className="opacity-70">{client.ip}</span>
              <span className="opacity-70">{client.bridgeUrl}</span>
              <span className={`rounded px-2 py-0.5 ${client.enabled ? "bg-muted" : "bg-muted opacity-60"}`}>
                {client.enabled ? "enabled" : "disabled"}
              </span>
              <span className="ml-auto flex gap-2">
                <button
                  type="button"
                  className="rounded border px-2 py-1 text-xs disabled:opacity-50"
                  disabled={busy}
                  onClick={() => void lifecycle(client.ip, client.enabled ? "disable" : "enable")}
                >
                  {client.enabled ? "Disable" : "Enable"}
                </button>
                <button
                  type="button"
                  className="rounded border px-2 py-1 text-xs disabled:opacity-50"
                  disabled={busy}
                  onClick={() => void lifecycle(client.ip, "remove")}
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
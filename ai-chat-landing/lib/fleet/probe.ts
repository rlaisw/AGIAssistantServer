/**
 * The pre-commit bridge probe (spec 057 FR-004): both of the client's
 * bridges — WindowsMCP :18800 and OfficeMCP :18888 — must answer BEFORE any
 * write. The probe is a bounded TCP connect plus one HTTP GET on /sse with
 * the canonical Host header (the client-side service 400s without it —
 * same discipline as the host bridge, DEPLOY.md). An unreachable bridge
 * aborts the registration naming the bridge/port and the exact client-side
 * recovery (the installer's autostart task names, spec 054).
 */

import net from "node:net"

export type BridgeFailure = {
  bridge: "windows" | "office"
  port: number
  reason: string
  recovery: string
}

export type ProbeOutcome = { ok: true } | { ok: false; failure: BridgeFailure }

const RECOVERY = {
  windows:
    "on the client run: schtasks /run /tn windows-mcp-server (the bridge task must be Running), then retry",
  office:
    "on the client run: schtasks /run /tn office-mcp-server (the bridge task must be Running), then retry",
} as const

function probeOne(ip: string, port: number, servicePort: number, timeoutMs: number): Promise<Error | null> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: ip, port })
    const finish = (err: Error | null) => {
      socket.destroy()
      resolve(err)
    }
    socket.setTimeout(timeoutMs, () => finish(new Error("timed out")))
    socket.once("error", finish)
    socket.once("connect", () => {
      socket.write(
        `GET /sse HTTP/1.1\r\nHost: 127.0.0.1:${servicePort}\r\nAccept: text/event-stream\r\nConnection: close\r\n\r\n`,
      )
    })
    socket.once("data", () => finish(null)) // any HTTP response = reachable
  })
}

export async function probeBridges(
  ip: string,
  opts: { windowsPort?: number; officePort?: number; timeoutMs?: number } = {},
): Promise<ProbeOutcome> {
  const windowsPort = opts.windowsPort ?? 18800
  const officePort = opts.officePort ?? 18888
  const timeoutMs = opts.timeoutMs ?? 5000

  const windows = await probeOne(ip, windowsPort, 8800, timeoutMs)
  if (windows) {
    return {
      ok: false,
      failure: {
        bridge: "windows",
        port: windowsPort,
        reason: `the WindowsMCP bridge at ${ip}:${windowsPort} did not answer (${windows.message})`,
        recovery: RECOVERY.windows,
      },
    }
  }

  const office = await probeOne(ip, officePort, 8888, timeoutMs)
  if (office) {
    return {
      ok: false,
      failure: {
        bridge: "office",
        port: officePort,
        reason: `the OfficeMCP bridge at ${ip}:${officePort} did not answer (${office.message})`,
        recovery: RECOVERY.office,
      },
    }
  }

  return { ok: true }
}
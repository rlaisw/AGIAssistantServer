import { createServer, type Server } from "node:http"
import { AddressInfo } from "node:net"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { probeBridges } from "./probe"

let server: Server
let livePort: number

beforeAll(async () => {
  server = createServer((req, res) => {
    // canonical-Host discipline: the probe sends Host: 127.0.0.1:8800/:8888
    res.writeHead(200).end("ok")
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
  livePort = (server.address() as AddressInfo).port
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe("bridge reachability probe (spec 057 FR-004)", () => {
  it("passes when both bridges answer with canonical Host headers", async () => {
    const result = await probeBridges("127.0.0.1", {
      windowsPort: livePort,
      officePort: livePort,
      timeoutMs: 2000,
    })
    expect(result).toEqual({ ok: true })
  })

  it("refuses naming the windows bridge + the client-side recovery when it is unreachable", async () => {
    const result = await probeBridges("127.0.0.1", {
      windowsPort: 1,
      officePort: livePort,
      timeoutMs: 2000,
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.failure.bridge).toBe("windows")
      expect(result.failure.port).toBe(1)
      expect(result.failure.reason).toContain("127.0.0.1:1")
      expect(result.failure.recovery).toContain("schtasks /run /tn windows-mcp-server")
    }
  })

  it("refuses naming the office bridge + its recovery when it is unreachable", async () => {
    const result = await probeBridges("127.0.0.1", {
      windowsPort: livePort,
      officePort: 1,
      timeoutMs: 2000,
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.failure.bridge).toBe("office")
      expect(result.failure.recovery).toContain("schtasks /run /tn office-mcp-server")
    }
  })
})
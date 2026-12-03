// Spec 056: the launcher download route serves exactly one file — the repo's
// windows/install-agi-client.cmd — as an attachment with no-store, and 404s
// everything else (contracts/launcher-route.md). No credentials, no query
// surface: the launcher is credential-free by construction.
import { createHash } from "node:crypto"
import { mkdtemp, writeFile } from "node:fs/promises"
import path from "node:path"
import os from "node:os"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { GET } from "./route"

let tmp = ""
const payload = "@echo off\r\nREM AGI Assistant Client App launcher (fixture)\r\n"
const payloadSha = createHash("sha256").update(payload).digest("hex")

beforeAll(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "launcher-route-"))
  await writeFile(path.join(tmp, "install-agi-client.cmd"), payload)
  process.env.CLIENT_LAUNCHER_PATH = path.join(tmp, "install-agi-client.cmd")
})

afterEach(() => {
  delete process.env.CLIENT_LAUNCHER_PATH
  process.env.CLIENT_LAUNCHER_PATH = path.join(tmp, "install-agi-client.cmd")
})

function get(pathname: string): Promise<Response> {
  return GET(new Request(`http://local${pathname}`))
}

describe("GET /api/client-app/install-agi-client.cmd (spec 056)", () => {
  it("serves the launcher as an attachment with no-store", async () => {
    const res = await get("/api/client-app/install-agi-client.cmd")
    expect(res.status).toBe(200)
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="install-agi-client.cmd"',
    )
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8")
    expect(await res.text()).toBe(payload)
    expect(res.headers.get("x-launcher-sha256")).toBe(payloadSha)
  })

  it("404s anything but the exact filename — no listing, no traversal, no query", async () => {
    for (const p of [
      "/api/client-app/",
      "/api/client-app/install-agi-client",
      "/api/client-app/install-agi-client.cmd.txt",
      "/api/client-app/other.cmd",
      "/api/client-app/../etc/passwd",
      "/api/client-app/install-agi-client.cmd?x=1",
    ]) {
      expect(await get(p)).toMatchObject({ status: 404 })
    }
  })

  it("502s honestly when the launcher file is missing", async () => {
    process.env.CLIENT_LAUNCHER_PATH = path.join(tmp, "missing.cmd")
    expect(await get("/api/client-app/install-agi-client.cmd")).toMatchObject({ status: 502 })
  })

  it("serves byte-identical repo content (drift guard)", async () => {
    const repo = path.join(process.cwd(), "..", "windows", "install-agi-client.cmd")
    process.env.CLIENT_LAUNCHER_PATH = repo
    const res = await get("/api/client-app/install-agi-client.cmd")
    expect(res.status).toBe(200)
    const body = await res.arrayBuffer()
    const { readFile } = await import("node:fs/promises")
    const want = await readFile(repo)
    expect(new Uint8Array(body)).toEqual(new Uint8Array(want))
  })
})
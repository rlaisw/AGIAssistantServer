// Spec 054: the client-installer download route serves the repo installer as
// an attachment with no-store (a re-pin must never be shadowed by cache), 404s
// anything but the exact filename, and never exposes credentials or a query
// surface (contracts/download-route.md).
import { createHash } from "node:crypto"
import { mkdtemp, writeFile } from "node:fs/promises"
import path from "node:path"
import os from "node:os"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { GET } from "./route"

let tmp = ""
const payload = "# AGI Assistant Client App installer (fixture)\nexit 0\n"
const payloadSha = createHash("sha256").update(payload).digest("hex")

beforeAll(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "client-app-"))
  await writeFile(path.join(tmp, "install.ps1"), payload)
  process.env.CLIENT_INSTALLER_PATH = path.join(tmp, "install.ps1")
})

afterEach(() => {
  delete process.env.CLIENT_INSTALLER_PATH
  process.env.CLIENT_INSTALLER_PATH = path.join(tmp, "install.ps1")
})

function get(pathname: string): Promise<Response> {
  return GET(new Request(`http://local${pathname}`))
}

describe("GET /api/client-app/install.ps1 (spec 054)", () => {
  it("serves the installer as an attachment with no-store and its hash", async () => {
    const res = await get("/api/client-app/install.ps1")
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8")
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="install.ps1"',
    )
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.text()).toBe(payload)
    expect(res.headers.get("x-installer-sha256")).toBe(payloadSha)
  })

  it("404s anything but the exact filename — no listing, no traversal, no query", async () => {
    for (const p of [
      "/api/client-app/",
      "/api/client-app/install",
      "/api/client-app/install.ps1.exe",
      "/api/client-app/other.ps1",
      "/api/client-app/../etc/passwd",
      "/api/client-app/install.ps1?x=1",
    ]) {
      expect(await get(p)).toMatchObject({ status: 404 })
    }
  })

  it("502s honestly when the installer file is missing", async () => {
    process.env.CLIENT_INSTALLER_PATH = path.join(tmp, "missing.ps1")
    expect(await get("/api/client-app/install.ps1")).toMatchObject({ status: 502 })
  })

  it("serves byte-identical repo content (drift guard)", async () => {
    const repo = path.join(process.cwd(), "..", "windows", "client-install.ps1")
    process.env.CLIENT_INSTALLER_PATH = repo
    const res = await get("/api/client-app/install.ps1")
    expect(res.status).toBe(200)
    const body = await res.arrayBuffer()
    const { readFile } = await import("node:fs/promises")
    const want = await readFile(repo)
    expect(new Uint8Array(body)).toEqual(new Uint8Array(want))
  })
})
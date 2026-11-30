// Bug verification-screenshot-does-not-display: the proxy route must serve
// the sidecar's /mcp-action token families same-origin — 404 anything else,
// pass status/type/no-store through, and never leak the loopback host on a
// redirect (spec-052 lesson).
import { afterEach, describe, expect, it, vi } from "vitest"
import { GET } from "./route"

const TOKEN = "abcdefghijabcdefghijabcdefghijabcdefghijabc" // 43 chars

afterEach(() => {
  vi.unstubAllGlobals()
})

function get(path: string): Promise<Response> {
  return GET(new Request(`http://local${path}`))
}

describe("GET /mcp-action/[[...path]] (bug verification-screenshot-does-not-display)", () => {
  it("404s non-token paths (no listing, no traversal)", async () => {
    for (const path of ["/mcp-action/", "/mcp-action/screenshots/", "/mcp-action/screenshots/short",
      "/mcp-action/../../etc/passwd"]) {
      expect(await get(path)).toMatchObject({ status: 404 })
    }
  })

  it("proxies a screenshot upstream and forwards no-store + bytes", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      { headers: { "content-type": "image/png", "cache-control": "no-store" }, status: 200 },
    ))
    vi.stubGlobal("fetch", fetchMock)
    const res = await get(`/mcp-action/screenshots/${TOKEN}`)
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("image/png")
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))
    expect(fetchMock).toHaveBeenCalledWith(
      `http://127.0.0.1:28080/mcp-action/screenshots/${TOKEN}`,
      expect.objectContaining({ redirect: "manual" }),
    )
  })

  it("passes the upstream status and CSP sandbox through for reports", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html></html>", {
      status: 200,
      headers: { "content-type": "text/html", "cache-control": "no-store", "content-security-policy": "sandbox" },
    })))
    const res = await get(`/mcp-action/reports/${TOKEN}`)
    expect(res.status).toBe(200)
    expect(res.headers.get("content-security-policy")).toBe("sandbox")
  })

  it("rewrites an upstream redirect Location to same-origin", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, {
      status: 307,
      headers: { location: `http://127.0.0.1:28080/mcp-action/screenshots/${TOKEN}?x=1` },
    })))
    const res = await get(`/mcp-action/screenshots/${TOKEN}`)
    expect(res.status).toBe(307)
    expect(res.headers.get("location")).toBe(`/mcp-action/screenshots/${TOKEN}?x=1`)
  })

  it("502s when the sidecar is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("refused")))
    expect(await get(`/mcp-action/screenshots/${TOKEN}`)).toMatchObject({ status: 502 })
  })
})
// Bug verification-screenshot-does-not-display: same-origin proxy for the
// sidecar's temporary /mcp-action artifacts (spec 047 screenshots, spec 048
// reports). The sidecar publishes 28080 on the WSL host only, so remote
// browsers cannot reach http://localhost:28080/... — serve it same-origin.
// Tokens stay unauthenticated capability URLs (single-user local-trust
// deployment); no listing, no traversal — only the two token families pass.
import { NextResponse } from "next/server"

const UPSTREAM = process.env.MCP_ACTION_UPSTREAM ?? "http://127.0.0.1:28080"
const PATH_RE = /^(?:screenshots|reports)\/[A-Za-z0-9_-]{43}$/
const PASSTHROUGH_HEADERS = ["content-type", "cache-control", "content-security-policy"]

export async function GET(req: Request) {
  const path = new URL(req.url).pathname.replace(/^\/mcp-action\/?/, "")
  if (!PATH_RE.test(path)) {
    return NextResponse.json({ error: "not found" }, { status: 404 })
  }
  try {
    const res = await fetch(`${UPSTREAM}/mcp-action/${path}`, {
      headers: { accept: req.headers.get("accept") ?? "*/*" },
      redirect: "manual",
    })
    const headers = new Headers()
    for (const name of PASSTHROUGH_HEADERS) {
      const value = res.headers.get(name)
      if (value) headers.set(name, value)
    }
    // upstream redirects must never leak the loopback host (spec-052 lesson)
    const location = res.headers.get("location")
    if (location) {
      try {
        const upstreamUrl = new URL(location, UPSTREAM)
        headers.set("location", upstreamUrl.pathname + upstreamUrl.search)
      } catch {
        headers.set("location", location)
      }
    }
    const body = await res.arrayBuffer()
    return new NextResponse(body, { status: res.status, headers })
  } catch {
    return NextResponse.json({ error: "mcp-action service unavailable" }, { status: 502 })
  }
}
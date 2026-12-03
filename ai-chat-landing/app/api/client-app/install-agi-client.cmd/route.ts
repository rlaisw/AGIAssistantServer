// Spec 056: the launcher download route serves exactly one file — the repo's
// windows/install-agi-client.cmd — as an attachment with no-store, and 404s
// everything else (contracts/launcher-route.md). Sibling of the spec-054
// install.ps1 route (the launcher's fetch source), which stays untouched.
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"

export const runtime = "nodejs"

const FILENAME = "install-agi-client.cmd"
// Resolved per request so a fixture can point at a temp launcher in tests.
const launcherPath = () =>
  process.env.CLIENT_LAUNCHER_PATH ??
  path.join(process.cwd(), "..", "windows", FILENAME)

export async function GET(
  request: Request,
): Promise<Response> {
  const url = new URL(request.url)
  // exactly one filename; no traversal, no listing, no query surface
  const name = url.pathname.split("/").filter(Boolean).pop() ?? ""
  if (name !== FILENAME || url.search) {
    return new Response("not found", { status: 404 })
  }
  try {
    const bytes = await readFile(launcherPath())
    const sha256 = createHash("sha256").update(bytes).digest("hex")
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "content-disposition": `attachment; filename="${FILENAME}"`,
        "cache-control": "no-store", // static file, but a redeploy must never be shadowed
        "x-launcher-sha256": sha256,
      },
    })
  } catch {
    return new Response("launcher unavailable", { status: 502 })
  }
}
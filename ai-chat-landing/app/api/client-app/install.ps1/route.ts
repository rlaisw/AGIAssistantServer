// Spec 054: the client-installer download route serves exactly one file — the
// repo's windows/client-install.ps1 — as an attachment with no-store, and 404s
// everything else (contracts/download-route.md). No credentials, no query
// params, no execution: the artifact is credential-free by construction.
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"

export const runtime = "nodejs"

const FILENAME = "install.ps1"
// The repo checkout lives next to the Next.js app in this deployment; the env
// override keeps tests and standalone builds honest. Resolved per request so
// a fixture can point at a temp installer in tests.
const installerPath = () =>
  process.env.CLIENT_INSTALLER_PATH ??
  path.join(process.cwd(), "..", "windows", "client-install.ps1")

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
    const bytes = await readFile(installerPath())
    const sha256 = createHash("sha256").update(bytes).digest("hex")
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "content-disposition": `attachment; filename="${FILENAME}"`,
        "cache-control": "no-store", // a re-pin must never be shadowed by cache
        "x-installer-sha256": sha256,
      },
    })
  } catch {
    return new Response("installer unavailable", { status: 502 })
  }
}
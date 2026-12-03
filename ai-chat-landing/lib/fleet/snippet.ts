/**
 * The verbatim registration-snippet parser (spec 057 FR-003/FR-010).
 *
 * The input is EXACTLY what the client installer prints (spec 054): a
 * `[clients."<ip>"]` toml block plus surrounding handoff-warning prose.
 * Only the fixed block shape parses; every deviation refuses BEFORE any
 * write as a typed error naming the offending line/key — grammar
 * violations, extra fields (extra fields are refused, never ignored), and
 * a bridge URL whose host is not the block's origin IP. Refusal reasons
 * name keys, never unknown values (SC-004: no credential material can ride
 * the snippet or be echoed by a refusal).
 */

export type ParsedSnippet = {
  name: string
  ip: string
  bridgeUrl: string
}

export type SnippetErrorCode = "snippet_invalid" | "extra_fields_refused" | "snippet_mismatch"

export type SnippetError = {
  readonly error: SnippetErrorCode
  readonly reason: string
}

export function isSnippetError(
  value: ParsedSnippet | SnippetError | null | undefined,
): value is SnippetError {
  return (
    !!value &&
    typeof value === "object" &&
    "error" in value &&
    typeof (value as SnippetError).reason === "string"
  )
}

// The registry reader's own name grammar (remote_clients._NAME_RE) — the
// writer must never emit a name the Python resolver would refuse.
const NAME_RE = /^[a-z0-9][a-z0-9-]{1,40}$/
const BLOCK_RE = /^\s*\[clients\."((?:\d{1,3}\.){3}\d{1,3})"\]\s*$/i
// a `key = ` line (anything else inside the block is prose or an unknown key)
const KV_RE = /^[A-Za-z_][\w-]*\s*=/i

const isOctet = (value: string): boolean => {
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 && n <= 255
}

const invalid = (reason: string): SnippetError => ({ error: "snippet_invalid", reason })

export function parseSnippet(text: string | null | undefined): ParsedSnippet | SnippetError {
  const lines = (text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  const blockStart = lines.findIndex((line) => BLOCK_RE.test(line))
  if (blockStart === -1) {
    return invalid("no [clients.\"<ipv4>\"] block found in the pasted text")
  }

  const ip = lines[blockStart].match(BLOCK_RE)![1]
  if (!ip.split(".").every(isOctet)) {
    return invalid(`the block key "${ip}" is not a valid IPv4 address`)
  }

  // The block owns contiguous `key = value` lines after the header; the
  // installer's warning prose (or any prose) ends it.
  const block: string[] = []
  for (let i = blockStart + 1; i < lines.length; i += 1) {
    if (BLOCK_RE.test(lines[i])) break
    if (!KV_RE.test(lines[i])) break
    block.push(lines[i])
  }

  let name: string | null = null
  let bridgeUrl: string | null = null
  let enabled = false
  for (const line of block) {
    const eq = line.indexOf("=")
    const key = eq === -1 ? "" : line.slice(0, eq).trim().toLowerCase()
    const value = eq === -1 ? "" : line.slice(eq + 1).trim()
    if (key === "name") {
      if (name) return invalid("duplicate name key inside the block")
      const match = value.match(/^"([^"]+)"$/)
      if (!match) return invalid(`name has a malformed value: ${line}`)
      name = match[1]
      continue
    }
    if (key === "bridge_url") {
      if (bridgeUrl) return invalid("duplicate bridge_url key inside the block")
      const match = value.match(/^"http:\/\/([^:/]+):18800\/sse"$/i)
      if (!match) {
        return invalid(
          `bridge_url must be http://<ip>:18800/sse (the installer's verbatim IP form): ${line}`,
        )
      }
      bridgeUrl = match[1]
      continue
    }
    if (key === "enabled") {
      if (!/^true$/i.test(value)) return invalid(`enabled must be true: ${line}`)
      enabled = true
      continue
    }
    return {
      error: "extra_fields_refused",
      reason: `unknown key "${key || line}" inside the block — extra fields are refused, never ignored`,
    }
  }

  if (!name) return invalid("the block is missing the required key \"name\"")
  if (!bridgeUrl) return invalid("the block is missing the required key \"bridge_url\"")
  if (!enabled) return invalid("the block is missing \"enabled = true\"")

  if (!NAME_RE.test(name)) {
    return invalid(
      `machine name "${name}" violates the grammar [a-z0-9][a-z0-9-]{1,40} (the registry reader's own rule)`,
    )
  }
  if (bridgeUrl !== ip) {
    return {
      error: "snippet_mismatch",
      reason: `bridge_url host ${bridgeUrl} is not the block's origin IP ${ip} — a wrong-fleet snippet is refused`,
    }
  }

  return { name, ip, bridgeUrl: `http://${bridgeUrl}:18800/sse` }
}
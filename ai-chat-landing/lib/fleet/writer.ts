/**
 * The locked atomic registry/gateway writer (spec 057 FR-005/FR-006, plan R4).
 *
 * Registry: read-modify-write of the spec-053 routing registry
 * (`~/.config/agentic-rag-mcp/remote-clients.toml`) via a minimal line-based
 * toml editor — untouched entries and comments are preserved byte-for-byte,
 * only the one `[clients."<ip>"]` block is inserted/updated, and every write
 * goes through temp+rename behind a lockfile so concurrent operators
 * serialize (the sidecar reads the file per call; a half-visible interleaved
 * write must never happen). Gateway: ~/.hermes/config.yaml and every profile
 * config under ~/.hermes/profiles gain/update the `WindowsMCP-<name>` +
 * `OfficeMCP-<name>` entries per the DEPLOY.md registration block.
 *
 * Bridge URLs are HOSTNAME form (amendment 2026-12-02, owner decision "A" —
 * DHCP mobility): `http://<fqdn>:18800/sse`, the fqdn derived from the
 * snippet's machine name by forward resolution and verified to round-trip
 * to the snippet's origin IP — never rDNS (the fleet VLAN's reverse records
 * are stale). On round-trip failure the IP form is written and the caller
 * reports the limitation honestly in the checklist.
 */

import { execFile } from "node:child_process"
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs"
import { dirname, join } from "node:path"
import { promisify } from "node:util"
import * as dns from "node:dns"

export type FleetPaths = {
  registry: string
  gateway: string
  profilesDir: string
  audit: string
}

export type RegistryEntry = {
  ip: string
  name: string
  bridgeUrl: string
  enabled: boolean
  createdAt?: string
}

export class FleetConflictError extends Error {}
export class FleetUnknownIpError extends Error {}
export class FleetWriteError extends Error {
  constructor(
    public readonly step: "registry_write" | "gateway_write",
    detail: string,
  ) {
    super(detail)
  }
}

// Constitution III: proper-lockfile rejected — O_EXCL + pid + staleness is
// ~30 lines with zero new deps; lockfiles live beside the file they guard.
// shortcut: no lock inheritance across processes — a held lock older than
// LOCK_STALE_MS is stolen; upgrade to proper-lockfile if cross-host locks appear.
const LOCK_STALE_MS = 30_000
const LOCK_WAIT_MS = 10_000
const LOCK_POLL_MS = 50

export async function withRegistryLock<T>(registryPath: string, fn: () => Promise<T>): Promise<T> {
  const lockPath = `${registryPath}.lock`
  const deadline = Date.now() + LOCK_WAIT_MS
  for (;;) {
    try {
      const fd = openSync(lockPath, "wx")
      try {
        writeSync(fd, `${process.pid}\n`)
      } finally {
        closeSync(fd)
      }
      try {
        return await fn()
      } finally {
        try {
          unlinkSync(lockPath)
        } catch {
          // a stale-steal raced us off the lock file — nothing to clean
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "EEXIST") throw err
      try {
        if (Date.now() - statSync(lockPath).mtimeMs > LOCK_STALE_MS) unlinkSync(lockPath)
      } catch {
        // raced away — retry the create
      }
      if (Date.now() > deadline) {
        throw new FleetWriteError(
          "registry_write",
          "could not acquire the registry lock — another registration is in flight; retry",
        )
      }
      await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS))
    }
  }
}

const BLOCK_START_RE = /^\[clients\."((?:\d{1,3}\.){3}\d{1,3})"\]\s*$/
const NAME_RE = /^[a-z0-9][a-z0-9-]{1,40}$/

type RegistryBlock = {
  ip: string
  header: number
  first: number
  last: number
  entry: RegistryEntry | null
}

function parseRegistryBlocks(text: string): RegistryBlock[] {
  const lines = text.split("\n")
  const blocks: RegistryBlock[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(BLOCK_START_RE)
    if (!match) continue
    const ip = match[1]
    let last = i
    while (
      last + 1 < lines.length &&
      /^[ \t]*[A-Za-z_][\w-]*[ \t]*=/.test(lines[last + 1])
    ) {
      last += 1
    }
    let name: string | null = null
    let bridgeUrl: string | null = null
    let enabled = true // the Python reader defaults enabled to true
    let createdAt: string | undefined
    for (let j = i + 1; j <= last; j += 1) {
      const line = lines[j]
      const eq = line.indexOf("=")
      const key = line.slice(0, eq).trim().toLowerCase()
      const value = line.slice(eq + 1).trim()
      if (key === "name") name = value.replace(/^"|"$/g, "")
      if (key === "bridge_url") bridgeUrl = value.replace(/^"|"$/g, "")
      if (key === "enabled") enabled = /^true$/i.test(value)
      if (key === "created_at") createdAt = value.replace(/^"|"$/g, "")
    }
    const entry =
      name && bridgeUrl
        ? { ip, name, bridgeUrl, enabled, ...(createdAt ? { createdAt } : {}) }
        : null
    blocks.push({ ip, header: i, first: i + 1, last, entry })
  }
  return blocks
}

export function readRegistryEntries(path: string): RegistryEntry[] {
  if (!existsSync(path)) return []
  const blocks = parseRegistryBlocks(readFileSync(path, "utf8"))
  const entries: RegistryEntry[] = []
  for (const block of blocks) {
    if (!block.entry) {
      // never fabricate past a hand-corrupted entry — GET refuses honestly
      throw new FleetWriteError(
        "registry_write",
        `the registry entry for ${block.ip} is malformed — fix it by hand (DEPLOY.md registration section)`,
      )
    }
    entries.push(block.entry)
  }
  return entries
}

function atomicWrite(file: string, text: string): void {
  const temp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  writeFileSync(temp, text)
  renameSync(temp, file)
}

function writeRegistryEntryLocked(
  registryPath: string,
  machine: { name: string; ip: string; bridgeUrl: string },
): "registered" | "already_current" {
  const text = existsSync(registryPath) ? readFileSync(registryPath, "utf8") : ""
  const blocks = parseRegistryBlocks(text)
  let existing = blocks.find((b) => b.ip === machine.ip)

  if (existing) {
    if (!existing.entry) {
      throw new FleetWriteError(
        "registry_write",
        `the existing registry entry for ${machine.ip} is malformed — fix it by hand (DEPLOY.md registration section)`,
      )
    }
    if (existing.entry.name !== machine.name) {
      throw new FleetConflictError(
        `conflict: ${machine.ip} is already registered to "${existing.entry.name}", not "${machine.name}" — refusing rather than overwriting`,
      )
    }
    if (existing.entry.bridgeUrl === machine.bridgeUrl && existing.entry.enabled) {
      return "already_current"
    }
    const lines = text.split("\n")
    let bridgeLine = -1
    let enabledLine = -1
    for (let i = existing.first; i <= existing.last; i += 1) {
      const key = lines[i].slice(0, lines[i].indexOf("=")).trim().toLowerCase()
      if (key === "bridge_url") bridgeLine = i
      if (key === "enabled") enabledLine = i
    }
    if (bridgeLine === -1) {
      lines.splice(existing.last + 1, 0, `bridge_url = "${machine.bridgeUrl}"`)
      existing = { ...existing, last: existing.last + 1 }
    } else {
      lines[bridgeLine] = `bridge_url = "${machine.bridgeUrl}"`
    }
    if (enabledLine === -1) {
      lines.splice(existing.last + 1, 0, "enabled = true")
    } else {
      lines[enabledLine] = "enabled = true"
    }
    atomicWrite(registryPath, lines.join("\n"))
    return "registered"
  }

  if (!NAME_RE.test(machine.name)) {
    throw new FleetWriteError(
      "registry_write",
      `machine name "${machine.name}" violates the registry reader's grammar [a-z0-9][a-z0-9-]{1,40}`,
    )
  }
  let out = text
  if (out && !out.endsWith("\n")) out += "\n"
  out += `\n[clients."${machine.ip}"]\nname = "${machine.name}"\nbridge_url = "${machine.bridgeUrl}"\nenabled = true\n`
  atomicWrite(registryPath, out)
  return "registered"
}

function gatewayFiles(paths: FleetPaths): string[] {
  const files = [paths.gateway]
  try {
    for (const profile of readdirSync(paths.profilesDir)) {
      const file = join(paths.profilesDir, profile, "config.yaml")
      if (existsSync(file)) files.push(file)
    }
  } catch {
    // no profiles dir — the main gateway config is enough
  }
  return files
}

function gatewayEntryBlock(key: string, url: string): string[] {
  return [
    `  ${key}:`,
    `    url: ${url}`,
    "    headers:",
    // canonical Host — the client's service 400s without it (DEPLOY.md)
    `      Host: 127.0.0.1:${key.startsWith("WindowsMCP") ? "8800" : "8888"}`,
    "    enabled: true",
  ]
}

function ensureGatewayEntries(file: string, name: string, host: string): boolean {
  const text = readFileSync(file, "utf8")
  const lines = text.split("\n")
  const msIdx = lines.findIndex((l) => /^mcp_servers:\s*$/.test(l))
  let changed = false

  for (const key of [`WindowsMCP-${name}`, `OfficeMCP-${name}`]) {
    const block = gatewayEntryBlock(key, `http://${host}:${key.startsWith("WindowsMCP") ? "18800" : "18888"}/sse`)
    let keyIdx = -1
    if (msIdx !== -1) {
      for (let i = msIdx + 1; i < lines.length; i += 1) {
        if (lines[i] === `  ${key}:`) {
          keyIdx = i
          break
        }
        if (/^\S/.test(lines[i])) break // next top-level key — mcp_servers ended
      }
    }
    if (keyIdx === -1) {
      if (msIdx === -1) {
        lines.push("mcp_servers:", ...block)
      } else {
        // insert at the END of the mcp_servers block — existing entries'
        // bytes stay a prefix of the file
        let insertAt = msIdx + 1
        for (let i = msIdx + 1; i < lines.length; i += 1) {
          if (/^\S/.test(lines[i])) break
          if (/^ {2,}\S/.test(lines[i])) insertAt = i + 1
        }
        lines.splice(insertAt, 0, ...block)
      }
      changed = true
    } else {
      let end = keyIdx + 1
      while (end < lines.length && /^ {4}/.test(lines[end])) end += 1
      end -= 1
      if (lines.slice(keyIdx, end + 1).join("\n") !== block.join("\n")) {
        lines.splice(keyIdx, end - keyIdx + 1, ...block)
        changed = true
      }
    }
  }

  if (changed) atomicWrite(file, lines.join("\n"))
  return changed
}

function removeGatewayEntries(file: string, name: string): boolean {
  const text = readFileSync(file, "utf8")
  const lines = text.split("\n")
  let changed = false
  for (const key of [`WindowsMCP-${name}`, `OfficeMCP-${name}`]) {
    let keyIdx = -1
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i] === `  ${key}:`) {
        keyIdx = i
        break
      }
    }
    if (keyIdx === -1) continue
    let end = keyIdx + 1
    while (end < lines.length && /^ {4}/.test(lines[end])) end += 1
    end -= 1
    let removeStart = keyIdx
    if (removeStart > 0 && lines[removeStart - 1] === "") removeStart -= 1
    lines.splice(removeStart, end - removeStart + 1)
    changed = true
  }
  if (changed) atomicWrite(file, lines.join("\n"))
  return changed
}

// R5 sanitization: refusal reasons carry the OS error CLASS, never raw OS
// messages or file paths (plan.md error-handling design). errno → class.
export function sanitizeErrno(err: unknown): string {
  const code = (err as NodeJS.ErrnoException)?.code
  switch (code) {
    case "EACCES":
    case "EPERM":
      return "permission denied"
    case "ENOENT":
      return "missing parent directory"
    case "EEXIST":
      return "lock contention"
    case "EISDIR":
      return "path is a directory"
    case "ENOSPC":
      return "no space left on device"
    case "EROFS":
      return "read-only file system"
    default:
      return "an IO error"
  }
}

export async function writeRegistration(
  paths: FleetPaths,
  machine: { name: string; ip: string; bridgeUrl: string },
): Promise<{ mode: "registered" | "already_current" }> {
  try {
    return await withRegistryLock(paths.registry, async () => {
      const registryMode = writeRegistryEntryLocked(paths.registry, machine)
      const host = new URL(machine.bridgeUrl).hostname
      let gatewayMode: "registered" | "already_current" = "already_current"
      for (const file of gatewayFiles(paths)) {
        try {
          if (ensureGatewayEntries(file, machine.name, host)) gatewayMode = "registered"
        } catch (err) {
          throw new FleetWriteError(
            "gateway_write",
            // honest partial, sanitized: registry IS written; the OS error
            // class rides the reason, never the config path or raw message
            `registry written; the gateway config could not be updated (${sanitizeErrno(err)}) — apply the DEPLOY.md registration block by hand`,
          )
        }
      }
      return {
        mode:
          registryMode === "already_current" && gatewayMode === "already_current" ? "already_current" : "registered",
      }
    })
  } catch (err) {
    if (err instanceof FleetWriteError || err instanceof FleetConflictError) throw err
    // raw IO from the registry path (or the lock) — the step + the OS error
    // class; never a path or raw OS message
    throw new FleetWriteError(
      "registry_write",
      `the registry could not be written (${sanitizeErrno(err)}) — the write is atomic, nothing was written`,
    )
  }
}

export async function setClientEnabled(
  paths: FleetPaths,
  ip: string,
  enabled: boolean,
): Promise<RegistryEntry> {
  return withRegistryLock(paths.registry, async () => {
    const text = readFileSync(paths.registry, "utf8")
    const blocks = parseRegistryBlocks(text)
    const block = blocks.find((b) => b.ip === ip)
    if (!block || !block.entry) throw new FleetUnknownIpError(`no registry entry for ${ip}`)
    const lines = text.split("\n")
    let enabledLine = -1
    for (let i = block.first; i <= block.last; i += 1) {
      const key = lines[i].slice(0, lines[i].indexOf("=")).trim().toLowerCase()
      if (key === "enabled") enabledLine = i
    }
    const value = `enabled = ${enabled}`
    if (enabledLine === -1) {
      lines.splice(block.last + 1, 0, value)
    } else {
      lines[enabledLine] = value
    }
    atomicWrite(paths.registry, lines.join("\n"))
    return { ...block.entry, enabled }
  })
}

export async function removeClient(paths: FleetPaths, ip: string): Promise<RegistryEntry> {
  const entry = await withRegistryLock(paths.registry, async () => {
    const text = readFileSync(paths.registry, "utf8")
    const blocks = parseRegistryBlocks(text)
    const block = blocks.find((b) => b.ip === ip)
    if (!block || !block.entry) throw new FleetUnknownIpError(`no registry entry for ${ip}`)
    const lines = text.split("\n")
    let removeStart = block.header
    if (removeStart > 0 && lines[removeStart - 1] === "") removeStart -= 1
    lines.splice(removeStart, block.last - removeStart + 1)
    atomicWrite(paths.registry, lines.join("\n"))
    return block.entry
  })
  for (const file of gatewayFiles(paths)) {
    try {
      removeGatewayEntries(file, entry.name)
    } catch (err) {
      throw new FleetWriteError(
        "gateway_write",
        `registry entry removed; the gateway config could not be cleaned (${sanitizeErrno(err)}) — remove the ${"WindowsMCP"}-/OfficeMCP- entries by hand per DEPLOY.md`,
      )
    }
  }
  return entry
}

export type BridgeHost = { form: "hostname"; host: string } | { form: "ip"; host: string }

export async function resolveBridgeHost(
  name: string,
  ip: string,
  opts: {
    dnsSuffix?: string
    lookup?: (host: string) => Promise<{ address: string }[]>
  } = {},
): Promise<BridgeHost> {
  const suffix = opts.dnsSuffix ?? process.env.FLEET_DNS_SUFFIX ?? "tvb-oa.tvb.org.hk"
  const fqdn = suffix ? `${name}.${suffix}` : name
  // forward resolution only — NEVER rDNS (the fleet VLAN's reverse records
  // are stale: 10.161.92.32 rDNS → A401-6190, verified 2026-12-02)
  const lookup =
    opts.lookup ?? ((host: string) => dns.promises.lookup(host, { all: true }))
  try {
    const addresses = await lookup(fqdn)
    if (addresses.some((a) => a.address === ip)) return { form: "hostname", host: fqdn }
  } catch {
    // resolver unavailable → the honest IP fallback
  }
  return { form: "ip", host: ip }
}

export async function restartGateway(
  bin: string = process.env.FLEET_HERMES_BIN ?? "hermes",
): Promise<{ ok: boolean; output: string }> {
  try {
    const { stdout } = await promisify(execFile)(bin, ["gateway", "restart", "-y", "--detach"], {
      timeout: 30_000,
    })
    return { ok: true, output: String(stdout).trim() }
  } catch (err) {
    return { ok: false, output: String((err as { stdout?: string })?.stdout ?? (err as Error).message).trim() }
  }
}

export function appendAuditRow(
  auditPath: string,
  row: { operation: string; actor: string; machine: string; outcome: string },
): void {
  mkdirSync(dirname(auditPath), { recursive: true })
  appendFileSync(auditPath, `${JSON.stringify({ ts: new Date().toISOString(), ...row })}\n`)
}
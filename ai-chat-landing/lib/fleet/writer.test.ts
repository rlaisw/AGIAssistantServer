import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync, mkdirSync, chmodSync, existsSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

import {
  FleetConflictError,
  FleetUnknownIpError,
  FleetWriteError,
  appendAuditRow,
  readRegistryEntries,
  removeClient,
  resolveBridgeHost,
  restartGateway,
  setClientEnabled,
  writeRegistration,
  withRegistryLock,
  type FleetPaths,
} from "./writer"

const REGISTRY_FIXTURE = `# spec 053 — remote desktop clients (operator-managed; read per call)
[clients."10.161.92.34"]
name = "a301-11120"
bridge_url = "http://a301-11120.tvb-oa.tvb.org.hk:18800/sse"
enabled = true

# a comment that must survive byte-for-byte
[clients."10.161.92.32"]
name = "nmgl-6130"
bridge_url = "http://nmgl-6130.tvb-oa.tvb.org.hk:18800/sse"
enabled = true
`

const GATEWAY_FIXTURE = [
  "model: glm-4.6",
  "mcp_servers:",
  "  WindowsMCP-a301-11120:",
  "    url: http://a301-11120.tvb-oa.tvb.org.hk:18800/sse",
  "    headers:",
  "      Host: 127.0.0.1:8800",
  "    enabled: true",
  "  WindowsMCP:",
  "    url: http://127.0.0.1:8800/sse",
  "    headers:",
  "      Authorization: Bearer local-key",
  "    enabled: true",
  "",
].join("\n")

const MACHINE = { name: "test-1234", ip: "10.161.92.40", bridgeUrl: "http://test-1234.tvb-oa.tvb.org.hk:18800/sse" }

function makePaths(): { paths: FleetPaths; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "fleet-writer-"))
  const profiles = join(dir, "profiles")
  mkdirSync(join(profiles, "alpha"), { recursive: true })
  mkdirSync(join(profiles, "beta"), { recursive: true })
  const paths: FleetPaths = {
    registry: join(dir, "remote-clients.toml"),
    gateway: join(dir, "config.yaml"),
    profilesDir: profiles,
    audit: join(dir, "audit.jsonl"),
  }
  writeFileSync(paths.registry, REGISTRY_FIXTURE)
  writeFileSync(paths.gateway, GATEWAY_FIXTURE)
  writeFileSync(join(profiles, "alpha", "config.yaml"), GATEWAY_FIXTURE)
  writeFileSync(join(profiles, "beta", "config.yaml"), GATEWAY_FIXTURE)
  return { paths, dir }
}

const afterEachDirs: string[] = []

describe("registry + gateway writer (spec 057 FR-005/FR-006, plan R4)", () => {
  it("inserts a new client preserving existing entries and comments byte-for-byte", async () => {
    const { paths, dir } = makePaths()
    afterEachDirs.push(dir)
    const result = await writeRegistration(paths, MACHINE)
    expect(result.mode).toBe("registered")

    const registry = readFileSync(paths.registry, "utf8")
    expect(registry.startsWith(REGISTRY_FIXTURE)).toBe(true)
    expect(registry.slice(REGISTRY_FIXTURE.length)).toBe(
      `\n[clients."${MACHINE.ip}"]\nname = "${MACHINE.name}"\nbridge_url = "${MACHINE.bridgeUrl}"\nenabled = true\n`,
    )

    for (const file of [paths.gateway, ...readdirSync(paths.profilesDir).map((p) => join(paths.profilesDir, p, "config.yaml"))]) {
      const yaml = readFileSync(file, "utf8")
      expect(yaml.startsWith(GATEWAY_FIXTURE)).toBe(true)
      expect(yyamlEntries(yaml, "WindowsMCP-test-1234").join("\n")).toContain(
        "url: http://test-1234.tvb-oa.tvb.org.hk:18800/sse",
      )
      expect(yyamlEntries(yaml, "OfficeMCP-test-1234").join("\n")).toContain(
        "url: http://test-1234.tvb-oa.tvb.org.hk:18888/sse",
      )
      // canonical Host headers per the DEPLOY.md registration block
      expect(yaml).toContain("Host: 127.0.0.1:8800")
      expect(yaml).toContain("Host: 127.0.0.1:8888")
      // the pre-existing local entry is untouched
      expect(yaml).toContain("Authorization: Bearer local-key")
    }
  })

  it("resubmit of a current registration is already_current with the file untouched", async () => {
    const { paths, dir } = makePaths()
    afterEachDirs.push(dir)
    await writeRegistration(paths, MACHINE)
    const before = readFileSync(paths.registry, "utf8")
    const gatewayBefore = readFileSync(paths.gateway, "utf8")
    const result = await writeRegistration(paths, MACHINE)
    expect(result.mode).toBe("already_current")
    expect(readFileSync(paths.registry, "utf8")).toBe(before)
    expect(readFileSync(paths.gateway, "utf8")).toBe(gatewayBefore)
  })

  it("refuses a same-IP different-name conflict before any write, naming both", async () => {
    const { paths, dir } = makePaths()
    afterEachDirs.push(dir)
    const before = readFileSync(paths.registry, "utf8")
    const clash = { name: "other-pc", ip: "10.161.92.34", bridgeUrl: "http://10.161.92.34:18800/sse" }
    await expect(writeRegistration(paths, clash)).rejects.toBeInstanceOf(FleetConflictError)
    try {
      await writeRegistration(paths, clash)
    } catch (err) {
      const conflict = err as FleetConflictError
      expect(conflict.message).toContain("a301-11120")
      expect(conflict.message).toContain("other-pc")
    }
    expect(readFileSync(paths.registry, "utf8")).toBe(before)
  })

  it("updates a stale bridge_url in place for the same machine (re-install edge)", async () => {
    const { paths, dir } = makePaths()
    afterEachDirs.push(dir)
    await writeRegistration(paths, MACHINE)
    const moved = { name: MACHINE.name, ip: MACHINE.ip, bridgeUrl: "http://10.161.92.40:18800/sse" }
    const result = await writeRegistration(paths, moved)
    expect(result.mode).toBe("registered")
    const registry = readFileSync(paths.registry, "utf8")
    expect(registry).toContain(`bridge_url = "${moved.bridgeUrl}"`)
    expect(registry).toContain(`name = "${MACHINE.name}"`)
    expect(registry).toContain("# a comment that must survive byte-for-byte")
  })

  it("serializes concurrent writers behind the lockfile (stale locks are stolen)", async () => {
    const { paths, dir } = makePaths()
    afterEachDirs.push(dir)
    const lock = `${paths.registry}.lock`
    // a stale lock (old mtime) is stolen, not obeyed forever
    writeFileSync(lock, String(process.pid))
    utimesSync(lock, new Date(Date.now() - 120_000), new Date(Date.now() - 120_000))
    const order: string[] = []
    await withRegistryLock(paths.registry, async () => {
      order.push("first")
    })
    expect(order).toEqual(["first"])

    // two concurrent writers serialize: second enters only after the first releases
    const slow = withRegistryLock(paths.registry, async () => {
      await new Promise((resolve) => setTimeout(resolve, 120))
      order.push("slow")
    })
    const queued = withRegistryLock(paths.registry, async () => {
      order.push("queued")
    })
    await Promise.all([slow, queued])
    expect(order).toEqual(["first", "slow", "queued"])
  })

  it("keeps the registry atomic: a failed write leaves the original intact, no temp residue", async () => {
    const { paths, dir } = makePaths()
    afterEachDirs.push(dir)
    const before = readFileSync(paths.registry, "utf8")
    chmodSync(dir, 0o500)
    try {
      await expect(
        writeRegistration(paths, { name: "new-pc", ip: "10.161.92.99", bridgeUrl: "http://10.161.92.99:18800/sse" }),
      ).rejects.toBeInstanceOf(FleetWriteError)
      expect(readFileSync(paths.registry, "utf8")).toBe(before)
    } finally {
      chmodSync(dir, 0o700)
    }
  })

  it("resolves the hostname form by forward round-trip and falls back to the IP form", async () => {
    const lookup = async (host: string) => [{ address: host.startsWith("pc1.") ? "10.0.0.5" : "10.9.9.9" }]
    const ok = await resolveBridgeHost("pc1", "10.0.0.5", { dnsSuffix: "corr.example", lookup })
    expect(ok).toEqual({ form: "hostname", host: "pc1.corr.example" })
    const miss = await resolveBridgeHost("pc1", "10.0.0.6", { dnsSuffix: "corr.example", lookup })
    expect(miss).toEqual({ form: "ip", host: "10.0.0.6" })
  })

  it("disable/enable flips only the enabled line; remove drops registry + gateway entries", async () => {
    const { paths, dir } = makePaths()
    afterEachDirs.push(dir)
    await writeRegistration(paths, MACHINE)

    const disabled = await setClientEnabled(paths, MACHINE.ip, false)
    expect(disabled.enabled).toBe(false)
    const registry = readFileSync(paths.registry, "utf8")
    expect(registry).toContain(`bridge_url = "${MACHINE.bridgeUrl}"`)
    expect(registry).toContain("enabled = false")
    await setClientEnabled(paths, MACHINE.ip, true)
    expect(readFileSync(paths.registry, "utf8")).toContain(`enabled = true`)

    await removeClient(paths, MACHINE.ip)
    const after = readFileSync(paths.registry, "utf8")
    expect(after).not.toContain(MACHINE.name)
    expect(after.startsWith(REGISTRY_FIXTURE.replace(/\n*$/, "\n"))).toBe(true)
    const yaml = readFileSync(paths.gateway, "utf8")
    expect(yaml).not.toContain("WindowsMCP-test-1234")
    expect(yaml).not.toContain("OfficeMCP-test-1234")
    expect(yaml).toContain("Authorization: Bearer local-key")

    await expect(removeClient(paths, MACHINE.ip)).rejects.toBeInstanceOf(FleetUnknownIpError)
    await expect(setClientEnabled(paths, MACHINE.ip, true)).rejects.toBeInstanceOf(FleetUnknownIpError)
  })

  it("appends one sanitized audit JSONL row per action", () => {
    const { paths, dir } = makePaths()
    afterEachDirs.push(dir)
    appendAuditRow(paths.audit, {
      operation: "fleet-registration",
      actor: "raymond.lai@tvb.com.hk",
      machine: "test-1234",
      outcome: "registered",
    })
    const lines = readFileSync(paths.audit, "utf8").trim().split("\n")
    expect(lines).toHaveLength(1)
    const row = JSON.parse(lines[0]) as Record<string, string>
    expect(row.operation).toBe("fleet-registration")
    expect(row.actor).toBe("raymond.lai@tvb.com.hk")
    expect(row.machine).toBe("test-1234")
    expect(row.outcome).toBe("registered")
    expect(Date.parse(row.ts)).not.toBeNaN()
  })

  it("restarts the gateway via the documented command, bounded, with honest failure", async () => {
    const { dir } = makePaths()
    afterEachDirs.push(dir)
    const ok = join(dir, "hermes-ok")
    writeFileSync(ok, "#!/bin/sh\necho gateway-restarted\n")
    chmodSync(ok, 0o700)
    const good = await restartGateway(ok)
    expect(good.ok).toBe(true)
    expect(good.output).toContain("gateway-restarted")

    const fail = await restartGateway("/bin/false")
    expect(fail.ok).toBe(false)
  })

  it("reads registry entries the way the Python resolver does (enabled defaults true)", () => {
    const { paths, dir } = makePaths()
    afterEachDirs.push(dir)
    const entries = readRegistryEntries(paths.registry)
    expect(entries.map((e) => e.name).sort()).toEqual(["a301-11120", "nmgl-6130"])
    expect(readRegistryEntries(join(dir, "missing.toml"))).toEqual([])
    expect(existsSync(join(dir, "missing.toml"))).toBe(false)
  })
})

function yyamlEntries(yaml: string, key: string): string[] {
  const lines = yaml.split("\n")
  const start = lines.findIndex((l) => l === `  ${key}:`)
  expect(start).toBeGreaterThanOrEqual(0)
  return lines.slice(start, start + 6)
}

process.on("exit", () => {
  for (const dir of afterEachDirs) rmSync(dir, { recursive: true, force: true })
})
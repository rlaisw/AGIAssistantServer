import { createServer, type Server } from "node:http"
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, chmodSync, existsSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { loadAuthConfig } from "@/lib/auth/config"
import type { Identity } from "@/lib/auth/claims"
import { resetStoreForTests, getStore } from "@/lib/auth/session-store"
import { applyTestEnv, startFakeIdp, TEST_TENANT_ID, type FakeIdp } from "@/tests/support/fake-idp"

import { GET, POST } from "./route"
import { DELETE, PATCH } from "./[ip]/route"

let idp: FakeIdp
const dirs: string[] = []
const servers: Server[] = []

beforeAll(async () => {
  idp = await startFakeIdp()
})

afterAll(async () => {
  await idp.close()
  for (const server of servers) await new Promise<void>((resolve) => server.close(() => resolve()))
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

const OPERATOR = "raymond.lai@tvb.com.hk"
const NON_OPERATOR = "bill.test@tvb.com.hk"

const GATEWAY_FIXTURE = [
  "model: glm-4.6",
  "mcp_servers:",
  "  WindowsMCP-a301-11120:",
  "    url: http://a301-11120.tvb-oa.tvb.org.hk:18800/sse",
  "    headers:",
  "      Host: 127.0.0.1:8800",
  "    enabled: true",
  "",
].join("\n")

type FleetPaths = {
  registry: string
  gateway: string
  profilesDir: string
  audit: string
}

function makeFleetDir(): { dir: string; paths: FleetPaths } {
  const dir = mkdtempSync(join(tmpdir(), "fleet-route-"))
  dirs.push(dir)
  const paths = {
    registry: join(dir, "remote-clients.toml"),
    gateway: join(dir, "config.yaml"),
    profilesDir: join(dir, "profiles"),
    audit: join(dir, "audit.jsonl"),
  }
  mkdirSync(paths.profilesDir)
  writeFileSync(paths.gateway, GATEWAY_FIXTURE)
  return { dir, paths }
}

function sessionCookie(email: string): string {
  resetStoreForTests()
  const identity: Identity = {
    oid: `11111111-1111-4111-8111-${email.replace(/[^0-9]/g, "").padEnd(12, "0").slice(0, 12)}`,
    tid: TEST_TENANT_ID,
    email,
    emailSource: "email",
    displayName: email.split("@")[0],
    signedInAt: new Date().toISOString(),
  }
  const session = getStore().createSession(identity)
  return `hermes_session=${session.handle}`
}

async function livePorts(): Promise<{ win: number; office: number }> {
  const server = createServer((req, res) => res.writeHead(200).end("ok"))
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
  servers.push(server)
  const port = (server.address() as { port: number }).port
  return { win: port, office: port }
}

function applyEnv(paths: FleetPaths, overrides: Record<string, string> = {}): void {
  applyTestEnv(idp)
  const env: Record<string, string> = {
    FLEET_REGISTRY_PATH: paths.registry,
    FLEET_GATEWAY_CONFIG: paths.gateway,
    FLEET_PROFILES_DIR: paths.profilesDir,
    FLEET_AUDIT_PATH: paths.audit,
    // route-level tests stay on loopback names ("localhost" resolves to
    // 127.0.0.1 everywhere) — never the real fleet resolver
    FLEET_DNS_SUFFIX: "",
    FLEET_HERMES_BIN: "/bin/true",
    FLEET_PROBE_TIMEOUT_MS: "1500",
    ...overrides,
  }
  for (const [key, value] of Object.entries(env)) process.env[key] = value
}

const snippet = (name: string, ip: string): string =>
  `[clients."${ip}"]\nname = "${name}"\nbridge_url = "http://${ip}:18800/sse"\nenabled = true`

const post = (cookie: string | null, body: unknown): Promise<Response> =>
  POST(
    new Request("http://localhost:3000/api/fleet/registration", {
      method: "POST",
      headers: cookie ? { cookie } : {},
      body: JSON.stringify(body),
    }),
  )

const get = (cookie: string | null): Promise<Response> =>
  GET(new Request("http://localhost:3000/api/fleet/registration", { headers: cookie ? { cookie } : {} }))

const auditLines = (paths: FleetPaths): Record<string, string>[] =>
  readFileSync(paths.audit, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))

// name "localhost" with an empty DNS suffix forward-resolves to 127.0.0.1,
// the snippet's origin IP — the hostname form, deterministically
const HOSTNAME_SNIPPET = snippet("localhost", "127.0.0.1")

describe("GET/POST /api/fleet/registration (spec 057, the R5 matrix)", () => {
  it("refuses anonymous calls with 401 signin_required", async () => {
    const { paths } = makeFleetDir()
    applyEnv(paths)
    const res = await post(null, { snippet: HOSTNAME_SNIPPET })
    expect(res.status).toBe(401)
    const body = (await res.json()) as { ok: boolean; error: string; steps: { status: string }[] }
    expect(body).toMatchObject({ ok: false, error: "signin_required" })
    expect(body.steps.every((s) => s.status === "skipped")).toBe(true)
  })

  it("refuses signed-in non-operators with 403 role_required", async () => {
    const { paths } = makeFleetDir()
    applyEnv(paths, { OPERATOR_EMAILS: OPERATOR })
    const res = await post(sessionCookie(NON_OPERATOR), { snippet: HOSTNAME_SNIPPET })
    expect(res.status).toBe(403)
    const body = (await res.json()) as { ok: boolean; error: string }
    expect(body).toMatchObject({ ok: false, error: "role_required" })
  })

  it("registers a fresh client: six steps pass, hostname form, audit row", async () => {
    const { paths } = makeFleetDir()
    const ports = await livePorts()
    applyEnv(paths, {
      OPERATOR_EMAILS: OPERATOR,
      FLEET_PROBE_WIN_PORT: String(ports.win),
      FLEET_PROBE_OFFICE_PORT: String(ports.office),
    })
    const res = await post(sessionCookie(OPERATOR), { snippet: HOSTNAME_SNIPPET })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      ok: boolean
      mode: string
      bridgeForm: string
      machine: { name: string; ip: string; bridgeUrl: string }
      steps: { name: string; status: string }[]
    }
    expect(body.ok).toBe(true)
    expect(body.mode).toBe("registered")
    expect(body.bridgeForm).toBe("hostname")
    expect(body.machine).toEqual({
      name: "localhost",
      ip: "127.0.0.1",
      bridgeUrl: "http://localhost:18800/sse",
    })
    expect(body.steps).toHaveLength(6)
    expect(body.steps.every((s) => s.status === "pass")).toBe(true)

    const registry = readFileSync(paths.registry, "utf8")
    expect(registry).toContain(`bridge_url = "http://localhost:18800/sse"`)
    const yaml = readFileSync(paths.gateway, "utf8")
    expect(yaml).toContain("  WindowsMCP-localhost:")
    expect(yaml).toContain("    url: http://localhost:18800/sse")
    expect(yaml).toContain("  OfficeMCP-localhost:")
    expect(yaml).toContain("    url: http://localhost:18888/sse")

    const rows = auditLines(paths)
    expect(rows.at(-1)).toMatchObject({
      operation: "fleet-registration",
      actor: OPERATOR,
      machine: "localhost",
      outcome: "registered",
    })
  })

  it("resubmit of a current registration is already_current — no restart churn, file untouched", async () => {
    const { paths } = makeFleetDir()
    const ports = await livePorts()
    const restartMarker = join(paths.profilesDir, "restart-marker")
    const hermesStub = join(paths.profilesDir, "hermes-stub")
    writeFileSync(hermesStub, `#!/bin/sh\ntouch ${restartMarker}\n`)
    chmodSync(hermesStub, 0o700)
    applyEnv(paths, {
      OPERATOR_EMAILS: OPERATOR,
      FLEET_PROBE_WIN_PORT: String(ports.win),
      FLEET_PROBE_OFFICE_PORT: String(ports.office),
      FLEET_HERMES_BIN: hermesStub,
    })
    await post(sessionCookie(OPERATOR), { snippet: HOSTNAME_SNIPPET })
    expect(existsSync(restartMarker)).toBe(true)
    const restartsAfter = statSync(restartMarker).mtimeMs
    const before = readFileSync(paths.registry, "utf8")

    const res = await post(sessionCookie(OPERATOR), { snippet: HOSTNAME_SNIPPET })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      ok: boolean
      mode: string
      steps: { name: string; status: string }[]
    }
    expect(body.ok).toBe(true)
    expect(body.mode).toBe("already_current")
    expect(readFileSync(paths.registry, "utf8")).toBe(before)
    expect(statSync(restartMarker).mtimeMs).toBe(restartsAfter) // no second restart
    expect(body.steps.find((s) => s.name === "restart")?.status).toBe("skipped")
  })

  it("refuses each parser class before any write (400s)", async () => {
    const { paths } = makeFleetDir()
    applyEnv(paths, { OPERATOR_EMAILS: OPERATOR })
    const cookie = sessionCookie(OPERATOR)

    const badName = await post(cookie, { snippet: snippet("Test_1234", "10.161.92.40") })
    expect(badName.status).toBe(400)
    const badNameBody = (await badName.json()) as { ok: boolean; mode: string; error: string; reason: string }
    expect(badNameBody).toMatchObject({ ok: false, mode: "refused", error: "snippet_invalid" })
    expect(badNameBody.reason).toContain("Test_1234")

    const extra = await post(cookie, {
      snippet: `${snippet("test-1234", "10.161.92.40")}\napi_key = "super-secret"`,
    })
    expect(extra.status).toBe(400)
    const extraBody = (await extra.json()) as { error: string; reason: string }
    expect(extraBody.error).toBe("extra_fields_refused")
    expect(extraBody.reason).not.toContain("super-secret")

    const mismatch = await post(cookie, {
      snippet: `[clients."10.161.92.40"]\nname = "test-1234"\nbridge_url = "http://10.99.99.99:18800/sse"\nenabled = true`,
    })
    expect(mismatch.status).toBe(400)
    expect(await mismatch.json()).toMatchObject({ ok: false, error: "snippet_mismatch" })

    expect(existsSync(paths.registry)).toBe(false) // nothing written by any refusal
  })

  it("refuses an IP registered to another machine with 409 conflict, both named, nothing written", async () => {
    const { paths } = makeFleetDir()
    writeFileSync(
      paths.registry,
      `[clients."127.0.0.1"]\nname = "a301-11120"\nbridge_url = "http://localhost:18800/sse"\nenabled = true\n`,
    )
    const ports = await livePorts()
    applyEnv(paths, {
      OPERATOR_EMAILS: OPERATOR,
      FLEET_PROBE_WIN_PORT: String(ports.win),
      FLEET_PROBE_OFFICE_PORT: String(ports.office),
    })
    const before = readFileSync(paths.registry, "utf8")
    const res = await post(sessionCookie(OPERATOR), { snippet: HOSTNAME_SNIPPET })
    expect(res.status).toBe(409)
    const body = (await res.json()) as { error: string; reason: string }
    expect(body.error).toBe("conflict")
    expect(body.reason).toContain("a301-11120")
    expect(body.reason).toContain("localhost")
    expect(readFileSync(paths.registry, "utf8")).toBe(before)
    expect(auditLines(paths).at(-1)).toMatchObject({
      operation: "fleet-registration",
      outcome: expect.stringContaining("refused"),
    })
  })

  it("refuses unreachable bridges with 502 naming bridge+port+recovery, nothing written", async () => {
    const { paths } = makeFleetDir()
    applyEnv(paths, {
      OPERATOR_EMAILS: OPERATOR,
      // loopback, port closed — an instant refusal, never a real LAN target
      FLEET_PROBE_WIN_PORT: "1",
      FLEET_PROBE_OFFICE_PORT: "1",
    })
    const res = await post(sessionCookie(OPERATOR), { snippet: snippet("test-1234", "127.0.0.1") })
    expect(res.status).toBe(502)
    const body = (await res.json()) as { error: string; reason: string; recovery: string }
    expect(body.error).toBe("bridge_unreachable")
    expect(body.reason).toContain("127.0.0.1:1")
    expect(body.recovery).toContain("schtasks /run /tn windows-mcp-server")
    expect(existsSync(paths.registry)).toBe(false)
    expect(auditLines(paths).at(-1)).toMatchObject({
      operation: "fleet-registration",
      outcome: expect.stringContaining("refused"),
    })
  })

  it("refuses a failed registry write with 500 — atomic, nothing written", async () => {
    const { paths } = makeFleetDir()
    const ports = await livePorts()
    applyEnv(paths, {
      OPERATOR_EMAILS: OPERATOR,
      FLEET_REGISTRY_PATH: join(paths.profilesDir, "no-such-dir", "remote-clients.toml"),
      FLEET_PROBE_WIN_PORT: String(ports.win),
      FLEET_PROBE_OFFICE_PORT: String(ports.office),
    })
    const res = await post(sessionCookie(OPERATOR), { snippet: HOSTNAME_SNIPPET })
    expect(res.status).toBe(500)
    const body = (await res.json()) as { ok: boolean; error: string; reason: string; steps: { name: string; status: string }[] }
    expect(body.error).toBe("registry_write_failed")
    expect(body.steps.find((s) => s.name === "registry_write")?.status).toBe("fail")
    expect(body.steps.slice(3).every((s) => s.status === "skipped")).toBe(true)
  })

  it("never leaks an OS path or raw OS error into any refusal reason (R5 sanitization)", async () => {
    // R5/plan.md: every response reason carries the OS error CLASS, never a
    // path or raw OS message — EACCES/ENOENT must not reach the operator
    const { paths } = makeFleetDir()
    const ports = await livePorts()
    const cookie = sessionCookie(OPERATOR)
    const cases: { label: string; env: Record<string, string>; snippet: string }[] = [
      {
        label: "registry write failure",
        env: {
          OPERATOR_EMAILS: OPERATOR,
          FLEET_REGISTRY_PATH: join(paths.profilesDir, "no-such-dir", "remote-clients.toml"),
          FLEET_PROBE_WIN_PORT: String(ports.win),
          FLEET_PROBE_OFFICE_PORT: String(ports.office),
        },
        snippet: HOSTNAME_SNIPPET,
      },
      {
        label: "gateway write failure",
        env: {
          OPERATOR_EMAILS: OPERATOR,
          FLEET_GATEWAY_CONFIG: paths.profilesDir, // a directory — EISDIR
          FLEET_PROBE_WIN_PORT: String(ports.win),
          FLEET_PROBE_OFFICE_PORT: String(ports.office),
        },
        snippet: HOSTNAME_SNIPPET,
      },
    ]
    for (const { label, env, snippet } of cases) {
      applyEnv(paths, env)
      const res = await post(cookie, { snippet })
      const body = (await res.json()) as { reason?: string; steps?: { reason?: string }[] }
      const reasons = [
        ...(body.reason ? [body.reason] : []),
        ...(body.steps ?? []).map((step) => step.reason ?? "").filter(Boolean),
      ]
      expect(reasons.length, label).toBeGreaterThan(0)
      for (const reason of reasons) {
        // the tmp fixture path is the leak oracle: its absolute form must
        // never appear; errno words (EACCES/ENOENT/EISDIR) must not either
        expect(reason, `${label}: ${reason}`).not.toContain(paths.registry)
        expect(reason, `${label}: ${reason}`).not.toContain(paths.profilesDir)
        expect(reason, `${label}: ${reason}`).not.toMatch(/\bEACCES\b|\bENOENT\b|\bEISDIR\b|\bEPERM\b/)
      }
    }
  })

  it("reports a gateway-write failure as the honest partial: registry written, gateway not", async () => {
    const { paths } = makeFleetDir()
    const ports = await livePorts()
    applyEnv(paths, {
      OPERATOR_EMAILS: OPERATOR,
      FLEET_GATEWAY_CONFIG: paths.profilesDir, // a directory — the write must fail
      FLEET_PROBE_WIN_PORT: String(ports.win),
      FLEET_PROBE_OFFICE_PORT: String(ports.office),
    })
    const res = await post(sessionCookie(OPERATOR), { snippet: HOSTNAME_SNIPPET })
    expect(res.status).toBe(500)
    const body = (await res.json()) as { ok: boolean; error: string; reason: string; recovery: string }
    expect(body.error).toBe("gateway_write_failed")
    expect(body.reason).toContain("registry written")
    expect(body.recovery).toContain("hermes gateway restart -y --detach")
    expect(readFileSync(paths.registry, "utf8")).toContain(`name = "localhost"`) // the partial is real
  })

  it("reports a restart failure as a 200 partial with the manual command", async () => {
    const { paths } = makeFleetDir()
    const ports = await livePorts()
    applyEnv(paths, {
      OPERATOR_EMAILS: OPERATOR,
      FLEET_PROBE_WIN_PORT: String(ports.win),
      FLEET_PROBE_OFFICE_PORT: String(ports.office),
      FLEET_HERMES_BIN: "/bin/false",
    })
    const res = await post(sessionCookie(OPERATOR), { snippet: HOSTNAME_SNIPPET })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      ok: boolean
      mode: string
      steps: { name: string; status: string; reason?: string }[]
    }
    expect(body.ok).toBe(false)
    expect(body.mode).toBe("partial")
    const restart = body.steps.find((s) => s.name === "restart")
    expect(restart?.status).toBe("fail")
    expect(restart?.reason).toContain("gateway restart -y --detach")
    expect(body.steps.find((s) => s.name === "verify")?.status).toBe("skipped")
    expect(readFileSync(paths.registry, "utf8")).toContain(`name = "localhost"`)
  })

  it("reports a verify failure as a 200 partial naming what to re-run", async () => {
    const { paths } = makeFleetDir()
    // answers the probe pair, then goes silent — the verify re-probe times out
    let answered = 0
    const server = createServer((req, res) => {
      answered += 1
      if (answered > 2) return // silence: no response — bounded by the probe timeout
      res.writeHead(200).end("ok")
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
    servers.push(server)
    const port = (server.address() as { port: number }).port
    applyEnv(paths, {
      OPERATOR_EMAILS: OPERATOR,
      FLEET_PROBE_WIN_PORT: String(port),
      FLEET_PROBE_OFFICE_PORT: String(port),
      FLEET_PROBE_TIMEOUT_MS: "400",
    })
    const res = await post(sessionCookie(OPERATOR), { snippet: HOSTNAME_SNIPPET })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      ok: boolean
      mode: string
      steps: { name: string; status: string; reason?: string }[]
    }
    expect(body.ok).toBe(false)
    expect(body.mode).toBe("partial")
    const verify = body.steps.find((s) => s.name === "verify")
    expect(verify?.status).toBe("fail")
    expect(verify?.reason).toContain("re-run")
  })

  it("lists the fleet for the operator (and gates 401/403)", async () => {
    const { paths } = makeFleetDir()
    writeFileSync(
      paths.registry,
      `[clients."10.161.92.34"]\nname = "a301-11120"\nbridge_url = "http://a301-11120.tvb-oa.tvb.org.hk:18800/sse"\nenabled = true\n`,
    )
    applyEnv(paths, { OPERATOR_EMAILS: OPERATOR })

    const anonymous = await get(null)
    expect(anonymous.status).toBe(401)
    const nonOperator = await get(sessionCookie(NON_OPERATOR))
    expect(nonOperator.status).toBe(403)

    const res = await get(sessionCookie(OPERATOR))
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      clients: { ip: string; name: string; bridgeUrl: string; enabled: boolean }[]
    }
    expect(body.clients).toEqual([
      {
        ip: "10.161.92.34",
        name: "a301-11120",
        bridgeUrl: "http://a301-11120.tvb-oa.tvb.org.hk:18800/sse",
        enabled: true,
      },
    ])
  })

  it("gates PATCH/DELETE and runs the disable/enable/remove lifecycle with audit", async () => {
    const { paths } = makeFleetDir()
    const ports = await livePorts()
    applyEnv(paths, {
      OPERATOR_EMAILS: OPERATOR,
      FLEET_PROBE_WIN_PORT: String(ports.win),
      FLEET_PROBE_OFFICE_PORT: String(ports.office),
    })
    const cookie = sessionCookie(OPERATOR)
    await post(cookie, { snippet: HOSTNAME_SNIPPET })

    const call = (method: "PATCH" | "DELETE", ip: string, body: unknown, session: string | null): Promise<Response> => {
      const route = method === "PATCH" ? PATCH : DELETE
      return route(
        new Request("http://localhost:3000/x", {
          method,
          headers: session ? { cookie: session } : {},
          body: body ? JSON.stringify(body) : undefined,
        }),
        { params: Promise.resolve({ ip }) },
      )
    }

    const anonymous = await call("PATCH", "127.0.0.1", { enabled: false }, null)
    expect(anonymous.status).toBe(401)
    const nonOperator = await call("DELETE", "127.0.0.1", undefined, sessionCookie(NON_OPERATOR))
    expect(nonOperator.status).toBe(403)

    // sessionCookie() resets the store — mint the operator handle fresh for
    // the lifecycle (the earlier handle died with the reset)
    const freshCookie = sessionCookie(OPERATOR)
    const disabled = await call("PATCH", "127.0.0.1", { enabled: false }, freshCookie)
    expect(disabled.status).toBe(200)
    expect(readFileSync(paths.registry, "utf8")).toContain("enabled = false")
    expect(auditLines(paths).at(-1)).toMatchObject({ operation: "fleet-disable", outcome: "disabled" })

    const enabled = await call("PATCH", "127.0.0.1", { enabled: true }, freshCookie)
    expect(enabled.status).toBe(200)
    expect(readFileSync(paths.registry, "utf8")).toContain("enabled = true")

    const removed = await call("DELETE", "127.0.0.1", undefined, freshCookie)
    expect(removed.status).toBe(200)
    expect(readFileSync(paths.registry, "utf8")).not.toContain(`name = "localhost"`)
    expect(readFileSync(paths.gateway, "utf8")).not.toContain("WindowsMCP-localhost:")
    expect(auditLines(paths).at(-1)).toMatchObject({ operation: "fleet-remove", outcome: "removed" })

    const unknown = await call("DELETE", "127.0.0.1", undefined, freshCookie)
    expect(unknown.status).toBe(404)
  })

  it("keeps the identity seam intact (no-store on responses)", async () => {
    const { paths } = makeFleetDir()
    applyEnv(paths)
    const res = await get(null)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(loadAuthConfig().cookiePrefix).toBe("")
  })
})
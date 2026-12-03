#!/usr/bin/env node
// Spec 054 T025: owner-present client-installer acceptance harness.
//   cd ai-chat-landing && RUN_CLIENT_INSTALL_CHECK=1 node scripts/client-install-check.mjs --client <ip>
// Phases (quickstart.md): route artifact -> live install -> reboot persistence ->
// idempotent re-run -> stale-pin upgrade -> failure drills. Everything that
// cannot be probed from the host is a guided operator prompt recorded y/n;
// the printed verdict is the acceptance record. No secrets are read or printed.

import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import net from "node:net"
import { argv, env, exit } from "node:process"
import { fileURLToPath } from "node:url"

const CLIENT = (argv.find((a) => a.startsWith("--client")) || "").split("=")[1]
  || argv[argv.indexOf("--client") + 1] || ""
const ALLOWED = env.RUN_CLIENT_INSTALL_CHECK === "1"
const APP = env.CLIENT_INSTALL_CHECK_APP || "http://localhost:3000"
const REPO_INSTALLER = fileURLToPath(new URL("../../windows/client-install.ps1", import.meta.url))

if (!ALLOWED || argv.includes("--help") || argv.includes("-h")) {
  console.log(JSON.stringify({
    status: "skipped",
    reason: "owner-present opt-in required",
    usage: "cd ai-chat-landing && RUN_CLIENT_INSTALL_CHECK=1 node scripts/client-install-check.mjs --client <client-ip>",
    effects: "none without the gate: no Chrome, Dify, or client connections made",
  }))
  exit(0)
}

const evidence = { status: "running", client: CLIENT || null, cases: [] }
const record = (name, pass, detail) => {
  evidence.cases.push({ name, pass, detail })
  console.log(`[${pass ? "PASS" : "FAIL"}] ${name}${detail ? `: ${detail}` : ""}`)
}

async function probeTcp(host, port, timeoutMs = 4000) {
  return await new Promise((resolve) => {
    const s = net.createConnection({ host, port })
    const done = (ok) => { s.destroy(); resolve(ok) }
    s.setTimeout(timeoutMs, () => done(false))
    s.once("connect", () => done(true))
    s.once("error", () => done(false))
  })
}

async function ask(question) {
  process.stdout.write(`${question} [y/N] `)
  const chunk = await new Promise((resolve) =>
    process.stdin.once("data", resolve))
  const a = chunk.toString().trim().toLowerCase()
  return a === "y" || a === "yes"
}

// 1. the chat-UI route serves byte-identical repo installer bytes
try {
  const res = await fetch(`${APP}/api/client-app/install.ps1`)
  const served = Buffer.from(await res.arrayBuffer())
  const want = await readFile(REPO_INSTALLER)
  const headersOk = res.headers.get("content-disposition")?.startsWith("attachment;")
    && res.headers.get("cache-control") === "no-store"
  record("route: serves installer as attachment/no-store",
    res.status === 200 && headersOk, `status=${res.status}`)
  record("route: served bytes == repo installer",
    served.equals(want), `sha256=${createHash("sha256").update(served).digest("hex").slice(0, 12)}`)
} catch (err) {
  record("route: serves installer", false, String(err))
}

// 2. pre-install probe of the target client (if given)
if (CLIENT) {
  const pre18800 = await probeTcp(CLIENT, 18800)
  const pre18888 = await probeTcp(CLIENT, 18888)
  evidence.preInstall = { "18800": pre18800, "18888": pre18888 }
  console.log(`client ${CLIENT}: bridge pre-install 18800=${pre18800} 18888=${pre18888}`)
}

// 3. guided install (download link -> elevated run)
console.log("\nOn the client: open the chat UI, ask to enable the machine for AGI")
console.log("Assistant desktop control, click [Install AGI Assistant Client App],")
console.log("then run in an elevated PowerShell:")
console.log('  powershell -NoProfile -ExecutionPolicy Bypass -File .\\install.ps1')
record("install: per-component summary printed, RESULT: OK, exit code 0",
  await ask("Did the installer print all-PASS/REPAIRED and RESULT: OK?"))

if (CLIENT) {
  const post = await probeTcp(CLIENT, 18800)
  const post2 = await probeTcp(CLIENT, 18888)
  record("install: bridges reachable from the service host", post && post2,
    `18800=${post} 18888=${post2}`)
}

// 4. reboot persistence (SC-007)
console.log("\nReboot the client now; wait for it to come back.")
await new Promise((r) => setTimeout(r, 5000))
const answer = await ask("Reboot done?")
if (CLIENT && answer) {
  const a = await probeTcp(CLIENT, 18800)
  const b = await probeTcp(CLIENT, 18888)
  record("reboot: bridges answer again after reboot (hidden)", a && b, `18800=${a} 18888=${b}`)
}
record("reboot: zero visible MCP console windows on the desktop",
  await ask("After the reboot: no console window for any MCP component visible?"))

// 5. idempotent re-run (SC-003)
console.log("\nRe-run the installer once more on the installed client.")
record("re-run: all-PASS, no duplicates, fast (<2 min)",
  await ask("Second run: all-PASS, no duplicate tasks/rules, under ~2 minutes?"))

// 6. stale-pin upgrade drill (SC-004)
console.log("\nStale-pin drill: replace C:\\ProgramData\\agentic-rag\\health\\health-check.ps1")
console.log("with any older/different copy, re-run the installer once.")
record("stale pin: installer reported the upgrade (REPAIRED) and RESULT: OK",
  await ask("Did the installer repair the stale script in place and report OK?"))

// 7. failure drills (US4)
console.log("\nFailure drills (fresh VM recommended): run without elevation, then")
console.log("with the org package source unreachable.")
record("drill: non-elevated run refused honestly, nothing installed",
  await ask("Non-elevated: refused with the re-run hint, exit non-zero, nothing changed?"))
record("drill: unreachable source named the component, dependents SKIPped",
  await ask("Source down: named FAIL + SKIP propagation, RESULT: PARTIAL/FAILED?"))

evidence.status = evidence.cases.every((c) => c.pass) ? "ok" : "failed"
console.log(`\nVERDICT: ${evidence.status.toUpperCase()} — paste this JSON as the acceptance record:`)
console.log(JSON.stringify(evidence, null, 2))
exit(evidence.status === "ok" ? 0 : 1)
#!/usr/bin/env node
// Spec 057 T026/T015/T018: owner-present Fleet Registration acceptance harness.
//   cd ai-chat-landing && RUN_FLEET_REGISTRATION_CHECK=1 node scripts/fleet-registration-check.mjs
// Chrome CDP :9240 + the app on :3000 (FLEET_CHECK_APP to override). The
// deterministic parts (gate redirect, register, idempotency, lifecycle,
// audit rows) are CDP-driven; everything that needs the owner's hands
// (sign-in, a fresh client's real snippet, the completion-record chat) is a
// guided prompt recorded y/n — the printed verdict is the acceptance
// record. No secrets are read or printed.

import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { argv, env, exit } from "node:process"
import { join } from "node:path"

const ALLOWED = env.RUN_FLEET_REGISTRATION_CHECK === "1"
const APP = env.FLEET_CHECK_APP ?? "http://localhost:3000"
const CDP = "http://localhost:9240"
const PAGE = `${APP}/fleet/registration`
const AUDIT = env.FLEET_AUDIT_PATH
  ?? join(homedir(), ".config", "agentic-rag-mcp", "hermes-mcp", "audit.jsonl")
const OPERATOR_EMAIL = (env.FLEET_CHECK_OPERATOR_EMAIL ?? "raymond.lai@tvb.com.hk").toLowerCase()

if (!ALLOWED || argv.includes("--help") || argv.includes("-h")) {
  console.log(JSON.stringify({
    status: "skipped",
    reason: "owner-present opt-in required",
    usage: "cd ai-chat-landing && RUN_FLEET_REGISTRATION_CHECK=1 node scripts/fleet-registration-check.mjs",
    effects: "none without the gate: no Chrome, registry, gateway, or audit access",
  }))
  exit(0)
}

const evidence = { status: "running", cases: [] }
const record = (name, pass, detail) => {
  evidence.cases.push({ name, pass, detail })
  console.log(`[${pass ? "PASS" : "FAIL"}] ${name}${detail ? `: ${detail}` : ""}`)
}
const require2 = (ok, message) => {
  if (!ok) throw new Error(message)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function ask(question) {
  process.stdout.write(`${question} [y/N] `)
  const chunk = await new Promise((resolve) => process.stdin.once("data", resolve))
  const answer = chunk.toString().trim().toLowerCase()
  return answer === "y" || answer === "yes"
}
const askFail = async (name, question) => record(name, await ask(question), "owner-attested")

let ws = null
let seq = 0
const pending = new Map()
async function connectCDP() {
  await fetch(`${CDP}/json/version`, { signal: AbortSignal.timeout(10_000) })
    .then((r) => r.json())
    .catch(() => { throw new Error("Chrome CDP :9240 is unreachable") })
  const home = await fetch(APP, { signal: AbortSignal.timeout(10_000) }).then((r) => r.status).catch(() => 0)
  require2(home === 200, "the app is not serving HTTP 200")
  const tab = await fetch(`${CDP}/json/new`, { method: "PUT", signal: AbortSignal.timeout(10_000) }).then((r) => r.json())
  ws = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("CDP websocket timed out")), 20_000)
    ws.onopen = () => { clearTimeout(timer); resolve() }
    ws.onerror = () => { clearTimeout(timer); reject(new Error("CDP websocket connection failed")) }
  })
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    const waiter = pending.get(message.id)
    if (waiter) {
      clearTimeout(waiter.timer)
      pending.delete(message.id)
      waiter.resolve(message)
    }
  }
}
function sendCDP(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`CDP timeout: ${method}`))
    }, 20_000)
    pending.set(id, { resolve, timer })
    ws.send(JSON.stringify({ id, method, params }))
  })
}
async function evalJS(expression) {
  const result = await sendCDP("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
  if (result.error || result.exceptionDetails) throw new Error("browser evaluation failed")
  return result.result.result.value
}

const currentUrl = async () => evalJS("location.href")

async function navigateToFleet() {
  await sendCDP("Page.navigate", { url: PAGE })
  await sleep(500)
}

async function pageState() {
  return evalJS(`(() => {
    const text = document.body.textContent || ""
    return {
      url: location.href,
      hasPasteField: !!document.querySelector('textarea[aria-label="Registration snippet"]'),
      roleCard: text.includes("Operators only"),
      unconfigured: text.includes("Sign-in is not configured"),
    }
  })()`)
}

async function registerAndWait() {
  const started = Date.now()
  await evalJS(`(() => {
    const button = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Register')
    if (!button) return false
    button.click()
    return true
  })()`)
  const deadline = started + 40_000
  for (;;) {
    const result = await evalJS(`(() => {
      const panel = document.querySelector('[data-testid="fleet-result"]')
      if (!panel) return null
      const text = panel.textContent || ""
      return {
        okBadge: text.includes('✓ all steps passed'),
        failedSteps: [...panel.querySelectorAll('li')].filter(li => li.textContent.includes('✗')).map(li => li.textContent.trim()),
      }
    })()`)
    if (result) return { ...result, seconds: (Date.now() - started) / 1000 }
    require2(Date.now() < deadline, "registration did not render a checklist within 40 s")
    await sleep(300)
  }
}

async function setSnippet(text) {
  await evalJS(`(() => {
    const ta = document.querySelector('textarea[aria-label="Registration snippet"]')
    if (!ta) return false
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    set.call(ta, ${JSON.stringify(text)})
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
}

async function auditRows() {
  try {
    return (await readFile(AUDIT, "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))
  } catch {
    return []
  }
}

try {
  await connectCDP()

  // 1. anonymous gate: the page redirects to sign-in before any client JS
  await navigateToFleet()
  await sleep(1500)
  const anonymousUrl = await currentUrl()
  record("gate: anonymous is redirected away from the page",
    !anonymousUrl.includes("/fleet/registration"), `landed on ${anonymousUrl}`)

  // 2. non-operator: sign in, expect the role-refusal card (+ API 403)
  console.log("\nIn the Chrome tab, sign in with the NON-OPERATOR account now.")
  await ask("Signed in as the non-operator account? (continue)")
  await navigateToFleet()
  await sleep(1000)
  const nonOperator = await pageState()
  record("gate: non-operator sees the role-refusal card", nonOperator.roleCard === true)
  const apiNonOperator = await evalJS(`fetch('${APP}/api/fleet/registration', { cache: 'no-store' }).then(r => r.status)`)
  record("gate: non-operator API call refuses with 403", apiNonOperator === 403, `status=${apiNonOperator}`)

  // 3. operator: sign in, page renders with the paste field
  console.log("\nIn the Chrome tab, sign out and back in as the OPERATOR account now.")
  await ask("Signed in as the operator? (continue)")
  await navigateToFleet()
  await sleep(1000)
  const operator = await pageState()
  record("gate: operator sees the paste field", operator.hasPasteField === true)

  // 4. register the fresh client (SC-002: < 30 s)
  console.log("\nFrom the fresh client, copy the installer's printed snippet (re-run the installer if needed).")
  await ask("Paste it into the page's snippet field now, then continue.")
  const snippetText = await evalJS(`document.querySelector('textarea[aria-label="Registration snippet"]')?.value ?? ""`)
  require2(snippetText.includes("[clients."), "the pasted snippet does not look like a registration block")
  const machineName = (snippetText.match(/^\s*name\s*=\s*"([^"]+)"/m) || [])[1] ?? "unknown"
  const registration = await registerAndWait()
  record("register: checklist all-✓ within 30 s (SC-002)",
    registration.okBadge === true && registration.seconds < 30,
    `${registration.seconds.toFixed(1)}s, failed=${JSON.stringify(registration.failedSteps)}`)

  // 5. completion record (SC-005): a real chat from that machine
  console.log(`\nFrom the CLIENT machine, ask the assistant to open Excel now; confirm the window opens THERE`)
  console.log(`and the answer says so; then check the audit row carries target: ${machineName}.`)
  await askFail("completion: a real client chat routes to the client (SC-005)",
    `Did the window open on the client and does the audit carry target: ${machineName}?`)

  // 6. idempotency x3 (SC-006): same snippet, no churn
  let idempotent = true
  for (let i = 0; i < 2; i += 1) {
    const repeat = await registerAndWait()
    if (!repeat.okBadge) idempotent = false
  }
  record("idempotency: resubmit x2 keeps everything current (SC-006)", idempotent)
  const rows = await auditRows()
  const fleetRows = rows.filter((row) => String(row.operation).startsWith("fleet-"))
  record("audit: registration rows carry the operator email",
    fleetRows.some((row) => String(row.actor).toLowerCase() === OPERATOR_EMAIL),
    `actor=${OPERATOR_EMAIL}`)

  // 7. refusal classes (SC-003): one live class on the page, the rest guided
  await setSnippet(`${snippetText}\napi_key = "live-refusal"`)
  const refusal = await registerAndWait()
  record("refusal: extra field names the class and refuses before any write (SC-003)",
    refusal.failedSteps.length === 1 && refusal.failedSteps[0].includes("validate"),
    JSON.stringify(refusal.failedSteps))
  await setSnippet(snippetText)
  await askFail("refusals: bad name / mismatched URL / unreachable bridge classes (guided)",
    "Exercise the remaining refusal classes from the runbook live if you choose (bad name, mismatched URL, stopped bridge) — all refusing BEFORE any write with class + recovery?")

  // 8. lifecycle: disable → re-enable → remove (US4)
  const lifecycle = await evalJS(`(async () => {
    const row = [...document.querySelectorAll('li')].find(li => li.textContent.includes(${JSON.stringify(machineName)}) && li.querySelector('button'))
    if (!row) return { clicked: false }
    const disable = [...row.querySelectorAll('button')].find(b => b.textContent.trim() === 'Disable')
    if (!disable) return { clicked: false }
    disable.click()
    await new Promise(r => setTimeout(r, 800))
    const enable = [...document.querySelectorAll('li')].find(li => li.textContent.includes(${JSON.stringify(machineName)}))
      ?.querySelectorAll('button')
    const enableBtn = [...(enable ?? [])].find(b => b.textContent.trim() === 'Enable')
    if (!enableBtn) return { clicked: true, reenabled: false }
    enableBtn.click()
    await new Promise(r => setTimeout(r, 800))
    return { clicked: true, reenabled: true }
  })()`)
  record("lifecycle: disable → re-enable from the page (US4)", lifecycle.clicked === true && lifecycle.reenabled !== false,
    JSON.stringify(lifecycle))
  await askFail("lifecycle: remove + re-register round-trip (owner-gated)",
    "Remove the entry from the page, confirm the fleet list no longer shows it, then re-register the same snippet (all ✓ again)?")

  evidence.status = evidence.cases.every((c) => c.pass) ? "passed" : "failed"
} catch (err) {
  evidence.status = "failed"
  evidence.error = String(err)
  console.error(`\n[FAIL] aborted: ${err}`)
} finally {
  console.log(`\n${JSON.stringify(evidence, null, 2)}`)
  exit(evidence.status === "passed" ? 0 : 1)
}
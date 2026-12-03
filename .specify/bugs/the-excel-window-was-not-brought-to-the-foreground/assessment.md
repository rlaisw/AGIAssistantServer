# Bug Assessment: Excel window not foregrounded — bill.test's client never registered (runs execute on the service host)

- **Slug**: the-excel-window-was-not-brought-to-the-foreground
- **Created**: 2026-12-02
- **Source**: pasted text
- **Verdict**: valid
- **Severity**: high

## Report (verbatim or summarized)

> "the Excel window was not brought to the foreground (bill.test@tvb.com.hk account open excel fail, but raymond.lai@tvb.com.hk can)"

Audit evidence (`~/.config/agentic-rag-mcp/hermes-mcp/audit.jsonl`, 2026-12-02, all office/doc/xls runs):

| ts (UTC) | op | target | fronted | duration |
|---|---|---|---|---|
| 04:58:02 | doc-write-v2 | *(absent → local)* | **False** | 7.6 s |
| 04:59:03 | doc-write-v2 | *(absent → local)* | **False** | 1.3 s |
| 05:05:47 | doc-write-v2 | *(absent → local)* | **False** | 1.4 s |
| 05:07:01 | xls-write-v2 | *(absent → local)* | **False** | 4.2 s |
| 05:09:25 | xls-write-v2 | **a301-11120** | **True** | 3.2 s |

Registry evidence (`~/.config/agentic-rag-mcp/remote-clients.toml` — the spec-053 routing table, read per call):

```toml
[clients."10.161.92.34"]      # a301-11120 — the ONLY registered client
name = "a301-11120"
bridge_url = "http://10.161.92.34:18800/sse"
enabled = true
```

No entry for `10.161.92.32` (NMGL-6130, installed 2026-12-01, bridges verified live that day:
18800 reachable / 18888 HTTP 200).

## Symptom

When bill.test asks the assistant to open Excel, the workbook operation succeeds but **the Excel
window never appears on their screen** — and the audit shows why: their runs carry **no `target`**,
i.e. they executed **locally on the service host's desktop** (with `fronted: False`), not on their
machine. raymond.lai's runs carry `target: a301-11120` and `fronted: True` — the window opens on
their screen. Expected: a chat from a fleet client routes its desktop action to that client's
session (spec 053), so bill.test's Excel would open/foreground on their machine.

## Reproduction

1. From NMGL-6130 (`10.161.92.32`, signed in as bill.test / bl99999), ask the assistant to
   "open excel" / "write hello in cell A1".
2. Observe: the answer reports success (the file IS written) but **no Excel window appears on the
   client's screen**.
3. Check the audit: the run's row has **no `target` field** (local execution) and `fronted: False`;
   the file landed in `C:\OfficeMCP\` **on the service host**.
4. From a301-11120 (raymond.lai), ask the same: the row carries `target: a301-11120`,
   `fronted: True`, and the window opens on that machine's screen.

[NEEDS CLARIFICATION: confirm the 04:58–05:07 conversation ids (028f2b55…, eca68568…, b75a1bb8…,
44d4a6d7…) were bill.test's chats from 10.161.92.32, and that bl99999 == bill.test@tvb.com.hk.
The mechanism does not depend on it — an unregistered LAN origin behaves identically for any user —
but it ties the specific failing runs to the account.]

## Suspected Code Paths

- `~/.config/agentic-rag-mcp/remote-clients.toml` — **the missing entry is the bug**: only
  `10.161.92.34` is registered; `10.161.92.32` (NMGL-6130) never was. The installer printed the
  exact snippet on 2026-12-01 (`[clients."10.161.92.32"] name = "nmgl-6130" bridge_url =
  "http://10.161.92.32:18800/sse" enabled = true`) — the operator registration step after it was
  not performed.
- `src/agentic_rag_mcp/remote_clients.py` — the resolver behaves per spec 053: an
  **empty/unregistered origin keeps the local-desktop default byte-for-byte** ("empty/unregistered
  origin → local default"). The code is correct; the *designed* fallback makes an unregistered
  client indistinguishable from a host-local user.
- `ai-chat-landing/app/api/chat/route.ts` — `client_origin` derivation (works: registered
  raymond.lai's rows carry their target).
- `windows/client-install.ps1` — the installer's self-check verifies the client machine
  (ports/bridges/hash) but **cannot verify server-side registration** (it has no write access to
  the host registry, by design); the printed snippet is the handoff, and nothing today confirms the
  operator completed it.
- `dify/AGIAssistant/AGI_Assistant.yml` lane instructions — the answer did not disclose that an
  office/desktop action ran on the service host while the chat originated elsewhere (honesty gap:
  the tool result's local path (`C:\OfficeMCP\…`) is relayed, but the misdirection is not named).

## Root Cause Hypothesis

Confidence: **high**.

NMGL-6130 was installed on 2026-12-01 (all five components verified live) but its registration
snippet was never added to `remote-clients.toml`. Per spec 053, the sidecar resolves the chat's
`client_origin` against that registry per call; an unregistered origin falls back to the local
desktop — so every desktop/office action from bill.test's session (opening Excel, writing
workbooks) executed **on the service host's Windows session** (its OfficeMPC at
`127.0.0.1:8888`, files in its `C:\OfficeMCP\`, windows on its desktop, `fronted: False` in the
audit). raymond.lai's origin (`10.161.92.34`) is registered, so the same request routes to
a301-11120 and foregrounds there. The report's exact symptom — "window not brought to the
foreground" for one account, working for the other — is the routing split, not a windowing bug:
the window opens on a machine neither bill.test nor their screen can see.

Not a regression: spec-053 routing has behaved this way since acceptance (2026-11-28); the gap is
the **operational step** (operator registration) missing after the 2026-12-01 install, combined
with a **honesty gap** (the answer does not disclose the local fallback when a non-host origin is
unregistered — silence is why this surfaced as "Excel not foregrounded" rather than "this ran on
the host").

## Proposed Remediation

**Preferred** (three parts — the first fixes bill.test now; the second prevents the class; the
third is the honesty upgrade):

1. **Register NMGL-6130** (operator step — the registry is an operator-gated trust decision; it is
   read per call, no restart): add to `~/.config/agentic-rag-mcp/remote-clients.toml`:

   ```toml
   [clients."10.161.92.32"]
   name = "nmgl-6130"
   bridge_url = "http://10.161.92.32:18800/sse"
   enabled = true
   ```

   Then re-run bill.test's "open excel" — expect the audit row to carry `target: nmgl-6130` and
   `fronted: True`, with the window on their screen.
2. **Close the handoff gap** in the installer/docs: the DEPLOY.md registration step gains the
   explicit reminder that installation is not complete until the operator confirms the registry
   entry, and the quickstart's acceptance drill already implies it — make it a named checklist row
   ("installer printed the snippet → operator adds it → verify a run carries the target").
3. **Honest disclosure (follow-up spec-level work)**: when a desktop/office action executes
   locally while the chat origin is a non-host LAN address (unregistered), the tool result should
   say so — e.g. an `executed_on: local (origin <ip> not registered — ask the operator to register
   this client)` disclosure in the office/v2 envelope, and the lane instructions relay it. This
   turns the silent wrong-machine success into a named, actionable refusal/disclosure
   (Constitution IV), instead of a support ticket like this one.

**Alternatives** considered:

- **Refuse unregistered LAN origins outright** (treat any non-empty origin that fails resolution
  as an error instead of local): rejected for now — the local fallback is load-bearing for
  host-local users (the host's own browsers are legitimately unregistered); distinguishing
  "host LAN address" from "other LAN address" is a routing-policy change that belongs in a
  spec-level discussion (it also cannot be perfect: origin IPs shift with VPNs).
- **Auto-register on first install**: rejected — registration is an operator trust decision
  (spec 053); the installer has no server-side write path by design.

**Files likely to change**:

- `~/.config/agentic-rag-mcp/remote-clients.toml` (operator config — part 1, no code)
- `DEPLOY.md` + `windows/client-install.ps1` summary text (part 2 — the completion note)
- part 3: `src/agentic_rag_mcp/office_lanes/proxy.py` / the v2 tool envelope + the DSL lane
  instructions + `AGENTS.md`

**Tests to add or update**:

- Part 1: none (config) — acceptance is the re-run audit row carrying `target: nmgl-6130`,
  `fronted: True` (the quickstart drill).
- Part 3 (if taken): a unit test for the disclosure envelope (unregistered non-host origin →
  disclosure text present; registered → absent; host-local → absent), and a DSL/agent-instruction
  test that the answer relays the disclosure instead of presenting a local path as if it were on
  the user's machine.

## Risks & Considerations

- Registering a client is a trust decision (the registry entry grants that machine's desktop to
  the fleet's remote routing) — operator sign-off, per the standing spec-053 rule.
- Data-collision risk until fixed: bill.test's office files land in the **host's**
  `C:\OfficeMCP\` (the 04:58–05:07 runs already wrote `hello.docx`/`workbook.xlsx` there) —
  cross-user file mixing on the host; worth noting for cleanup expectations.
- The 04:58/04:59 pair shows `existed: True → False` churn (`hello.docx` size changing) —
  consistent with repeat test runs, not corruption.
- Part 3 touches the office/v2 result envelope — additive field, same class as the
  `client_origin` addition (spec 053 round 2/4 discipline: contract test first).
- `fronted: False` on the host-local runs is a separate observation (the host's own OfficeMCP
  serves its hidden/headless desktop session) — not this bug; host-local users see their windows
  per their own session state.

## Open Questions

- [NEEDS CLARIFICATION: confirm bill.test == bl99999 and that their chats originate from
  10.161.92.32 (NMGL-6130); the conversation ids above make this verifiable in the Dify console.]
- [NEEDS CLARIFICATION: does the owner want part 3 (unregistered-origin disclosure) as a follow-up
  spec/bug now, or only parts 1–2 (register + docs) to close this incident?]
- The `fronted: False` on all four local rows is expected (host desktop, not the chat user's
  screen) — but if host-local *foreground* behavior matters to the owner, that is a separate
  question about the host's OfficeMCP session, not this bug.
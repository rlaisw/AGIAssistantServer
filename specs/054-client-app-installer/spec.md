# Feature Specification: AGI Assistant Client App — one-click installer for remote Windows clients

**Feature Branch**: `054-client-app-installer`

**Created**: 2026-11-30

**Status**: Draft

**Input**: User description: "write a script for installing AGI Assistant Client App for remote windows clients — the remote windows clients need to install Windows-MCP, Office-MCP, and C:\ProgramData\agentic-rag\health\health-check.ps1 for run system-health-check, and other scripts or packages; write a powershell script to install all necessary packages for the remote windows client, so the user can click a clickable link (e.g. 'install AGI Assistant Client App') at the AGI Chat UI"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - One link, one script: fresh client becomes agent-ready (Priority: P1)

A user on a fresh remote Windows client asks the assistant to enable their machine for AGI Assistant desktop control. The chat answer presents a **clickable download link** ("Install AGI Assistant Client App"). The user downloads the installer, runs it once in an elevated PowerShell, and the installer installs or verifies every client-side component the agent fleet needs: the Windows automation service (port 8800), the Office automation service (8888), the two local bridge forwards (18800→8800 and 18888→8888) that let the service host reach those services, the inbound firewall rules restricted to the service host, and the pinned read-only health-check script at `C:\ProgramData\agentic-rag\health\health-check.ps1`. Every component starts **hidden in the background** — no visible console window for any MCP component during or after the install, including across reboots. The run ends with a per-component PASS/FAIL/SKIPPED summary.

**Why this priority**: This is the MVP — it replaces the long manual operator procedure (the deployment runbook's client-registration steps, today hand-run per machine) with one user-runnable artifact. Every other story refines or extends this one.

**Independent Test**: Run the installer once on a fresh org-build Windows 11 client (or a clean VM) and compare the resulting component states and printed summary against the deployment runbook's hand-installed checklist.

**Acceptance Scenarios**:

1. **Given** a fresh org-build Windows 11 client and the installer downloaded via the chat-UI link, **When** the user runs it in an elevated PowerShell, **Then** every required component (automation service 8800, Office service 8888, bridge forwards 18800/18888, host-only firewall rules, pinned health script) reports PASS in the final summary.
2. **Given** the chat answer that introduces remote-client setup, **When** the user reads it, **Then** it contains a clickable link that downloads the installer (no copy-paste of multi-step commands required).
3. **Given** a machine where the user runs the installer without elevation, **When** it starts, **Then** it refuses honestly with a clear "run as Administrator" message and performs no partial installation.
4. **Given** a completed install, **When** the user looks at their desktop, **Then** no console window for any MCP component (automation service, office service, bridge) is visible — all run hidden in the background, and remain hidden after a reboot.

---

### User Story 2 - Idempotent re-run and in-place upgrade (Priority: P2)

A user (or operator) re-runs the installer on an already-installed client — to verify health, or after the service host ships an updated pinned health-check script. The installer never duplicates services, scheduled tasks, or firewall rules; it detects the existing install, verifies each component, and **replaces a stale pinned health script with the current one** (never alongside it). The same artifact is both installer and upgrader.

**Why this priority**: Fleet clients drift (script updates per the runbook's "re-copy on every script update" rule). Without an idempotent upgrade path, the installer would be one-shot and the manual procedure would come back at the first script re-pin.

**Independent Test**: Run the installer twice back-to-back on an installed client; then replace the staged health script with an old version and run it again — final summaries must be all-PASS with no duplicate artifacts, and the stale script must end up replaced by the current pinned one.

**Acceptance Scenarios**:

1. **Given** a client installed by a previous run, **When** the installer runs again, **Then** it reports all-PASS, creates no duplicate services/tasks/rules, and completes faster than the first run.
2. **Given** a client whose staged health script hash differs from the current pin (stale version), **When** the installer runs, **Then** the fixed path ends up holding exactly the current pinned content, verified by hash after writing.

---

### User Story 3 - Post-install self-verification and the registration snippet (Priority: P3)

After installing, the installer runs a local self-check — every service is listening on its port, the bridge forwards answer, the staged health script hash matches the pin — and prints an honest machine summary (computer name, local IP). It then prints the **exact registration snippet** the user sends to the operator to have the machine joined to the fleet (the operator-side registry entry). The installer does **not** register the machine itself.

**Why this priority**: Registration into the fleet is an operator-gated trust decision in the current design; the installer's job is to make the machine *ready* and make the request * effortless to fulfill correctly*. This keeps a clean separation between user-runnable installation and operator-gated admission.

**Independent Test**: Take the printed snippet, have the operator complete the existing registration step, and confirm the standard remote acceptance battery (including the remote system-health-check) passes against that machine with no further manual setup.

**Acceptance Scenarios**:

1. **Given** a completed install, **When** the self-check runs, **Then** it reports per-port listening status, bridge reachability, and the staged script's hash verdict in the same summary.
2. **Given** a completed install, **When** the summary prints, **Then** it includes a registration snippet containing the machine's name and origin IP — and **no credentials, tokens, or keys** of any kind.

---

### User Story 4 - Fail-closed honesty on broken environments (Priority: P4)

On a machine or network where something is wrong — the component package source is unreachable, a downloaded package fails its hash check, a service cannot start, a firewall rule cannot be created — the installer **names the failed component**, skips only what depends on it, exits with a non-zero code, and never claims success for anything it did not verify. Partial installs are reported as partial.

**Why this priority**: This is the constitution's Honest Answers principle applied to a user-runnable artifact — the installer is the trust boundary between a fresh machine and the fleet, and a false PASS would silently produce a broken client that reproduces the known remote-failure bugs (unreachable bridge, hash mismatch refusals).

**Independent Test**: On a sandboxed client, break each precondition in turn (unreachable source, corrupted package, blocked service start) and confirm the installer's exit code and summary name exactly the broken component and claim nothing else.

**Acceptance Scenarios**:

1. **Given** a component package source that is unreachable, **When** the installer runs, **Then** it fails naming that component, installs nothing it cannot verify, and exits non-zero.
2. **Given** a downloaded component whose content hash does not match its pin, **When** the installer stages it, **Then** it refuses to install that component, names it in the summary, and continues only with independent components.

---

### Edge Cases

- What happens when the installer is run on the service host itself (not a client)? → Out of scope by design: the installer targets client machines only; the machine-identity gate remains a runtime concern, not an install-time one. The self-check prints the machine summary so a mis-run is visible.
- What happens when the installer is run twice concurrently? → Second run refuses honestly (a lock or existing-run detection) rather than racing service/task creation.
- What happens when a firewall rule or scheduled task from a previous manual setup already exists with different parameters? → The installer upgrades/repairs it to the expected state (idempotent, no duplicate), reporting REPAIRED rather than silently passing over a wrong rule.
- What happens when the org package source serves a newer build than the installer expects? → Pinned expectations: the installer installs the pinned version it was built for, never a silently different one.
- What happens if the user's PowerShell execution policy blocks scripts? → The chat answer's run instructions include the standard bypass invocation; the installer itself must not require a policy change.
- What happens on a non-org or home edition machine missing required features? → Named honest failure ("unsupported build"), not a best-effort partial install.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The chat interface MUST render, on demand, a clickable download link for the installer ("Install AGI Assistant Client App") in the answer that introduces remote-client setup.
- **FR-002**: The installer MUST install or verify — and report status for — every client-side component: the Windows automation service (8800), the Office automation service (8888), the bridge forwards 18800→8800 and 18888→8888, inbound firewall rules restricted to the service host, and the pinned health-check script at the fixed ProgramData path.
- **FR-003**: Health-script staging MUST be fail-closed on the pinned content hash: a source or staged file whose hash differs from the pin is refused and named, never written over the fixed path, never silently accepted.
- **FR-004**: The installer MUST be idempotent: a re-run creates no duplicate services, tasks, or rules, upgrades a stale pinned health script in place, and repairs existing artifacts that differ from the expected state.
- **FR-005**: The installer MUST end every run with a per-component PASS/FAIL/SKIPPED/REPAIRED summary and exit non-zero on any failure; it must never claim success for a component it did not verify.
- **FR-006**: The installer and its download MUST contain no credentials, tokens, or keys; server-side fleet registration MUST remain a separate operator step, with the installer printing the registration snippet (machine name + origin IP, nothing secret).
- **FR-007**: Firewall rules created by the installer MUST allow inbound only from the service host, matching the deployment runbook's least-privilege rules — never open-to-all.
- **FR-008**: The installer MUST require elevation and refuse honestly (with the exact re-run instruction) when started without it; it must not self-elevate or bypass the user's consent.
- **FR-009**: Every component the installer installs MUST come from the org-managed pinned source with content-hash verification before install; ad-hoc or unpinned downloads MUST be refused.
- **FR-010**: The installer MUST run a post-install self-check (ports listening, bridges answering, staged script hash matching, no visible component windows) and include its verdicts in the same summary — the machine is only reported agent-ready when every check passes.
- **FR-011**: Every MCP component the installer starts (automation service, office service, bridge) MUST run in the background with **no visible window** — started via a hidden-window mechanism (e.g. a windowless interpreter, or a scheduled task started with `-WindowStyle Hidden`) — and the autostart task MUST preserve the hidden start across reboots; a component that can only run in a visible console MUST be reported FAIL rather than started visibly.
- **FR-012** *(owner amendment 2026-12-01)*: When the pinned package manager (`uv`) is absent, the installer MUST attempt an unattended bootstrap — `winget install astral-sh.uv` first, then the official `astral.sh/uv` installer — and refresh its own session PATH in-process (registry machine+user, then the known install roots) before continuing; only when both paths fail MUST it refuse honestly (named, re-run hint, exit non-zero, no mutation). Components themselves still install exclusively via the pinned `uv tool ==<version>` source (FR-009 unchanged).

### Key Entities *(include if feature involves data)*

- **Installer artifact**: the single user-runnable script served as a download; self-contained (no companion files), versioned with the pin it carries.
- **Component checklist**: the per-component status record (PASS/FAIL/SKIPPED/REPAIRED) that makes up the run summary; one entry per FR-002 component plus the self-check verdicts.
- **Pinned health script**: the read-only self-check script the health-check action runs; identified by content hash, staged at one fixed path, replaced in place on upgrade (FR-003/FR-004).
- **Registration snippet**: the operator-facing request text the installer prints (machine name + origin IP); deliberately credential-free — the operator completes admission through the existing gated registration step.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of the FR-002 components report PASS after one installer run on a fresh org-build Windows 11 client, with zero manual file edits or copy-pasted multi-step commands.
- **SC-002**: A clean-machine install completes in under 10 minutes on the org's standard build.
- **SC-003**: A re-run on an installed client reports all-PASS, creates no duplicate artifacts, and completes in under 2 minutes.
- **SC-004**: On a client with a stale pinned health script, the installer reports the mismatch, refuses to claim success until the current pin is staged, and reports PASS after the in-place upgrade.
- **SC-005**: A client installed solely via the installer passes the existing remote acceptance battery — including the remote system-health-check three-run requirement — with no operator repair step.
- **SC-006**: The installer and its download contain no credential material (verified by inspection of the served artifact).
- **SC-007**: After install **and** after a reboot, 100% of MCP components (automation service, office service, bridge) run with zero visible windows on the user's desktop.

## Assumptions

- **Delivery default**: the installer is served as a download from the chat UI's own origin (click → download → run in an elevated PowerShell); browsers do not execute scripts automatically, so a one-time manual "Run as Administrator" by the user is the accepted consent model (no auto-elevation).
- **Package source default**: components come from the org-managed pinned source (the same builds the service host deploys), hash-verified before install; no public ad-hoc downloads — *amended 2026-12-01 (owner request, FR-012): `uv` itself may be bootstrapped unattended from the vendor's official sources when absent; components remain pinned-only*.
- **Registration stays operator-side**: the installer makes the machine ready and prints the snippet, but joining the fleet remains the existing operator-gated registry step — the installer gains no server-side write access (the registry carries no credentials by design).
- **Target environment**: the org's managed Windows 11 build with PowerShell 5.1+; unsupported builds are named and refused, not best-efforted.
- **Out of scope (v1)**: server-side registration automation, non-Windows clients, unattended/silent fleet deployment (SCCM-style push), and installs on the service host itself.
- **Reuse**: the component list, ports, firewall restrictions, and the pinned health script mirror the existing deployment runbook's client-registration section — this feature packages that procedure, it does not redefine it.
# Feature Specification: install-agi-client.cmd — double-click UAC launcher (fetch-fresh)

**Feature Branch**: `056-cmd-launcher`

**Created**: 2026-12-01

**Status**: Draft

**Input**: Owner decision 2026-12-01 (comparing PS2EXE vs .cmd launcher): *"convert install.ps1 … method (2) — a .cmd double-clicks, no policy gate"* — chosen **Method 2 with the fetch-fresh variant**. Spec 054 (the installer) and spec 055 (the header icon) remain authoritative for their own surfaces; this feature adds the launcher layer.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Double-click installs the client (Priority: P1)

A user on a fresh remote Windows client clicks the **Install AGI Client** header icon (or the chat-answer link) → the browser downloads **`install-agi-client.cmd`** → the user **double-clicks** it → Windows shows the **native UAC elevation prompt** → "Yes" → an elevated shell fetches the **current `install.ps1` from the server** and runs it → the known per-component summary, self-check, port-owners table, and registration snippet print → `RESULT: OK`. No typed commands, no execution-policy bypass knowledge, no Downloads-folder file juggling.

**Why this priority**: This is the entire feature — the double-click UX replacing the manual elevated-PowerShell recipe.

**Independent Test**: On a fresh org-build Windows 11 client (or clean VM): click the icon → double-click the downloaded `.cmd` → accept UAC → observe the installer's full output and `RESULT: OK`; verify the executed `install.ps1` bytes hash-equal the repo file served at that moment.

**Acceptance Scenarios**:

1. **Given** the Chat UI header icon, **When** the user clicks it, **Then** the browser downloads `install-agi-client.cmd` (attachment, no-store).
2. **Given** the downloaded launcher, **When** the user double-clicks it, **Then** the native UAC prompt appears; on "Yes" the installer runs elevated and prints its full summary; on "No" nothing runs and nothing is mutated.
3. **Given** the elevated run, **When** it completes, **Then** the output includes the per-component summary, self-check, port-owners table, registration snippet, and `RESULT:` line before the window closes.
4. **Given** the run, **When** the executed installer is compared to the server's served file, **Then** they are byte-identical (the launcher runs the **current** build, not any local copy).

### User Story 2 - Always-current, never stale (Priority: P2)

The launcher carries **no installer content** — it fetches the current `install.ps1` from the server at run time. There is no local artifact to go stale: the class of bugs where a re-downloaded file landed as `install (1).ps1` and the old copy kept running (hit twice during spec-054 live debugging) is structurally eliminated. The server route is `no-store`, so the fetched build is always the one the operator pinned.

**Why this priority**: The freshness guarantee is the second half of the owner's choice (fetch-fresh variant) — it is why the launcher is better than both the `.exe` conversion and a side-by-side `.cmd`.

**Independent Test**: Pin-change drill: change the served installer (or wait for a real re-pin), re-run the same downloaded launcher on an installed client → the executed build is the new one (stale-copy drill: put an old `install.ps1` next to the launcher — it is ignored).

**Acceptance Scenarios**:

1. **Given** a launcher downloaded days ago, **When** it is double-clicked, **Then** the installer executed is the build currently served, not any file on the machine.
2. **Given** an old or renamed `install*.ps1` in the Downloads folder, **When** the launcher runs, **Then** that file is untouched and unused.

### User Story 3 - Honest launcher failures (Priority: P3)

The launcher adds no silent failure modes: a **UAC decline** aborts cleanly (named message, nothing run); a **fetch failure** (server unreachable, route error) names the problem and the re-run expectation honestly; the launcher is **plain text** (no binary packing, no embedded script content, no credentials) so antivirus/first-run prompts are the OS's own generic notice, never a packed-binary quarantine signature.

**Why this priority**: Constitution IV applied to the new surface — the launcher must never appear to run or succeed without evidence, and must not introduce the per-machine AV failure mode that rejected the `.exe` method.

**Independent Test**: Decline UAC → clean abort message, zero mutation; block the server (or use an unreachable URL in a test build) → named fetch failure with hint; inspect the launcher file → plain text, a few lines, no secrets.

**Acceptance Scenarios**:

1. **Given** the UAC prompt, **When** the user declines, **Then** the launcher exits with a clear "not elevated — nothing was run" message and no system change.
2. **Given** an unreachable server, **When** the launcher runs elevated, **Then** it names the fetch failure and points to the documented manual recipe (which remains valid) — never a silent no-op.
3. **Given** the launcher file, **When** inspected, **Then** it contains no credentials, tokens, or embedded installer content.

### Edge Cases

- Browser saves the launcher as `install-agi-client (1).cmd` on re-download → irrelevant: the launcher is static and fetches fresh; any copy runs identically.
- SmartScreen/AV first-run notice on the downloaded `.cmd` → expected OS behavior for any download (both candidate methods share it); the launcher is plain text so no packed-binary signature/quarantine risk; the notice names the publisher as unknown — acceptable, documented.
- The elevated window closing before the user reads the summary → the elevated session presents the full installer output (including the registration snippet) and does not close until the user has seen the final `RESULT:` line.
- A user still following the manual recipe (elevated PowerShell + `-ExecutionPolicy Bypass`) → unchanged and fully supported; the `.ps1` route remains served and documented.
- Client cannot reach the server during install → named fetch failure (Story 3); the installer itself is never executed partially.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The Chat UI download surface (header icon, spec 055, and the chat-answer link) MUST serve the launcher `install-agi-client.cmd` as an attachment with `no-store`; the `install.ps1` route MUST remain served (it is the launcher's fetch source and the manual recipe's target).
- **FR-002**: Double-clicking the launcher MUST trigger the **native UAC elevation prompt**; only an accepted elevation proceeds. A declined elevation MUST abort with a clear message and no system change.
- **FR-003**: The elevated leg MUST **fetch the current `install.ps1` from the server at run time** and execute it with an explicit execution-policy bypass for that invocation; the launcher MUST NOT embed, carry, or execute any installer content of its own.
- **FR-004**: The executed installer MUST be byte-identical to the server's served file at that moment (fetch-fresh; no local copy is read, so no stale-copy path exists).
- **FR-005**: The launcher MUST be a small static **plain-text** file — no binary packing, no embedded script content, no credentials — so it presents no packed-binary AV signature and never needs regeneration when the installer changes.
- **FR-006**: The elevated session MUST present the installer's complete output (per-component summary, self-check, port owners, registration snippet, `RESULT:` line) and not close before the final line is visible to the user.
- **FR-007**: Fetch failures MUST be named honestly (server unreachable / route error) with the manual-recipe fallback referenced; the launcher MUST NOT fall back to executing any local file or claim success without the installer's own printed result.
- **FR-008**: All spec-054 installer behavior (pins, components, hidden starts, idempotency, fail-closed staging, summary honesty) remains exactly as specified — this feature changes only **how the installer is launched**; the installer's own elevation gate stays as the inner defense (an unelevated direct run of `install.ps1` still refuses).

### Key Entities *(include if feature involves data)*

- **Launcher artifact** (`install-agi-client.cmd`): tiny static plain-text file; carries only the elevation + fetch + run sequence and the server URL; never regenerated; no secrets.
- **Launcher download route**: the Chat UI surface serving the launcher (attachment, `no-store`); the header icon and answer link point here.
- **Installer fetch source**: the existing spec-054 `.ps1` download route — the single served installer artifact, unchanged.
- **Fetched run**: the transient, server-fresh `install.ps1` execution in the elevated session — its printed summary is the only evidence of success.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of double-click runs on a fresh org-build Windows 11 client (clean VM) go: download → UAC accept → full installer output → `RESULT: OK`, with zero typed commands.
- **SC-002**: 100% of executed installers hash-equal the server's served file at run time (verified on the client), across repeated runs of the same downloaded launcher before and after a re-pin.
- **SC-003**: UAC declines and fetch failures produce named, honest aborts with zero system mutation.
- **SC-004**: The launcher file is plain text under 1 KB, contains no credentials or installer content, and never changes when the installer is re-pinned.

## Assumptions

- **Method decision** (owner, 2026-12-01): the `.cmd` launcher with fetch-fresh — the `.exe` conversion was rejected (packed-binary AV risk, ps2exe toolchain, regen-wrap step).
- The launcher is served as a **static file by the Chat UI** (same route pattern as the `.ps1` route); no server logic beyond serving bytes.
- The fetch URL is the existing `.ps1` route on the deployment origin (the launcher is static, so the URL is fixed at authoring time — same base URL as all fleet surfaces).
- The fetched `install.ps1` runs from a transient location (e.g. temp) — no artifact is left for a later run to pick up; every run fetches fresh.
- Spec 054 and spec 055 remain authoritative for their surfaces; this spec amends only the download target of the icon/link (their contracts gain a one-line pointer, updated in their docs at implementation time).
- The manual elevated-PowerShell recipe remains documented and valid (degraded path when the server is unreachable).
- Out of scope: auto-elevation without consent (the UAC prompt **is** the consent), non-Windows launchers, executable packaging (`exe`/signed installers), and any change to installer behavior itself.
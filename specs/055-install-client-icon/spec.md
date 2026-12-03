# Feature Specification: "Install AGI Client" header icon

**Feature Branch**: `055-install-client-icon`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "add icon 'Install AGI Client' between Share icon and Dark mode icon" — a permanent header affordance for the spec-054 client installer, following "REMOTE CLIENT SETUP (spec 054)".

## User Scenarios & Testing *(mandatory)*

### User Story 1 - One click from the header downloads the client installer (Priority: P1)

A user in the Chat UI wants to set up their Windows machine for AGI Assistant remote control — without typing a chat request. The header shows an **"Install AGI Client"** icon button, positioned **between the Share button and the theme (Dark mode) control**. Clicking it downloads the same self-contained installer the chat answer links to; the user then runs it in an elevated PowerShell. No chat turn, no search, no copy-paste of a URL.

**Why this priority**: This is the whole feature — a permanent, discoverable affordance replacing the "ask first" path. Everything else is edge behavior.

**Independent Test**: In the running UI, click the header icon → the browser downloads `install.ps1` → its hash equals the repo installer's hash; visually confirm the icon sits between Share and the theme toggle at desktop and mobile widths.

**Acceptance Scenarios**:

1. **Given** any page state of the Chat UI, **When** the header renders, **Then** an "Install AGI Client" icon button appears between the Share control and the theme control.
2. **Given** the header icon, **When** the user clicks it, **Then** the installer file downloads as an attachment (nothing executes, no new tab of content).
3. **Given** the downloaded file, **When** compared to the installer the chat link serves, **Then** the bytes are identical (same artifact, same pins).
4. **Given** keyboard focus traversal of the header, **When** the user tabs through the controls, **Then** the new button is focusable, announces itself ("Install AGI Client"), and activates on Enter/Space.

### Edge Cases

- What happens if the installer file is unavailable (route error)? → The button shows an honest failure message (e.g. a toast: installer unavailable) — never a silent no-op, never a fabricated download.
- What happens for an anonymous (not signed-in) visitor? → The button works identically — the installer artifact is credential-free by design (spec 054), same trust model as the download route.
- What happens on narrow/mobile layouts? → The button remains visible and correctly ordered between Share and theme (header icons do not collapse into a menu).
- What if the user expects the button to *run* the installer? → Browsers never execute downloads; the button's tooltip/help makes the second step (elevated run) discoverable without over-explaining.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The Chat UI header MUST render an "Install AGI Client" icon button **between the Share control and the theme (Dark mode) control**, in every page state where the header is visible.
- **FR-002**: Activating the button MUST download the spec-054 installer artifact from the existing download route — byte-identical to what the chat-answer link serves (same pins, same file).
- **FR-003**: The button MUST be keyboard-accessible and screen-reader-labeled ("Install AGI Client"), matching the header's existing icon-button conventions.
- **FR-004**: On download failure, the button MUST surface an honest, visible failure message; it MUST NOT silently do nothing or claim success.
- **FR-005**: The button MUST add no new server surface and carry no credentials — it links to the existing credential-free download route.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of header renders across desktop and mobile breakpoints show the button between Share and the theme control.
- **SC-002**: 100% of clicks download a file whose hash equals the repo installer's hash at click time.
- **SC-003**: A signed-out visitor and a signed-in user get identical download behavior from the button.
- **SC-004**: Keyboard-only users can reach and activate the button with a correct accessible name.

## Assumptions

- The button reuses the spec-054 download route exactly — no server changes, no new artifact.
- The icon follows the existing header icon-button pattern (outline/ghost variant, icon + short label), using an established icon from the icon set already in use.
- Visible to all visitors (the installer is credential-free); signing-in does not gate it.
- The run instruction (elevated PowerShell) stays in the installer's own output and the chat-answer guidance; the button itself only downloads.
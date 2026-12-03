# Contract: "Install AGI Client" header button (spec 055)

**Spec**: [spec.md](../spec.md) | **Consumes**: spec-054 [download-route](../../054-client-app-installer/contracts/download-route.md)

## Element

An icon-only anchor button in the Chat UI header, between the **Share** control and the **theme (Dark mode)** control.

| Aspect | Contract |
|---|---|
| Accessible name | `Install AGI Client` (aria-label; icon-only control) |
| Icon | An established desktop/device glyph from the app's existing icon set |
| Variant | The header's existing icon-button family (same variant/size as the theme trigger) |
| Placement | `… PdfExport · Share · **Install AGI Client** · theme …` — all breakpoints, all page states |
| Action | Navigates the existing download route → browser downloads `install.ps1` as an attachment; nothing executes. **Spec 056 pointer (2026-12-01)**: the button's target is now the **launcher** route (`install-agi-client.cmd`, `../../056-cmd-launcher/contracts/launcher-route.md`); the download-route contract above describes the (still-served) `.ps1` surface |

## Behavior

- **Download identity (FR-002/SC-002)**: the served bytes equal the repo `windows/client-install.ps1` at click time — the spec-054 route contract; the button performs no transformation.
- **Visibility (SC-003)**: identical for signed-in and signed-out visitors — the artifact is credential-free (spec-054 FR-006); the button is not gated by session state.
- **Failure (FR-004)**: a failed download surfaces through the browser's own download-failure affordance (the route's honest 404/502); the control never pretends success and adds no machinery of its own.
- **Keyboard/screen reader (FR-003)**: native anchor semantics — tab-focusable, `Enter` activates, name announced exactly as above.

## Explicitly out of scope

- Any server change, new route, or artifact change (FR-005).
- Executing, auto-running, or elevating anything (browsers never execute downloads; the elevated run instruction lives with the installer output and the chat-answer guidance).
# Tasks: "Install AGI Client" header icon (spec 055)

**Input**: Design documents from `specs/055-install-client-icon/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/header-button.md, quickstart.md — all present.

**Tests**: Explicitly requested by the plan's R4 — the CDP acceptance script is the test layer (no new unit suite: the change is declarative markup; the route's byte-identity is already pinned by the spec-054 route test).

**Organization**: One user story (US1, P1) — the header button. Setup is trivial (no new files to scaffold); the acceptance script lands with the markup in the story's phase.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: different files, no dependencies
- **[Story]**: user story the task belongs to (Setup/Polish carry no label)
- Exact file paths in every description

---

## Phase 1: Setup

**Purpose**: Confirm the surfaces the edit touches (no scaffolding needed).

- [X] T001 Verify the header edit anchor in `ai-chat-landing/app/page.tsx` (the `<Share2 /> Share` Button block, ~line 1118) and the lucide import block (~lines 20–33); no files created in this phase

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: None — the route the button links to already exists and is contract-tested (spec 054). No blocking work.

*(intentionally empty — the feature consumes an existing, live surface)*

---

## Phase 3: User Story 1 — One click from the header downloads the installer (Priority: P1) 🎯 MVP

**Goal**: A header icon button "Install AGI Client" between Share and the theme control, linking the spec-054 download route; keyboard-accessible, session-independent, honest failure.

**Independent Test**: `node ai-chat-landing/scripts/install-client-check.mjs` against `pnpm dev` — placement between Share and theme (DOM order, desktop + mobile), click → 200 `attachment` + `no-store`, served bytes hash-equal the repo installer (SC-001/SC-002); manual tab-through announces "Install AGI Client" (SC-004); signed-out identical (SC-003).

### Tests for User Story 1 (write first)

- [X] T002 [P] [US1] Write the CDP acceptance script `ai-chat-landing/scripts/install-client-check.mjs` (fails until T003): Chrome CDP `:9240` against `:3000` — assert an "Install AGI Client" control renders in the header **after the Share control and before the theme control** (DOM order keyed on the accessible name, per `data-model.md` `Header install button.position`), click it → assert the button's link target per `data-model.md` `Header install button.target` (`GET /api/client-app/install.ps1` responds 200 with `attachment` + `no-store`), served bytes hash-equal `windows/client-install.ps1` (SC-002), and re-assert the order at a 390px viewport (SC-001 mobile)

### Implementation for User Story 1

- [X] T003 [US1] Add the "Install AGI Client" anchor button in the header block of `ai-chat-landing/app/page.tsx`, between the Share `Button` and the theme `DropdownMenu`: icon-only `Button` (the header's ghost/icon-sm family — same variant as the theme trigger) rendering an anchor to `/api/client-app/install.ps1` with native anchor semantics per `data-model.md` `Header install button.activation` (nothing executes; the honest failure path per `Header install button.failure` is the route's 404/502 surfaced by the browser's download-failure UI), `aria-label="Install AGI Client"` (FR-003, `data-model.md` `Header install button.control`), `title` carrying the run hint, and the desktop/device glyph imported into the existing `lucide-react` block; visibility unconditional (SC-003); make T002 pass
- [X] T004 [US1] Run the deterministic batteries: `pnpm test && pnpm typecheck && pnpm lint` in `ai-chat-landing/` green (additive markup — no existing test may change), plus `node scripts/install-client-check.mjs` PASS

**Checkpoint**: US1 complete — the header shows the button in place, the download is byte-identical, and the acceptance script is the recorded evidence.

---

## Phase 4: Polish & Cross-Cutting Concerns

- [X] T005 [P] Update docs: `AGENTS.md` spec-054 blurb gains the header-button sentence (permanent affordance between Share and theme, links the same route); `specs/055-install-client-icon/checklists/requirements.md` stays the spec-quality record (no change needed — validated 2026-12-01)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (T001)**: none — read-only verification
- **US1 (T002–T004)**: T002 (script) writes first and fails; T003 (markup) makes it pass; T004 runs the batteries
- **Polish (T005)**: after T003 (the doc sentence describes the shipped button)

### Within US1

- T002 → T003 → T004 strictly sequential (same story, script must exist before the markup lands to honor test-first)

### Parallel Opportunities

- T005 is independent of T004 (different files) — can run alongside the battery

---

## Parallel Example: US1

```bash
# Test first (fails before the markup exists):
Task: "CDP acceptance script in ai-chat-landing/scripts/install-client-check.mjs"   # T002
# Then the markup:
Task: "header anchor button in ai-chat-landing/app/page.tsx"                          # T003
# Then, in parallel:
Task: "run batteries (pnpm test/typecheck/lint + acceptance script)"                  # T004
Task: "docs sentence in AGENTS.md"                                                   # T005
```

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. T001 verify anchors → 2. T002 acceptance script (failing) → 3. T003 the button → 4. T004 batteries + acceptance PASS → 5. T005 docs — **STOP and VALIDATE** per quickstart.md.

That is the whole feature: one story, one markup edit, one script, one doc line.

---

## Notes

- [P] tasks = different files, no dependencies
- No new dependency, no server change (Constitution III, FR-005)
- The route contract (byte-identity, `no-store`, 404s) is pinned by spec 054's `route.test.ts` — this feature adds no route test of its own
- The acceptance script is owner-runnable at any time against the dev server (no gating beyond a running Chrome CDP + dev server)

---

## Phase 5: Convergence

- [X] T006 Add the missing data-model citations into this file's task descriptions (traceability only — behavior is implemented and acceptance-verified 8/8): `data-model.md` `Header install button.target` into T002's route/href assertion prose and T003's anchor description, `Header install button.activation` into T003 (native anchor semantics line), and `Header install button.failure` into T003's honest-failure note, per the tasks-command citation rule (partial; convergence analyze 2026-12-01 — only `.position`/`.control` are cited today)
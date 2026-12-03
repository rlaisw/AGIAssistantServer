# Tasks: install-agi-client.cmd — double-click UAC launcher (spec 056)

**Input**: Design documents from `specs/056-cmd-launcher/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all present.

**Tests**: Explicitly planned (plan.md Test plan) — the launcher contract test and route tests are first-class tasks (Constitution II).

**Organization**: Three stories (US1 double-click install, US2 always-current, US3 honest failures). The launcher is one small static file, so US2/US3 behaviors live inside the same artifact as US1 — stories are **sequentially** testable; the route, retargets, docs, and scripts are parallelizable files.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: different files, no dependencies
- **[Story]**: user story the task belongs to (Setup/Foundational/Polish carry no label)
- Exact file paths in every description

---

## Phase 1: Setup

**Purpose**: Verify the surfaces (no scaffolding — one static file + one sibling route).

- [X] T001 Verify the anchors: the spec-054 `.ps1` route handler (`ai-chat-landing/app/api/client-app/install.ps1/route.ts` — the fetch source, byte-untouched), the spec-055 header icon anchor (`ai-chat-landing/app/page.tsx` — `Install AGI Client` button, `aria-label`, current `.ps1` href), and the DSL `REMOTE CLIENT SETUP` sentence (`dify/AGIAssistant/AGI_Assistant.yml`); no files created in this phase

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: None — the fetch source (the `.ps1` route + `windows/client-install.ps1`) already exists, is contract-tested, and is untouched by this feature (FR-008). No blocking work.

*(intentionally empty — the feature consumes existing, live, tested surfaces)*

---

## Phase 3: User Story 1 — Double-click installs the client (Priority: P1) 🎯 MVP

**Goal**: icon → `install-agi-client.cmd` download → double-click → native UAC → elevated fetch-fresh run of the installer → full output → `RESULT: OK`, zero typed commands.

**Independent Test**: fresh VM — icon click → `.cmd` download → double-click → UAC accept → the installer's full output ends `RESULT: OK` (SC-001); the executed `install.ps1` hash-equals the served build (SC-002 first half).

### Tests for User Story 1 (write first)

- [X] T002 [P] [US1] Write the launcher content contract `tests/contract/test_client_launcher_contract.py` (fails until T004): the repo `windows/install-agi-client.cmd` is plain text **under 1 KB** (`Launcher artifact.size`, SC-004); contains the fetch URL (`Launcher artifact.fetch_url` — the `.ps1` route on the deployment origin), `-Verb RunAs`, `-ExecutionPolicy Bypass`, the manual-recipe fallback text (`Launcher artifact.exit_paths` = fetch-failed); contains **no** installer content (no `$PIN_`, no base64 blob — `Launcher artifact.content` whitelist) and **no** credential-shaped literals; byte-stable (sha256 asserted against the recorded evidence value)
- [X] T003 [P] [US1] Write the launcher route tests `ai-chat-landing/app/api/client-app/install-agi-client.cmd/route.test.ts` (fails until T005): 200 + `attachment; filename="install-agi-client.cmd"` + `no-store` (`Launcher route.headers`); served bytes hash-equal the repo `.cmd` (`Launcher route.served_bytes`); 404 on other names/traversal/query; honest 502 on missing file

### Implementation for User Story 1

- [X] T004 [US1] Create the launcher `windows/install-agi-client.cmd` per contracts/launcher-artifact.md and research R2: ~15-line static batch file — `net session` elevation probe → unelevated leg self-relaunches via `powershell -NoProfile -Command "Start-Process '%~f0' -Verb RunAs"` (native UAC; decline ⇒ nothing runs, FR-002); elevated leg fetches `http://<origin>/api/client-app/install.ps1` to `%TEMP%\agi-install.ps1` (`-UseBasicParsing`, fetch-fresh only, no local path — FR-003/004, `Launcher artifact.transient_target`), runs it with `powershell -NoProfile -ExecutionPolicy Bypass -File`, and holds the console (`pause`) until the final `RESULT:` line is read (FR-006); make T002 pass
- [X] T005 [US1] Implement the launcher route `ai-chat-landing/app/api/client-app/install-agi-client.cmd/route.ts` mirroring the `.ps1` route exactly (contracts/launcher-route.md): stream the repo `.cmd` (env-overridable path), `attachment` + `no-store` + `text/plain; charset=utf-8`, 404 anything but the exact filename, honest 502 on read failure; make T003 pass

**Checkpoint**: US1 functional — the launcher serves, downloads, double-clicks into UAC, and (with a reachable server) runs the installer fresh. T002+T003 green.

---

## Phase 4: User Story 2 — Always-current, never stale (Priority: P2)

**Goal**: The launcher carries no installer content; every run executes the currently served build — the stale-local-copy class is structurally gone.

**Independent Test**: freshness drill (quickstart §live): re-run the same downloaded launcher across a served-build change → the executed installer hash-equals the new build (SC-002); an old `install*.ps1` next to the launcher is ignored.

### Implementation for User Story 2

- [X] T006 [US2] Extend `tests/contract/test_client_launcher_contract.py` (T002's file) with the fetch-fresh structural pins: the launcher's run leg references **only** `%TEMP%\agi-install.ps1` — assert **no** `%~dp0` local-execution path and **no** Downloads-relative invocation anywhere in the source (FR-003/004, `Fetched run.source` — local file paths are forbidden content); assert the fetch URL is the only URL constant (`Fetched run.source` = fetch_url only)
- [X] T007 [P] [US2] Extend the CDP acceptance script `ai-chat-landing/scripts/install-client-check.mjs`: after the header checks, fetch the launcher route and assert it serves 200 + attachment (no local `.cmd` handling — the route IS the source of truth for the current build; the freshness drill itself stays owner-gated per quickstart)

**Checkpoint**: US1+US2 — content contract pins the no-local-path invariant; the route is the single served source.

---

## Phase 5: User Story 3 — Honest launcher failures (Priority: P3)

**Goal**: UAC decline and fetch failure are named, zero-mutation aborts; no silent failure modes; plain-text launcher (no AV packing).

**Independent Test**: decline-UAC drill → "not elevated — nothing was run", no mutation; unreachable-server drill → named failure + manual-recipe fallback (SC-003); file inspection → plain text, no secrets (SC-004).

### Implementation for User Story 3

- [X] T008 [US3] Extend `tests/contract/test_client_launcher_contract.py` with the honesty pins: the UAC-decline path exists and names "not elevated / nothing was run" (FR-002, `Launcher artifact.exit_paths` = uac-declined); the fetch-failure text names the URL and prints the manual recipe with exit 1 (FR-007, `Launcher artifact.exit_paths` = fetch-failed); the installer's own `RESULT:` output is the only success path — no launcher text claims success (`Fetched run.evidence`); confirm the forbidden-content scan covers credential literals (already whitelisted in T002 — this task adds the exit-path specifics)
- [X] T009 [US3] Record the live drills in `specs/056-cmd-launcher/quickstart.md` §Validate (owner-gated) — decline-UAC, unreachable-server, and the manual-recipe regression — as the acceptance checklist rows they already describe (no code change; the quickstart already carries them — this task marks them as the US3 acceptance evidence when the live run happens)

**Checkpoint**: All three stories complete; the contract test file pins every FR-00x behavior; live drills remain owner-gated acceptance.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T010 [P] Retarget the download surfaces: the header icon anchor href in `ai-chat-landing/app/page.tsx` → `/api/client-app/install-agi-client.cmd` (one line; `aria-label` unchanged — the 055 contract's `target` field), and the Hermes-lane `REMOTE CLIENT SETUP` sentence in `dify/AGIAssistant/AGI_Assistant.yml` → `[Install AGI Assistant Client App](/api/client-app/install-agi-client.cmd)` with the run instruction updated to "double-click the downloaded install-agi-client.cmd and accept the UAC prompt" (manual recipe kept as the fallback); publish both Dify twins by explicit ID (`194e1edf…`, `7863fbe2…`)
- [X] T011 [P] Update the CDP acceptance script `ai-chat-landing/scripts/install-client-check.mjs` for the retargeted href (the icon's link now targets the launcher route — update the href assertion from `.ps1` to `.cmd`; the launcher-download assertion from T007 covers the rest)
- [X] T012 [P] Docs pointers: `AGENTS.md` (spec-054 blurb + a spec-056 line: launcher artifact, route, double-click/UAC/fetch-fresh contract), `DEPLOY.md` (the client-setup bullet gains the launcher path + the manual recipe as fallback), and the 054/055 spec docs' one-line pointer (the icon/link target per FR-001 — their contracts gain the launcher route as the `target`)
- [X] T013 Run the deterministic battery: `.venv/bin/python -m pytest tests/contract/test_client_launcher_contract.py -q` + full `tests/unit tests/contract -q` green + `cd ai-chat-landing && pnpm test && pnpm typecheck && pnpm lint` green + `node scripts/install-client-check.mjs` PASS + **no redeploy needed** (static file, no pins touched — `stage_client_installer` unchanged) + **no Dify publish beyond T010's twins**
- [ ] T014 Run the quickstart.md live drills on a real client (owner-gated): fresh-VM double-click → UAC → `RESULT: OK` (SC-001); decline + unreachable-server (SC-003); freshness across a re-pin (SC-002); record results — PENDING owner: all deterministic layers green (contract 8/8, route 4/4, acceptance 8/8 VERDICT OK, full battery 1,628 passed, twins published); this is the live Windows-truth layer (double-click/UAC/freshness drills)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (T001)**: read-only verification — first
- **US1 (T002–T005)**: T002/T003 tests first (parallel — different files), then T004 (launcher, makes T002 pass) and T005 (route, makes T003 pass); T004 ∥ T005 (different files)
- **US2 (T006–T007)**: after T004 (the contract file pins the launcher source); T007 ∥ T006
- **US3 (T008–T009)**: after T004; T008 extends the same contract file as T006 (sequential within the file)
- **Polish (T010–T014)**: T010/T011/T012 parallel (different files) after T005 (the retarget needs the route live); T013 after all; T014 owner-gated last

### Within Each User Story

- Tests first (T002/T003 fail before T004/T005)
- The launcher (T004) precedes its extensions (T006/T008) — same file

### Parallel Opportunities

- T002 ∥ T003 (test files)
- T004 ∥ T005 (launcher vs route)
- T006 ∥ T007 (contract test vs CDP script)
- T010 ∥ T011 ∥ T012 (page.tsx/DSL vs script vs docs)

---

## Parallel Example: US1

```bash
# Tests first (parallel, different files):
Task: "launcher content contract in tests/contract/test_client_launcher_contract.py"          # T002
Task: "launcher route tests in ai-chat-landing/app/api/client-app/install-agi-client.cmd/route.test.ts"  # T003
# Then implementation (parallel, different files):
Task: "the launcher in windows/install-agi-client.cmd"                                           # T004
Task: "the route in ai-chat-landing/app/api/client-app/install-agi-client.cmd/route.ts"          # T005
```

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. T001 verify → 2. T002+T003 tests (failing) → 3. T004 launcher + T005 route → tests green → 4. T010 retargets + T011/T012 → T013 battery → **STOP and VALIDATE** (T014 live on a client).

The launcher is one static file and one route — the whole feature is ~5 code artifacts plus tests; US2/US3 are contract-test extensions pinning behavior already inherent in the US1 design.

---

## Notes

- [P] tasks = different files, no dependencies
- The `.ps1` route and `windows/client-install.ps1` are **never touched** (FR-008) — the launcher fetches them at run time
- The launcher is **never regenerated** (static; SC-004) — `stage_client_installer` and the pin machinery are unchanged
- No redeploy needed for the launcher itself (static file read per request); the DSL publish (T010) is the only deployment step
- Live drills (T014) are owner-gated; all deterministic layers are Linux-runnable
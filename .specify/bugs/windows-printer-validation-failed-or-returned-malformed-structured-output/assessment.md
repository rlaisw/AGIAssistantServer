# Bug Assessment: default-printer draft fails with generic "validation failed or malformed structured output"

- **Slug**: windows-printer-validation-failed-or-returned-malformed-structured-output
- **Created**: 2026-12-03
- **Source**: pasted text
- **Verdict**: valid
- **Severity**: high

## Report (verbatim or summarized)

> set my default printer to "Microsoft print to pdf" fail, reason: Windows printer validation failed or returned malformed structured output

## Symptom

Asking the agent to set the default printer to "Microsoft Print to PDF" fails at draft time: the read-only validation probe (`windows_default_printer`) returns `status: error` with the reason *"Windows printer validation failed or returned malformed structured output."* — no proposal is created and nothing mutates. Expected: a `pending-confirmation` draft with the current default printer and caveats, then execution after explicit confirmation.

## Reproduction

1. Open a chat session whose origin resolves to the target machine (local default, or a spec-053 registered remote client).
2. Send "set my default printer to Microsoft print to pdf" → the agent drafts `windows_default_printer`.
3. Draft runs `validate_default_printer` (`actions.py:676`) → `_invoke` → `call_tool("PowerShell", …)` through the WindowsMCP bridge (`client.py:246`).
4. Any exception on both retry attempts → `_validation_failure("Windows printer validation failed or returned malformed structured output.")` (`actions.py:684-687`) → draft error envelope to the user (`service.py:743-750`).

[NEEDS CLARIFICATION: local or remote (spec-053) session; which machine; timestamp.]
[NEEDS CLARIFICATION: was the WindowsMCP scheduled task / client bridge running at the time?]
[NEEDS CLARIFICATION: the audit rows for the failed draft (append-only audit.jsonl) — paste them.]

## Suspected Code Paths

- `src/agentic_rag_mcp/mcp_action/actions.py:676-693` — `validate_default_printer`: bare `except Exception` collapses ~7 distinct failure classes into the one generic reason; the retry loop re-runs the same swallowed detail.
- `src/agentic_rag_mcp/mcp_action/actions.py:684-687` — the verbatim user-facing reason string.
- `src/agentic_rag_mcp/mcp_action/actions.py:273-300` — `_invoke` classifies transport failures and attaches a sanitized actionable `.reason` (`error:windows-mcp-lane-unavailable — … schtasks /run /tn windows-mcp-server`), but passes `audit=None` — no transport audit row either.
- `src/agentic_rag_mcp/mcp_action/actions.py:700-711` — `execute_default_printer` DOES relay `action_exc.reason`; the validation path provably drops it (asymmetry = the defect).
- `src/agentic_rag_mcp/mcp_action/actions.py:258-270` — `parse_marked_json` distinguishes "marker missing" vs "payload malformed", but both vanish into the generic reason downstream.
- `src/agentic_rag_mcp/windows_mcp/client.py:240-389` — `call_tool` envelope classes: `blocked` (validate_args/consent refusal), `error` (`windows-mcp-tool-error`, incl. host text), lane-unavailable, truncation via `bound_text` (4000-char bound can cut the `MCP_ACTION_JSON:` marker line, `client.py:104-111,346`).
- `src/agentic_rag_mcp/windows_mcp/schemas.py:9-10` — `PowerShell` tool schema exists (`command`/`timeout`) — rules out the "unknown tool" class from prior bug `does-not-have-a-powershell-windows-mcp-tool`.
- `src/agentic_rag_mcp/mcp_action/service.py:723-750` — draft-time validation + the user-visible error envelope; spec-053 remote routing (`bridge_target`) multiplies transport failure classes.
- `src/agentic_rag_mcp/mcp_action/actions.py:110-122` — name matching uses PowerShell case-insensitive `-eq`; a name miss yields the *distinct* reason "Expected exactly one … match; found 0" — **the printer name ("Microsoft print to PDF") is exonerated**; the failure happened at transport/parse level.

## Root Cause Hypothesis

The reported reason is the sanitized catch-all for ANY probe failure in `validate_default_printer` — transport outage, blocked/refused call, service tool error, output truncation, marker missing, or base64/JSON decode failure all produce byte-identical user output, and `_invoke` passes `audit=None` so the append-only audit never records the class either. The most probable underlying class, given the fleet history (`.specify/bugs/new-register-user-cannot-change-default-printer` — WindowsMCP lane down on NMGL-6130; `error-windows-mcp-tool-error`; `does-not-have-a-powershell-windows-mcp-tool`), is a WindowsMCP transport failure on the target machine — exactly the class for which the code already carries a sanitized, actionable recovery hint that `validate_default_printer` discards while `execute_default_printer` relays it. Confidence: **medium** (the suppression defect is provable from code; the specific class that triggered this incident needs reproduction).

## Proposed Remediation

**Preferred**: In `validate_default_printer` (and its duplex twin at `actions.py:718-734` for symmetry), catch `_ActionError` ahead of the generic `except Exception` and append/relay its sanitized `.reason` when set — mirroring the existing pattern in `execute_default_printer` (`actions.py:700-711`). That makes the recurring lane-unavailable class self-healing in copy ("recover with: schtasks /run /tn windows-mcp-server") without any host text crossing the boundary (`_ActionError.reason` is only ever the sanitized hint, per the class contract at `actions.py:32-43`). Optionally give `parse_marked_json`'s two classes a bounded, sanitized suffix ("structured output missing" vs "malformed") in the same reason field.

**Alternatives**:
- Also write the transport audit row (pass the audit handle into `_invoke`) so the class is post-mortem-able — spec 047 already sanctions sanitized reasons in the audit; skip if the copy fix alone satisfies.
- Raise the validation `text_bound`/timeout — only warranted if reproduction shows truncation/slow-CIM (`mcp-action-of-set-default-printer-uat-very-slow` history); don't preemptively.

**Files likely to change**:
- `src/agentic_rag_mcp/mcp_action/actions.py`
- `tests/unit/test_mcp_action_actions.py`

**Tests to add or update**:
- Fake host returning the lane-unavailable error envelope → validation reason MUST contain the schtasks recovery hint (today it asserts the generic string; `tests/unit/test_mcp_action_actions.py:268,278` shows the fake-host pattern).
- Marker-missing vs payload-malformed → distinct sanitized reason fragments.
- Both retry attempts exhausted → still an honest `status: error` failure, never a hang or fabricated success.

## Risks & Considerations

- The reason string is user-facing copy and may be pinned by tests/DSL honesty checks/E2E `scripts/mcp-action-check.mjs` phrase-matching — sweep for literal matches before rewording.
- Keep the public-boundary law: only the sanitized `_ActionError.reason` rides out; host text (`windows-mcp-tool-error — {text}`) must stay internal.
- The 2-attempt retry already spends up to ~2×30 s inside the 300 s turn budget; don't grow attempts.
- Fail-safe property confirmed: no mutation path is reachable through this failure — severity is about capability loss + suppressed recovery guidance, not data risk.

## Open Questions

- [NEEDS CLARIFICATION: local or remote session; machine name/IP and timestamp of the incident]
- [NEEDS CLARIFICATION: state of the WindowsMCP scheduled task / spec-053 client bridge at that time]
- [NEEDS CLARIFICATION: paste the audit.jsonl rows for the failed draft turn]
"""Draft, consent, and serialized execution for reviewed MCP-Action proposals."""

from __future__ import annotations

import asyncio
import inspect
import time

from ..office_lanes.proxy import OfficeProxy
from ..remote_clients import TargetResolution
from ..windows_mcp.client import (
    CapturedImage,
    bridge_reset,
    bridge_target,
    call_tool,
)
from ..windows_mcp.open import open_settings
from .actions import parse_marked_json
from .health import HEALTH_ACTION_ID
from .screenshots import get_screenshot_store
from .state import ProposalStore

_OFFER = "Do you want me to do it automatically for you?"
_EXPIRES_IN_S = 900
_HEALTH_WAIT_NOTICE = (
    "Please wait about 2-5 minutes and do not use the keyboard or mouse during "
    "System-Self-Check is running\nuntil the report is finished"
)
# bug verification-screenshot-does-not-display session: the user asked for the
# hands-off wait reminder on the printer actions too — the automation drives
# the desktop during a confirmed execution, so the draft tells the user to
# keep away from keyboard/mouse until the action finishes.
_ACTION_WAIT_NOTICE = (
    "Please wait about 1-2 minutes and do not use the keyboard or mouse "
    "while the automatic action is running\nuntil it is finished"
)
_ACTION_PARAMETERS = {
    "windows_default_printer": frozenset({"printer"}),
    "word_printer_duplex": frozenset({"printer", "orientation"}),
    HEALTH_ACTION_ID: frozenset(),
}
_INTERNAL_ERROR = "Internal MCP-Action error; no automatic action was performed."
_EXECUTION_ERROR = (
    "The reviewed action failed; the mutation outcome is unknown and was not retried."
)
_DEFAULT_PRINTER = "windows_default_printer"
_WORD_DUPLEX = "word_printer_duplex"
_HEALTH = HEALTH_ACTION_ID
_TOTAL_BUDGET_S = 240.0
_DEFAULT_ACTION_BUDGET_S = 60.0
_WORD_ACTION_BUDGET_S = 90.0
_HEALTH_ACTION_BUDGET_S = 180.0
_ACTION_BUDGETS = {
    _DEFAULT_PRINTER: _DEFAULT_ACTION_BUDGET_S,
    _WORD_DUPLEX: _WORD_ACTION_BUDGET_S,
    _HEALTH: _HEALTH_ACTION_BUDGET_S,
}
_DISPLAY_STATUSES = frozenset(
    {"displayed", "partial", "unverified", "attempted-but-failed", "skipped"}
)
_SCREENSHOT_STATUSES = frozenset(
    {"captured", "attempted-but-failed", "skipped-display-unverified", "skipped"}
)
_FOREGROUND_RECT_SCRIPT = r"""
Add-Type -AssemblyName UIAutomationClient
$focused = [System.Windows.Automation.AutomationElement]::FocusedElement
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$window = $focused
while ($window -and
    $window.Current.ControlType -ne [System.Windows.Automation.ControlType]::Window) {
    $window = $walker.GetParent($window)
}
if ($window) {
    $rect = $window.Current.BoundingRectangle
    $region = @(
        [int]$rect.X,
        [int]$rect.Y,
        [int]($rect.X + $rect.Width),
        [int]($rect.Y + $rect.Height)
    )
    $json = @{ region = $region } | ConvertTo-Json -Compress
    Write-Output ('MCP_ACTION_JSON:' +
        [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json)))
}
"""
# Names a restore must never target: the PID-0 pseudo-process ("Idle"),
# kernel/session shells, and service hosts — an App switch to any of them
# can only hunt for ~24 s and fail (bug no-bring-agi-chat-ui-to-front-...).
_Foreground_REJECTS = frozenset(
    {"idle", "system", "registry", "services", "dwm", "logonui", "sihost", "svchost"}
)
# The restore switch is cosmetic — past this bound the answer streams and the
# switch finishes in the background. Above a fast switch (sub-second to a few
# seconds remote) and the ~24 s failed-name timeout path was never worth
# waiting for; 15 s proved pure waste on a301-11120 where the App switch
# failed twice at ~35 s (bound hit, then failure) — 5 s keeps a fast-success
# window without burning answer time (bug mcp-action-of-set-default-printer-
# uat-very-slow, follow-up 2026-11-30).
_RESTORE_BOUND_S = 5.0
# The pre-action foreground window is almost always the chat UI the user just
# confirmed in — its process name lets the finished action switch it back to
# front so the answer (and verification screenshot) is immediately visible.
# UIAutomationClient (assembly load, no csc.exe — the C# here-string variant
# dies on hosts whose .NET Framework compiler is missing, e.g. a301-11120) and
# the same window walk as _FOREGROUND_RECT_SCRIPT.
_FOREGROUND_PROCESS_SCRIPT = r"""
Add-Type -AssemblyName UIAutomationClient
$focused = [System.Windows.Automation.AutomationElement]::FocusedElement
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$window = $focused
while ($window -and
    $window.Current.ControlType -ne [System.Windows.Automation.ControlType]::Window) {
    $window = $walker.GetParent($window)
}
if ($window) {
    $processId = [int]$window.Current.ProcessId
    # PID 0 / inaccessible means no real owner — skip instead of targeting
    # the PID-0 pseudo-process ("Idle"). No bare `return` anywhere: it
    # poisons the tool session (CLIXML stream leak).
    if ($processId -gt 0) {
        $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
        if ($process) {
            # Protected processes can throw on .Path — never leak to the
            # error stream; fall back to ProcessName.exe.
            $path = $null
            try { $path = $process.Path } catch { $path = $null }
            # The App switch tool matches the executable name (WINWORD.EXE
            # form); ProcessName strips the extension, so emit the .exe leaf.
            $name = if ($path) { Split-Path -Leaf $path }
                    else { "$($process.ProcessName).exe" }
            $json = @{ process = $name } | ConvertTo-Json -Compress
            Write-Output ('MCP_ACTION_JSON:' +
                [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json)))
        }
    }
}
"""
_ACTION_RESULT_KEYS = (
    "changed",
    "before",
    "after",
    "verification",
    "caveats",
    "match_count",
    "managed_default",
    "printer",
    "orientation",
    "requested_duplex",
    "reason",
)
_WORD_DISPLAY_KEYS = (
    "preview_ok",
    "view_type",
    "visible",
    "foreground",
    "blank_created",
    "document_count",
    "count_ok",
    "saved_ok",
    "documents_preserved",
)


def _word_display_envelope(value) -> dict:
    """Map Office evidence without relaying proxy text or document metadata."""
    if not isinstance(value, dict):
        status = "attempted-but-failed"
        evidence = {}
    else:
        evidence = {key: value[key] for key in _WORD_DISPLAY_KEYS if key in value}
        proxy_status = value.get("status")
        preview = value.get("preview_ok") is True
        foreground = value.get("foreground") is True
        preserved = value.get("documents_preserved") is True
        if proxy_status in _DISPLAY_STATUSES - {"partial"}:
            status = proxy_status
        elif proxy_status == "ok" and preview and foreground and preserved:
            status = "displayed"
        elif proxy_status in {"ok", "partial"} and preview and preserved:
            status = "partial"
        elif proxy_status in {"ok", "partial"}:
            status = "unverified"
        else:
            status = "attempted-but-failed"
    result = {"status": status, **evidence}
    if status == "partial":
        result["reason"] = "Word Print Preview could not be brought to the foreground."
    elif status == "unverified":
        result["reason"] = "Word Print Preview could not be verified."
    elif status == "attempted-but-failed":
        result["reason"] = "Word Print Preview could not be displayed safely."
    return result


class WindowsDisplay:
    """Open and independently verify only the reviewed printer Settings page."""

    def __init__(self, audit=None, office_proxy=None) -> None:
        self.audit = audit
        # Resolve lazily: constructing the display must not open an OfficeMCP session.
        self.office_proxy = office_proxy if office_proxy is not None else OfficeProxy

    async def show_default_printer(self, conversation_id: str) -> dict:
        try:
            opened = await open_settings("printers", conversation_id, self.audit)
            if not isinstance(opened, dict) or opened.get("status") != "ok":
                return {
                    "status": "attempted-but-failed",
                    "reason": "Windows printer settings could not be opened.",
                }
            verified = await call_tool(
                "WaitFor",
                {
                    "condition": "text",
                    "text": "Printers & scanners",
                    "window_name": "Settings",
                    "timeout": 30,
                    "interval": 0.5,
                    "use_dom": False,
                },
                conversation_id,
                self.audit,
            )
            text = verified.get("text", "") if isinstance(verified, dict) else ""
            if (
                not isinstance(verified, dict)
                or verified.get("status") != "ok"
                or "printers & scanners" not in text.casefold()
            ):
                return {
                    "status": "unverified",
                    "reason": "The Windows printer settings page could not be verified.",
                }
            return {"status": "displayed"}
        except Exception:  # noqa: BLE001 - never expose host or desktop details
            return {
                "status": "attempted-but-failed",
                "reason": "Windows printer settings could not be displayed.",
            }

    async def show_reliability_monitor(self, conversation_id: str) -> dict:
        try:
            opened = await open_settings("reliability monitor", conversation_id, self.audit)
            if not isinstance(opened, dict) or opened.get("status") != "ok":
                return {
                    "status": "attempted-but-failed",
                    "reason": "Reliability Monitor could not be opened.",
                }
            waited = await call_tool(
                "WaitFor",
                {
                    "condition": "window",
                    "window_name": "Reliability Monitor",
                    "timeout": 20,
                    "interval": 0.5,
                    "use_dom": False,
                },
                conversation_id,
                self.audit,
                consent_attempts=2,
            )
            text = waited.get("text", "") if isinstance(waited, dict) else ""
            if (
                isinstance(waited, dict)
                and waited.get("status") == "ok"
                and "reliability monitor" in text.casefold()
            ):
                return {"status": "displayed"}
            return {
                "status": "unverified",
                "reason": "The Reliability Monitor window could not be verified.",
            }
        except Exception:  # noqa: BLE001 - display failures stay separate
            return {
                "status": "attempted-but-failed",
                "reason": "Reliability Monitor could not be displayed.",
            }


    def show_word_print(self) -> dict:
        """Map bounded OfficeProxy evidence without exposing COM/transport text."""
        try:
            proxy = self.office_proxy
            if isinstance(proxy, type) or not hasattr(proxy, "show_word_print"):
                proxy = proxy()
            return _word_display_envelope(proxy.show_word_print())
        except Exception:  # noqa: BLE001 - COM/transport details stay out of chat/audit
            return _word_display_envelope(None)


class ScreenshotCapture:
    """Store one validated host image and return only its public evidence metadata."""

    def __init__(self, store=None, audit=None) -> None:
        self.store = store if store is not None else get_screenshot_store()
        self.audit = audit

    @staticmethod
    def _valid_region(value) -> bool:
        return (
            isinstance(value, list)
            and len(value) == 4
            and all(isinstance(item, int) and not isinstance(item, bool) for item in value)
            and value[2] > value[0]
            and value[3] > value[1]
        )

    async def _foreground_region(self, conversation_id: str) -> list[int] | None:
        try:
            result = await call_tool(
                "PowerShell",
                {"command": _FOREGROUND_RECT_SCRIPT, "timeout": 10},
                conversation_id,
                self.audit,
            )
            if not isinstance(result, dict) or result.get("status") != "ok":
                return None
            if result.get("truncated"):
                return None
            region = parse_marked_json(result.get("text", "")).get("region")
            return region if self._valid_region(region) else None
        except Exception:  # noqa: BLE001 - full-display fallback is the honest default
            return None

    async def _capture_image(self, conversation_id: str, region: list[int] | None):
        arguments = {} if region is None else {"region": region}
        result = await call_tool(
            "Screenshot",
            arguments,
            conversation_id,
            self.audit,
            include_images=True,
            consent_attempts=4,
        )
        images = result.get("images") if isinstance(result, dict) else None
        if (
            not isinstance(result, dict)
            or result.get("status") != "ok"
            or not isinstance(images, list)
            or len(images) != 1
            or not isinstance(images[0], CapturedImage)
        ):
            raise ValueError("one captured image is required")
        return images[0]

    async def capture(self, conversation_id: str) -> dict:
        scope = "full-display"
        region_fallback = None
        try:
            image = None
            region = await self._foreground_region(conversation_id)
            if region is not None:
                try:
                    image = await self._capture_image(conversation_id, region)
                    scope = "foreground-window"
                except Exception:  # noqa: BLE001 - retry only the non-mutating capture
                    region_fallback = "region-capture-failed"
            if image is None:
                scope = "full-display"
                image = await self._capture_image(conversation_id, None)
            artifact = self.store.save(image.data, image.mime_type)
            result = {
                "status": "captured",
                "capture_scope": scope,
                "image_url": artifact.image_url,
                "expires_in_s": _EXPIRES_IN_S,
                "usage": (
                    "Inline this temporary image once as "
                    "![Verification screenshot](<image_url>)."
                ),
            }
            if region_fallback is not None:
                result["region_fallback"] = region_fallback
            return result
        except Exception:  # noqa: BLE001 - no desktop text/path/Base64 crosses here
            result = {
                "status": "attempted-but-failed",
                "capture_scope": scope,
                "reason": "Screenshot capture or storage failed.",
            }
            if region_fallback is not None:
                result["region_fallback"] = region_fallback
            return result


class _EvidenceUnavailable:
    """Safe construction default; the production server wires real adapters."""

    async def show_default_printer(self, conversation_id: str) -> dict:
        return {
            "status": "attempted-but-failed",
            "reason": "Desktop display integration is not configured.",
        }

    def show_word_print(self) -> dict:
        return {"status": "error"}

    async def capture(self, conversation_id: str) -> dict:
        return {
            "status": "attempted-but-failed",
            "reason": "Screenshot capture integration is not configured.",
        }

    async def show_reliability_monitor(self, conversation_id: str) -> dict:
        return {
            "status": "attempted-but-failed",
            "reason": "Reliability Monitor display integration is not configured.",
        }


def _effect(action_id: str, parameters: dict) -> str:
    if action_id == _HEALTH:
        return (
            "Run a read-only desktop health check, publish a temporary report, and display "
            "Reliability Monitor. The check does not repair or change the system; HelpDesk "
            "can help with repairs."
        )
    printer = parameters["printer"].strip()
    if action_id == _DEFAULT_PRINTER:
        return (
            f"Change your default printer to {printer}, "
            "then open Windows printer settings to show the result."
        )
    orientation = parameters["orientation"]
    return (
        f"Set {orientation} duplex for Word printing on {printer}. "
        "This changes the printer-wide configuration and may affect printing outside "
        "the current Word document. Word Print Preview will then open to show the result; "
        "a blank unsaved document may be created solely to show Print Preview."
    )


def _bounded(value: object, fallback: str) -> str:
    return value[:450] if isinstance(value, str) and value else fallback


def _caveats(value: object) -> list[str]:
    if not isinstance(value, list):
        return []
    return [item[:450] for item in value if isinstance(item, str) and item]


def _timing(
    queued_at: float,
    execution_started: float,
    finished: float,
    display_s: float | None = None,
    screenshot_s: float | None = None,
    restore_s: float | None = None,
) -> dict:
    return {
        "queue_wait_s": max(0.0, execution_started - queued_at),
        "execution_s": max(0.0, finished - execution_started),
        "total_s": max(0.0, finished - queued_at),
        "display_s": display_s,
        "screenshot_s": screenshot_s,
        "restore_s": restore_s,
    }


class McpActionService:
    def __init__(
        self,
        store=None,
        actions=None,
        display=None,
        screenshots=None,
        reports=None,
        audit=None,
        clock=None,
        resolver=None,
    ):
        self.store = store if store is not None else ProposalStore()
        self.actions = actions
        self.display = display if display is not None else _EvidenceUnavailable()
        self.screenshots = (
            screenshots if screenshots is not None else _EvidenceUnavailable()
        )
        self.reports = reports
        self.audit = audit
        self._clock = clock if clock is not None else time.monotonic
        self._desktop_lock = asyncio.Lock()
        # spec 053: session-origin resolver (server.py injects
        # _client_resolution) — None keeps every call local-default
        self.resolver = resolver

    async def handle(
        self,
        phase,
        conversation_id,
        dialogue_count,
        query="",
        action_id="",
        parameters=None,
        client_origin: str = "",
    ) -> dict:
        """Prepare, cancel, or execute a proposal; audit never changes the outcome."""
        started = self._clock()
        resolution = self._resolve_target(client_origin)
        try:
            result = await self._handle(
                phase,
                conversation_id,
                dialogue_count,
                query,
                action_id,
                parameters,
                resolution,
            )
        except ValueError:
            result = {"status": "error", "reason": "The action or parameters are invalid."}
        except Exception:  # noqa: BLE001 - public tool boundary must sanitize every failure
            result = {"status": "error", "reason": _INTERNAL_ERROR}
        self._write_audit(phase, conversation_id, result, started,
                           target=resolution.audit_name)
        return result

    def _resolve_target(self, client_origin: str) -> TargetResolution:
        """The one spec-053 routing decision per call (FR-006: a refused or
        unreachable machine NEVER falls back to another machine)."""
        if self.resolver is None:
            return TargetResolution(status="local")
        try:
            resolution = self.resolver(client_origin)
        except Exception:  # noqa: BLE001 - a broken resolver refuses honestly
            resolution = TargetResolution(
                status="refused",
                reason=("refused: the remote-client target could not be "
                        "resolved — nothing ran on any machine"),
            )
        if resolution.status not in {"local", "remote", "refused"}:
            return TargetResolution(status="local")
        return resolution

    async def _handle(
        self,
        phase,
        conversation_id,
        dialogue_count,
        query,
        action_id,
        parameters,
        resolution: TargetResolution,
    ) -> dict:
        if resolution.status == "refused":
            # spec 053 (FR-006): a refused target NEVER re-targets another
            # machine — nothing runs anywhere, and the reason says so
            return {"status": "blocked", "reason": resolution.reason}
        if phase not in {"draft", "confirm", "cancel"}:
            return {"status": "error", "reason": "phase must be draft, confirm, or cancel."}
        if not isinstance(conversation_id, str) or not conversation_id.strip():
            return {
                "status": "error",
                "reason": "conversation_id must be a non-empty string.",
            }
        if type(dialogue_count) is not int or dialogue_count < 0:
            return {"status": "error", "reason": "dialogue_count must be an integer >= 0."}

        if phase in {"confirm", "cancel"}:
            return await self._resolve(
                phase,
                conversation_id,
                dialogue_count,
                query,
                action_id,
                parameters,
                resolution,
            )
        return await self._draft(
            conversation_id,
            dialogue_count,
            action_id,
            parameters,
            query,
            resolution,
        )

    async def _resolve(
        self,
        phase,
        conversation_id,
        dialogue_count,
        query,
        action_id,
        parameters,
        resolution: TargetResolution,
    ) -> dict:
        if action_id != "":
            return {
                "status": "error",
                "reason": f"{phase} must not carry action_id.",
            }
        if parameters is not None:
            return {
                "status": "error",
                "reason": f"{phase} must not carry parameters.",
            }
        queued_at = self._clock()
        decision = self.store.resolve(
            conversation_id, dialogue_count, query, phase=phase
        )
        if phase == "cancel" and decision.status == "cancelled":
            return {
                "status": "cancelled",
                "reason": "No automatic action was performed.",
            }
        if decision.status == "blocked":
            return {"status": "blocked", "reason": decision.reason}
        if self.actions is None or decision.proposal.action_id not in _ACTION_PARAMETERS:
            return {
                "status": "blocked",
                "reason": "Execution is blocked until the live execution gate is approved.",
            }
        # spec 053 edge case: the proposal's target machine is BOUND AT DRAFT
        # TIME — a confirm arriving from a session resolved to a different
        # machine is an unrelated response and never executes
        if decision.proposal.target_name != resolution.audit_name:
            return {
                "status": "blocked",
                "reason": (
                    "The confirmation did not come from the machine the proposal "
                    "targets, so nothing executed. Ask again from that machine."
                ),
            }
        return await self._execute(
            decision.proposal,
            conversation_id,
            queued_at,
            resolution,
        )

    async def _draft(
        self,
        conversation_id,
        dialogue_count,
        action_id,
        parameters,
        query="",
        resolution: TargetResolution | None = None,
    ) -> dict:
        resolution = resolution or TargetResolution(status="local")
        pending = self.store.peek(conversation_id)
        if (
            pending is not None
            and dialogue_count == pending.created_dialogue_count + 1
            and self.store.is_affirmative(query)
        ):
            return {
                "status": "blocked",
                "reason": (
                    "A proposal is pending. Call mcp_action with phase='confirm' "
                    "and no action_id or parameters to execute the stored proposal."
                ),
            }
        if not isinstance(action_id, str) or not action_id.strip():
            return {"status": "ask-back", "reason": "Choose a supported action first."}
        if action_id not in _ACTION_PARAMETERS:
            return {
                "status": "unsupported",
                "reason": "No reviewed automatic action exists for action_id.",
            }
        if action_id == _HEALTH:
            if parameters is None:
                parameters = {}
            if not isinstance(parameters, dict):
                return {"status": "error", "reason": "parameters must be an object."}
            if parameters:
                return {
                    "status": "error",
                    "reason": "system_health_check accepts no parameters.",
                }
            proposal = self.store.create(
                conversation_id,
                action_id,
                {},
                _effect(action_id, {}),
                dialogue_count,
                caveats=["The report may contain sensitive system and reliability details."],
                target_name=resolution.audit_name,
            )
            return {
                "status": "pending-confirmation",
                "action_id": proposal.action_id,
                "effect": proposal.effect,
                "notice": _HEALTH_WAIT_NOTICE,
                "offer": _OFFER,
                "expires_in_s": _EXPIRES_IN_S,
                "caveats": proposal.caveats,
            }
        if parameters is None:
            return {"status": "ask-back", "reason": "Missing required parameter: printer."}
        if not isinstance(parameters, dict):
            return {"status": "error", "reason": "parameters must be an object."}

        expected = _ACTION_PARAMETERS[action_id]
        if set(parameters) != expected and set(parameters) - expected:
            return {
                "status": "error",
                "reason": "parameters must match the action's closed schema.",
            }
        missing = sorted(expected - set(parameters))
        if missing:
            return {
                "status": "ask-back",
                "reason": f"Missing required parameter: {', '.join(missing)}.",
            }
        if parameters["printer"] is None or (
            isinstance(parameters["printer"], str) and not parameters["printer"].strip()
        ):
            return {"status": "ask-back", "reason": "Missing required parameter: printer."}
        if action_id == "word_printer_duplex" and (
            parameters["orientation"] is None
            or (
                isinstance(parameters["orientation"], str)
                and not parameters["orientation"].strip()
            )
        ):
            return {"status": "ask-back", "reason": "Missing required parameter: orientation."}

        parameters = dict(parameters)
        caveats = []
        if self.actions is not None:
            # spec 053: a draft validates against ITS target machine — the
            # bridge context routes the read-back through the resolution
            token = (bridge_target(resolution.client.bridge_url)
                     if resolution.status == "remote" else None)
            try:
                if action_id == _DEFAULT_PRINTER:
                    validation = await self.actions.validate_default_printer(
                        parameters["printer"]
                    )
                else:
                    validation = await self.actions.validate_word_printer_duplex(
                        parameters["printer"], parameters["orientation"]
                    )
            finally:
                if token is not None:
                    bridge_reset(token)
            if not isinstance(validation, dict) or validation.get("status") != "ok":
                reason = (
                    validation.get("reason") if isinstance(validation, dict) else None
                )
                return {
                    "status": "error",
                    "action_id": action_id,
                    "reason": _bounded(
                        reason,
                        "The requested printer could not be validated safely.",
                    ),
                }
            if isinstance(validation.get("printer"), str):
                parameters["printer"] = validation["printer"]
            caveats = _caveats(validation.get("caveats"))

        proposal = self.store.create(
            conversation_id,
            action_id,
            parameters,
            _effect(action_id, parameters),
            dialogue_count,
            caveats=caveats,
            target_name=resolution.audit_name,
        )
        return {
            "status": "pending-confirmation",
            "action_id": proposal.action_id,
            "effect": proposal.effect,
            "notice": _ACTION_WAIT_NOTICE,
            "offer": _OFFER,
            "expires_in_s": _EXPIRES_IN_S,
            "caveats": proposal.caveats,
        }

    async def _execute(self, proposal, conversation_id: str, queued_at: float,
                       resolution: TargetResolution | None = None) -> dict:
        resolution = resolution or TargetResolution(status="local")
        # spec 053: execution, verification, display checks, and capture all
        # run against the PROPOSAL'S bound target machine (FR-009 evidence
        # provenance) — _resolve already refused any cross-machine confirm
        token = (bridge_target(resolution.client.bridge_url)
                 if resolution.status == "remote" else None)
        try:
            return await self.__execute_locked(
                proposal, conversation_id, queued_at)
        finally:
            if token is not None:
                bridge_reset(token)

    async def _foreground_process(self, conversation_id: str) -> str | None:
        """Identify the pre-action foreground window's process name."""
        try:
            result = await call_tool(
                "PowerShell",
                {"command": _FOREGROUND_PROCESS_SCRIPT, "timeout": 10},
                conversation_id,
                self.audit,
            )
        except Exception:  # noqa: BLE001 - restore is best-effort
            return None
        if (
            not isinstance(result, dict)
            or result.get("status") != "ok"
            or result.get("truncated")
        ):
            return None
        # A garbage or marker-less response (CLIXML stream noise, empty
        # script output) must never kill the action — parse failure means
        # no identifiable window, i.e. restore simply skips.
        try:
            payload = parse_marked_json(result.get("text", ""))
        except Exception:  # noqa: BLE001 - probe is best-effort only
            return None
        process = payload.get("process") if isinstance(payload, dict) else None
        if not isinstance(process, str) or not process.strip():
            return None
        # PID-0 pseudo-process ("Idle") and system-shell names must never be
        # restore targets — a doomed App switch burns ~24 s before failing
        # (bug no-bring-agi-chat-ui-to-front-of-desktop-screen).
        if process.strip().casefold() in _Foreground_REJECTS:
            return None
        return process.strip()

    async def _switch_window(self, name: str, conversation_id: str) -> bool:
        """One App switch attempt; every failure collapses to False."""
        try:
            switched = await call_tool(
                "App",
                {"mode": "switch", "name": name},
                conversation_id,
                self.audit,
            )
        except Exception:  # noqa: BLE001 - restore never masks the action result
            return False
        return isinstance(switched, dict) and switched.get("status") == "ok"

    async def _restore_foreground(
        self, previous: str | None, conversation_id: str
    ) -> tuple[dict, float]:
        """Bring the pre-action foreground window (the chat UI) back to front.

        The switch is a cosmetic stage, so it never delays the answer: past
        its bound it keeps running in the background (shielded, not
        cancelled) and the result reports `switching` (bug
        mcp-action-of-set-default-printer-uat-very-slow — a minimized-window
        restore measured 109.5 s and blocked the whole answer).
        """
        started = self._clock()
        if not previous:
            # One fresh probe at restore time: the pre-action probe may have
            # hit a locked screen while the user is usually back by now.
            previous = await self._foreground_process(conversation_id)
        if not previous:
            return (
                {
                    "status": "skipped",
                    "reason": "The pre-action foreground window could not be identified.",
                },
                0.0,
            )
        task = asyncio.create_task(self._switch_window(previous, conversation_id))
        try:
            ok = await asyncio.wait_for(
                asyncio.shield(task), timeout=_RESTORE_BOUND_S
            )
        except TimeoutError:
            # Shield: the switch keeps running. Retrieve any late failure so
            # the loop never logs "Task exception was never retrieved"; the
            # windows-mcp-app audit row lands when the call completes.
            task.add_done_callback(lambda t: t.exception() if not t.cancelled() else None)
            return (
                {
                    "status": "switching",
                    "process": previous,
                    "note": (
                        "The window switch is still running and will finish "
                        "on its own; the answer is complete."
                    ),
                },
                max(0.0, self._clock() - started),
            )
        return (
            {"status": "switched" if ok else "failed", "process": previous},
            max(0.0, self._clock() - started),
        )

    async def __execute_locked(self, proposal, conversation_id: str,
                               queued_at: float) -> dict:
        async with self._desktop_lock:
            execution_started = self._clock()
            queue_wait_s = execution_started - queued_at
            action_budget_s = _ACTION_BUDGETS.get(proposal.action_id, _WORD_ACTION_BUDGET_S)
            if queue_wait_s > _TOTAL_BUDGET_S - action_budget_s:
                finished = self._clock()
                return {
                    "status": "queued-timeout",
                    "action_id": proposal.action_id,
                    "changed": False,
                    "verification": "not-run",
                    "display": {"status": "skipped"},
                    "screenshot": {"status": "skipped"},
                    "reason": "The full action budget was no longer available; nothing executed.",
                    "timing": _timing(queued_at, execution_started, finished),
                }

            # Capture what window is in front BEFORE the automation runs —
            # it is almost always the chat UI the user confirmed in, and it
            # is switched back to front after the action finishes so the
            # answer is immediately visible.
            previous_fg = await self._foreground_process(conversation_id)

            try:
                if proposal.action_id == _HEALTH:
                    raw_result = await self.actions.execute_system_health_check()
                elif proposal.action_id == _DEFAULT_PRINTER:
                    raw_result = await self.actions.execute_default_printer(
                        proposal.parameters["printer"]
                    )
                else:
                    raw_result = await self.actions.execute_word_printer_duplex(
                        proposal.parameters["printer"],
                        proposal.parameters["orientation"],
                    )
            except Exception:  # noqa: BLE001 - host details never cross the tool boundary
                raw_result = None

            if proposal.action_id == _HEALTH:
                result, stage_times = await self._health_execute(
                    raw_result,
                    conversation_id,
                    execution_started,
                    action_budget_s,
                )
                result["restore"], stage_times["restore_s"] = (
                    await self._restore_foreground(previous_fg, conversation_id)
                )
                finished = self._clock()
                result["timing"] = _timing(
                    queued_at, execution_started, finished, **stage_times
                )
                return result

            result = self._action_envelope(raw_result, proposal.action_id)
            stage_times = {"display_s": None, "screenshot_s": None}
            if result["status"] == "ok" and result["verification"] == "verified":
                evidence, stage_times = await self._evidence(
                    conversation_id, proposal.action_id
                )
                result.update(evidence)
            else:
                result["status"] = "error"
                result["display"] = {"status": "skipped"}
                result["screenshot"] = {"status": "skipped"}
                result.setdefault("reason", _EXECUTION_ERROR)

            result["restore"], stage_times["restore_s"] = (
                await self._restore_foreground(previous_fg, conversation_id)
            )
            finished = self._clock()
            result["timing"] = _timing(
                queued_at, execution_started, finished, **stage_times
            )
            return result

    def _health_envelope(self, raw_result: object) -> dict:
        if not isinstance(raw_result, dict) or raw_result.get("status") not in {"ok", "partial"}:
            return {
                "status": "error",
                "action_id": _HEALTH,
                "changed": False,
                "reason": "The system health check failed or returned malformed health data.",
                "display": {"status": "skipped"},
                "screenshot": {"status": "skipped"},
            }
        health = raw_result.get("health")
        if not isinstance(health, dict) or not isinstance(health.get("counts"), dict):
            return {
                "status": "error",
                "action_id": _HEALTH,
                "changed": False,
                "reason": "The system health check returned an invalid health summary.",
                "display": {"status": "skipped"},
                "screenshot": {"status": "skipped"},
            }
        return {
            "status": raw_result.get("status", "ok"),
            "action_id": _HEALTH,
            "changed": False,
            "verification": "reported",
            "health": {
                "status": health.get("status"),
                "score": health.get("score"),
                "counts": dict(health.get("counts") or {}),
                "confidence": health.get("confidence"),
            },
            "helpdesk": _bounded(
                raw_result.get("helpdesk"),
                "HelpDesk can help with any repairs or system changes.",
            ),
            "remediation": _caveats(raw_result.get("remediation")),
            "caveats": _caveats(raw_result.get("caveats")),
        }

    async def _health_execute(
        self,
        raw_result: object,
        conversation_id: str,
        execution_started: float,
        action_budget_s: float,
    ) -> tuple[dict, dict]:
        result = self._health_envelope(raw_result)
        stage_times = {"display_s": None, "screenshot_s": None}
        if result["status"] == "error":
            return result, stage_times

        report_html = raw_result.get("report_html") if isinstance(raw_result, dict) else None
        report = self._publish_health_report(report_html)
        report_text = ""
        if isinstance(report_html, bytes):
            try:
                report_text = report_html.decode("utf-8-sig")
            except UnicodeDecodeError:
                report_text = ""
        elif isinstance(report_html, str):
            report_text = report_html
        if not isinstance(report, dict) or report.get("status") != "published":
            result["report"] = {
                "status": "failed",
                "reason": "The temporary health report could not be published.",
            }
        else:
            url = report.get("report_url")
            result["report"] = {
                "status": "published",
                "report_url": url,
                "expires_in_s": report.get("expires_in_s", _EXPIRES_IN_S),
                "usage": (
                    "When report.host_path_status is 'written', the finalizer "
                    "presents 'Complete report file: <path>' as a clickable link "
                    "to this temporary report URL (plain text when no report was "
                    "published); a bare /mcp-action/reports/ URL must not be "
                    "presented in the answer. "
                    "The complete HTML report is in report.html and is appended "
                    "verbatim by the finalizer. If no host path was written, "
                    "a temporary report link may be used once."
                ),
            }
        if report_text:
            result["report"]["html"] = report_text
        report_file = (
            raw_result.get("report_file") if isinstance(raw_result, dict) else None
        )
        if isinstance(report_file, dict):
            result["report"]["host_path"] = report_file.get("path")
            result["report"]["host_path_status"] = report_file.get("status")
        if result["report"]["status"] != "published":
            result["status"] = "partial"

        display_started = self._clock()
        try:
            display = self.display.show_reliability_monitor(conversation_id)
            if inspect.isawaitable(display):
                display = await display
        except Exception:  # noqa: BLE001 - display failure is independent
            display = None
        display = self._display_envelope(display)
        display_s = max(0.0, self._clock() - display_started)
        result["display"] = display
        if display["status"] != "displayed":
            result["screenshot"] = {"status": "skipped-display-unverified"}
            result["status"] = "partial"
            return result, {"display_s": display_s, "screenshot_s": None}

        if self._clock() - execution_started >= action_budget_s:
            result["screenshot"] = {"status": "skipped"}
            result["budget_exhausted"] = True
            result["status"] = "partial"
            return result, {"display_s": display_s, "screenshot_s": None}

        screenshot_started = self._clock()
        try:
            screenshot = await self.screenshots.capture(conversation_id)
        except Exception:  # noqa: BLE001 - capture failure is independent
            screenshot = None
        screenshot_s = max(0.0, self._clock() - screenshot_started)
        screenshot = self._screenshot_envelope(screenshot)
        result["screenshot"] = screenshot
        if (
            result.get("status") == "ok"
            and screenshot["status"] == "captured"
            and result["report"]["status"] == "published"
            and display["status"] == "displayed"
        ):
            result["status"] = "ok"
        else:
            result["status"] = "partial"
        return result, {"display_s": display_s, "screenshot_s": screenshot_s}

    def _action_envelope(self, raw_result, action_id: str) -> dict:
        empty_state = (
            {"default_printer": None}
            if action_id == _DEFAULT_PRINTER
            else {"duplex": None}
        )
        if not isinstance(raw_result, dict):
            return {
                "status": "error",
                "action_id": action_id,
                "changed": False,
                "before": empty_state,
                "after": dict(empty_state),
                "verification": "unavailable",
                "reason": _EXECUTION_ERROR,
            }
        result = {key: raw_result[key] for key in _ACTION_RESULT_KEYS if key in raw_result}
        result["action_id"] = action_id
        result["status"] = "ok" if raw_result.get("status") == "ok" else "error"
        result["changed"] = result.get("changed") is True
        result.setdefault("before", empty_state)
        result.setdefault("after", dict(empty_state))
        if result.get("verification") not in {"verified", "mismatch", "unavailable", "not-run"}:
            result["verification"] = "unavailable"
        result["caveats"] = _caveats(result.get("caveats"))
        if "reason" in result:
            result["reason"] = _bounded(result["reason"], _EXECUTION_ERROR)
        return result

    async def _ensure_word_foreground(self, display: dict, conversation_id: str) -> dict:
        """Use the supported App switch only after preview evidence exists."""
        if display.get("preview_ok") is not True or display.get("foreground") is not False:
            return display
        try:
            switched = await call_tool(
                "App",
                {"mode": "switch", "name": "WINWORD.EXE"},
                conversation_id,
                self.audit,
            )
            if not isinstance(switched, dict) or switched.get("status") != "ok":
                return display
            retried = await asyncio.to_thread(self.display.show_word_print)
            if isinstance(retried, dict):
                mapped = _word_display_envelope(retried)
                if mapped.get("status") == "displayed":
                    return mapped
        except Exception:  # noqa: BLE001 - retain the original honest partial outcome
            return display
        return display

    async def _evidence(
        self, conversation_id: str, action_id: str = _DEFAULT_PRINTER
    ) -> tuple[dict, dict]:
        display_started = self._clock()
        try:
            if action_id == _WORD_DUPLEX:
                display = await asyncio.to_thread(self.display.show_word_print)
                display = await self._ensure_word_foreground(display, conversation_id)
            else:
                display = await self.display.show_default_printer(conversation_id)
        except Exception:  # noqa: BLE001 - preserve the independently verified setting
            display = None
        display = (
            _word_display_envelope(display)
            if action_id == _WORD_DUPLEX
            else self._display_envelope(display)
        )
        display_s = max(0.0, self._clock() - display_started)
        if display["status"] != "displayed":
            return (
                {
                    "status": "partial",
                    "display": display,
                    "screenshot": {"status": "skipped-display-unverified"},
                },
                {"display_s": display_s, "screenshot_s": None},
            )

        screenshot_started = self._clock()
        try:
            screenshot = await self.screenshots.capture(conversation_id)
        except Exception:  # noqa: BLE001 - preserve the independently verified setting
            screenshot = None
        screenshot_s = max(0.0, self._clock() - screenshot_started)
        screenshot = self._screenshot_envelope(screenshot)
        if action_id == _WORD_DUPLEX and screenshot["status"] != "captured":
            screenshot["reason"] = "The verified Word result could not be captured."
        return (
            {
                "status": "ok" if screenshot["status"] == "captured" else "partial",
                "display": display,
                "screenshot": screenshot,
            },
            {"display_s": display_s, "screenshot_s": screenshot_s},
        )

    def _publish_health_report(self, report_html: object) -> dict:
        if self.reports is None or not isinstance(report_html, (str, bytes)):
            return {"status": "failed"}
        try:
            if hasattr(self.reports, "publish"):
                return self.reports.publish(report_html)
            data = report_html.encode("utf-8") if isinstance(report_html, str) else report_html
            artifact = self.reports.save(data)
            return {
                "status": "published",
                "report_url": artifact.report_url,
                "expires_in_s": _EXPIRES_IN_S,
            }
        except Exception:  # noqa: BLE001 - sanitize publisher/store failures
            return {"status": "failed"}

    @staticmethod
    def _display_envelope(value) -> dict:
        if not isinstance(value, dict) or value.get("status") not in _DISPLAY_STATUSES:
            return {
                "status": "attempted-but-failed",
                "reason": "The verified setting could not be displayed.",
            }
        result = dict(value)
        if "reason" in result:
            result["reason"] = _bounded(
                result["reason"], "The verified setting could not be displayed."
            )
        return result

    @staticmethod
    def _screenshot_envelope(value) -> dict:
        if not isinstance(value, dict) or value.get("status") not in _SCREENSHOT_STATUSES:
            value = None
        result = dict(value) if isinstance(value, dict) else {}
        image_url = result.get("image_url")
        if result.get("status") == "captured" and not (
            isinstance(image_url, str)
            and image_url.startswith(("http://", "https://"))
        ):
            result = {"status": "attempted-but-failed"}
        if result.get("status") != "captured":
            result.pop("image_url", None)
            result.pop("expires_in_s", None)
            result.pop("usage", None)
            result.setdefault("status", "attempted-but-failed")
            result["reason"] = _bounded(
                result.get("reason"), "The verified result could not be captured."
            )
        return result

    def _write_audit(self, phase, conversation_id, result: dict, started: float,
                     target: str | None = None) -> None:
        if self.audit is None:
            return
        try:
            status = result.get("status", "error")
            action_id = result.get("action_id")
            if action_id not in _ACTION_PARAMETERS:
                action_id = ""
            if status == "pending-confirmation":
                decision = "proposed"
            elif status == "cancelled":
                decision = "cancelled"
            elif status in {"ok", "partial"}:
                decision = "executed"
            elif status in {"blocked", "queued-timeout", "ask-back", "unsupported"}:
                decision = "blocked"
            else:
                decision = "error"
            label = f"{action_id}:{status}" if action_id else status
            display = result.get("display")
            screenshot = result.get("screenshot")
            display_status = (
                display.get("status", "not-attempted")
                if isinstance(display, dict)
                else "not-attempted"
            )
            screenshot_status = (
                screenshot.get("status", "not-attempted")
                if isinstance(screenshot, dict)
                else "not-attempted"
            )
            verification = result.get("verification", "not-attempted")
            outcome = (
                f"{label}:verification={verification}:display={display_status}"
                f":screenshot={screenshot_status}"
            )
            restore = result.get("restore")
            if isinstance(restore, dict):
                outcome += f":restore={restore.get('status', 'not-attempted')}"
            health = result.get("health")
            if isinstance(health, dict):
                counts = health.get("counts") if isinstance(health.get("counts"), dict) else {}
                outcome += (
                    f":health={health.get('status')}:score={health.get('score')}"
                    f":pass={counts.get('pass')}:warn={counts.get('warn')}"
                    f":fail={counts.get('fail')}:skip={counts.get('skip')}"
                    f":confidence={health.get('confidence')}"
                )
            report = result.get("report")
            if isinstance(report, dict):
                outcome += f":report={report.get('status')}"
            kwargs = {"outcome": outcome}
            if decision != "executed":
                # Bug new-register-user-cannot-change-default-printer: the
                # envelope names the ACTIONABLE cause when the action result
                # carries one (e.g. the WindowsMCP lane outage hint with its
                # exact recovery command) instead of the bare generic line —
                # the hint is sanitized at its source (actions._invoke) and
                # carries no host text.
                result_reason = result.get("reason")
                suffix = f" {result_reason}" if isinstance(result_reason, str) and result_reason else ""
                kwargs["reason"] = (
                    f"{label}: reviewed MCP-Action request was not executed.{suffix}"
                )
            timing = result.get("timing")
            self.audit.write_attempt(
                decision=decision,
                operation="mcp-action",
                normalized_path=None,
                allowed_root="windows-desktop",
                conversation_id=(
                    conversation_id
                    if isinstance(conversation_id, str) and conversation_id.strip()
                    else None
                ),
                duration_s=max(0.0, self._clock() - started),
                timing=timing if isinstance(timing, dict) else None,
                target=target,
                **kwargs,
            )
        except Exception:  # noqa: BLE001 - persistence failure cannot rewrite host truth
            return

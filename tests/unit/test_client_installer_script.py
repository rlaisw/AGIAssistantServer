"""Spec 054 unit: source-level contract of the client installer script.

The installer runs on org Windows clients — this suite pins its SOURCE (the
served artifact) so a regression in any load-bearing behavior fails before
anything ships: component coverage, dependency SKIP propagation, hidden
starts, host-only firewall scope, fail-closed pins, boundary refusals, the
credential gate, and the RESULT/exit-code honesty (contracts/installer-artifact.md).
"""

from __future__ import annotations

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
INSTALLER = REPO_ROOT / "windows" / "client-install.ps1"

COMPONENTS = ("windows-mcp", "office-mcp", "port-bridge", "firewall-rules", "health-script")
DEPENDENCIES = {
    "windows-mcp": [],
    "office-mcp": [],
    "port-bridge": ["windows-mcp", "office-mcp"],
    "firewall-rules": ["port-bridge"],
    "health-script": [],
}


def source() -> str:
    return INSTALLER.read_text(encoding="utf-8")


# --- T005 base: pin table + vocabulary + credential gate ---------------------


def test_pin_table_present_and_wellformed() -> None:
    src = source()
    assert re.search(r"\$PIN_BRIDGE_PY_SHA256\s*=\s*'([0-9a-f]{64})'", src)
    assert re.search(r"\$PIN_HEALTH_SCRIPT_SHA256\s*=\s*'([0-9a-f]{64})'", src)
    assert re.search(r"\$PIN_WINDOWS_MCP_VERSION\s*=\s*['\"][^'\"]+['\"]", src)
    assert re.search(r"\$PIN_OFFICE_MCP_VERSION\s*=\s*['\"][^'\"]+['\"]", src)


def test_summary_vocabulary_and_result_line() -> None:
    src = source()
    statuses = re.search(
        r"\[ValidateSet\('(?P<set>[^']*(?:','[^']*)*)'\)\]\[string\]\$Status", src
    )
    assert statuses, "Add-Result must validate the status vocabulary"
    allowed = set(statuses.group("set").split("','"))
    assert allowed == {"PASS", "REPAIRED", "FAIL", "SKIP"}
    assert "RESULT: OK" in src
    assert "RESULT: PARTIAL/FAILED" in src
    assert "exit 0" in src and "exit 1" in src


def test_result_ok_only_when_no_failures_or_skips() -> None:
    src = source()
    ok_guard = re.search(
        r"\$ok = \(\(\$failedCount -eq 0\) -and \(\$skipCount -eq 0\)"
        r" -and \(\$selfFail.Count -eq 0\)\)",
        src,
    )
    assert ok_guard, "RESULT: OK requires zero FAIL, zero SKIP, zero self-check failures"
    assert "if ($ok) {" in src, "exit 0 must be guarded by the OK verdict"


def test_no_credentials_in_source_or_summary() -> None:
    src = source()
    secretish = re.compile(
        r"(?i)(api[_-]?key|secret|password|token|credential)\s*=\s*['\"][^'\"]{6,}"
    )
    matches = secretish.findall(src)
    assert not matches, f"credential-shaped literals in the installer: {matches[:3]}"
    assert "PROFILES_PROVISION_TOKEN" not in src
    assert "ENTRA_CLIENT_SECRET" not in src


# --- T006 US1: component coverage + hidden starts + host-only firewall -------


def test_all_five_components_run() -> None:
    src = source()
    for name in COMPONENTS:
        assert re.search(
            r"Invoke-Component\s+-Name\s+'" + re.escape(name) + r"'", src
        ), f"missing Invoke-Component for {name}"


def test_dependency_skip_propagation() -> None:
    src = source()
    for name, deps in DEPENDENCIES.items():
        call = re.search(
            r"Invoke-Component\s+-Name\s+'" + re.escape(name) + r"'(.{0,200})",
            src,
            re.DOTALL,
        )
        assert call, name
        for dep in deps:
            assert re.search(
                r"-Depends\s+@\(([^)]*)\)", call.group(1)
            ), f"{name} must declare -Depends"
            assert f"'{dep}'" in re.search(r"-Depends\s+@\(([^)]*)\)", call.group(1)).group(1), (
                f"{name} depends must list {dep}"
            )
    assert "dependency failed:" in src, "SKIP detail must name the failed dependency"


def test_hidden_start_on_every_spawn_and_task() -> None:
    src = source()
    wrappers = src.count("Start-Process -WindowStyle Hidden")
    assert wrappers >= 3, f"every spawned service must use Start-Process -WindowStyle Hidden (found {wrappers})"
    assert (
        re.search(r"'\-NoProfile \-ExecutionPolicy Bypass \-WindowStyle Hidden \-File \"' \+ \$Wrapper", src)
        or "'-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"' + $Wrapper" in src
    ), "scheduled task actions must launch the wrapper with -WindowStyle Hidden"
    assert "New-ScheduledTaskTrigger -AtStartup" in src, "bridge autostart must survive reboots"
    assert "-AtLogOn" in src, "session-bound services autostart at logon"


def test_task_action_probe_requires_hidden_form() -> None:
    src = source()
    probe = re.search(
        r"if \(\$existing -and \(\$existing -like '\*-WindowStyle Hidden\*'\)", src
    )
    assert probe, "Ensure-Task must only accept a hidden-window action string"
    assert "missing hidden-window form" in src, "self-check names non-hidden actions"


def test_firewall_rules_host_scoped_only() -> None:
    src = source()
    assert "'agentic-rag windows-mcp bridge'" in src
    assert "'agentic-rag officemcp bridge'" in src
    assert "-Port 18800" in src and "-Port 18888" in src
    scoped = re.findall(r"-RemoteAddress \$SERVICE_HOST", src)
    assert len(scoped) >= 2, "both rules must scope RemoteAddress to the service host variable"
    assert "$SERVICE_HOST = '10.161.141.94'" in src
    assert not re.search(r"-RemoteAddress\s+(?!\$SERVICE_HOST)['\"]?Any", src), (
        "never an open RemoteAddress"
    )


# --- T016 US2: idempotent pre-state + in-place upgrade ------------------------


def test_prestate_probe_functions_exist() -> None:
    src = source()
    for fn in (
        "Test-PortListening",
        "Get-FileSha256Hex",
        "Write-BytesAtomic",
        "Ensure-Task",
        "Ensure-FirewallRule",
        "Get-TaskActionString",
    ):
        assert f"function {fn}" in src, f"missing helper {fn}"


def test_health_embed_is_plain_base64_no_stream_handling() -> None:
    """Live bug (client NMGL-6130, 2026-12-01): gzip decompression under PS 5.1
    crashed twice with ConvertToFinalInvalidCastException (GZipStream → byte[]).
    The gzip layer is deleted outright — both artifacts embed as plain base64
    and decode via [System.Convert]::FromBase64String, the path bridge.py has
    always used. No stream handling may return to this installer."""
    src = source()
    assert "$HEALTH_PS1_B64" in src, "health embed variable is the plain b64 form"
    assert "$HealthBytes = [System.Convert]::FromBase64String($HEALTH_PS1_B64)" in src
    assert "GZipStream" not in src, "no gzip stream handling anywhere"
    assert "CopyTo(" not in src, "no stream copying anywhere"
    assert "Expand-GzipBytes" not in src, "the decompress helper is gone"


def test_native_calls_never_crash_on_stderr_progress() -> None:
    """Live bug (NMGL-6130, same day): with $ErrorActionPreference='Stop' (the
    installer's top-level setting), PS 5.1 turns a native command's stderr
    line into a terminating NativeCommandError — uv's progress output
    ("Downloading cpython-3.14.10…", "Resolved 63 packages…") FAILED both
    services mid-download. Every native invocation must run through the
    EAP=Continue wrapper and be judged by its real exit code only."""
    src = source()
    assert "function Invoke-Native" in src, "the EAP=Continue native wrapper exists"
    assert "$ErrorActionPreference = 'Continue'" in src
    # all four native call sites go through the wrapper
    for call in (
        "Invoke-Native { winget install --id astral-sh.uv",
        "Invoke-Native { powershell -NoProfile -ExecutionPolicy Bypass",
        "Invoke-Native { uv tool install --upgrade ('windows-mcp=='",
        "Invoke-Native { uv tool install --upgrade ('officemcp=='",
    ):
        assert call in src, f"native call must be wrapped: {call}"
    # no bare native invocations remain at the call sites
    assert "& uv tool install" not in src, "bare uv invocation (no wrapper)"
    assert "& winget install" not in src, "bare winget invocation (no wrapper)"
    # invalid tool env (interrupted earlier run, seen live: "missing Python
    # executable") is rebuilt via the sanctioned uv --force retry
    assert src.count("uv tool install --force") == 2, "both tools carry the --force rebuild retry"
    # office entry point is the DEPLOY.md console script (officemcp sse …),
    # not a -m module guess (live bug: wrong entry never bound the port)
    assert "officemcp.exe" in src and "'sse','--port','8888'" in src
    assert "'-m','officemcp'" not in src, "no -m module invocation for office"
    # timeouts name their cause: log tail rides the thrown message
    assert src.count("Log tail:") == 2, "both service timeouts append the log tail"
    # Start-Process stdout/stderr must redirect to DIFFERENT files (same-file
    # redirect throws — empty-log live bug); office now mirrors windows' two files
    assert src.count("-RedirectStandardError '") == 2
    assert "office-mcp.error.log" in src, "office has its own stderr file"
    # owner addition 2026-12-01: the summary carries the port-owner evidence
    # table (port -> owning process name) after the self-check
    assert "Get-NetTCPConnection -LocalPort 18800,18888,8800,8888 -State Listen" in src
    assert "Listening port owners:" in src
    # run dir created before the wrappers are written into it (live bug:
    # Set-Content into a never-created run\ dir -> DirectoryNotFoundException)
    assert "New-Item -ItemType Directory -Path $RunDir -Force" in src, (
        "the run dir must exist before any wrapper write"
    )
    # PS 5.1 ScheduledTasks surface (live bug: ExecutionTimeMax is PS 7+):
    # - parameter name is -ExecutionTimeLimit; zero (PT0S) = no time limit so
    #   the persistent services/bridge are never killed by the 3-day default
    # - logon trigger/principal take DOMAIN\user, not a profile path
    assert " -ExecutionTimeMax" not in src, "PS 7+-only parameter used in a call"
    assert "-ExecutionTimeLimit (New-TimeSpan -Seconds 0)" in src, (
        "PS 5.1 parameter with explicit no-limit"
    )
    assert 'AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"' in src, (
        "logon trigger names the account, not the profile path"
    )
    assert r'-UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive' in src, (
        "principal names the account"
    )


def test_stale_health_script_upgraded_in_place() -> None:
    src = source()
    assert re.search(r"if \(\$existing -eq \$PIN_HEALTH_SCRIPT_SHA256\)", src) or (
        "-eq $PIN_HEALTH_SCRIPT_SHA256" in src
    ), "health pre-state compares the staged hash to the pin"
    assert "stale" in src, "pre-state vocabulary distinguishes stale copies"
    assert "staged health script hash mismatch after write" in src, (
        "post-write hash verify is the fail-closed gate"
    )
    assert "upgraded in place" in src


def test_repaired_status_emitted_for_repairs_and_installs() -> None:
    src = source()
    assert src.count("-Status 'REPAIRED'") >= 4, "install/repair/upgrade paths report REPAIRED"
    assert "Register-ScheduledTask" in src and "-Force" in src, (
        "task registration is key-idempotent (same task name, -Force)"
    )


def test_no_duplicate_artifact_names() -> None:
    src = source()
    assert not re.search(r"Get-Random|Guid\(\)|Get-Date -Format .[ymdHMs]{6,}", src), (
        "idempotency keys are stable names/dates never appear in artifact names"
    )


# --- T019 US3: self-check + registration snippet ------------------------------


def test_self_check_block_covers_ports_bridges_hash_hidden() -> None:
    src = source()
    block = src[src.index("Self-check (FR-010)"):src.index("Registration snippet")]
    for port in ("8800", "8888", "18800", "18888"):
        assert port in block, f"self-check must probe port {port}"
    assert "listening" in block
    assert "MISMATCH" in block, "staged hash verdict is honest about mismatches"
    assert "-WindowStyle Hidden" in block, "hidden-window verdict in the self-check"


def test_registration_snippet_is_credential_free_toml() -> None:
    src = source()
    snippet = src[src.index("Registration snippet"):]
    assert '[clients."' in snippet, "snippet pre-fills the registry toml key"
    assert "name = " in snippet and "bridge_url = " in snippet and "enabled = true" in snippet
    assert "$env:COMPUTERNAME" in snippet, "snippet carries the machine name"
    assert ":18800/sse" in snippet, "bridge_url targets the client's own bridge"
    ip_fn = src.index("function Get-PrimaryIPv4")
    assert "DefaultIPGateway" in src[ip_fn:ip_fn + 1200], (
        "origin IP mirrors the health script's default-route adapter preference"
    )


# --- T022 US4: boundary refusals before any mutation --------------------------


def test_boundary_refusals_before_any_mutation() -> None:
    src = source()
    elevation = src.index("IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)")
    first_component = src.index("Invoke-Component -Name 'windows-mcp'")
    body = src[:first_component]
    assert "Run as Administrator" in body[:elevation + 2000], "honest elevation refusal message"
    assert "exit 1" in src[:src.index("# ---------------------------------------------------------------------------\n# Component: windows-mcp")], (
        "every boundary refusal exits non-zero BEFORE any component runs"
    )
    # T033 (owner amendment 2026-12-01 / FR-012): uv is auto-installed when
    # missing (winget -> official astral installer), with the session PATH
    # refreshed in-process; only a double failure refuses honestly.
    assert "astral-sh.uv" in body, "winget install attempt"
    assert "astral.sh/uv/install.ps1" in body, "official installer fallback"
    assert "GetEnvironmentVariable('Path', 'Machine')" in body, "PATH refreshed from registry"
    assert "could not be installed automatically" in body, "honest double-failure refusal"
    assert "uv installed and available for this run" in body, "bootstrap success is reported"
    # T029 (convergence): the bridge launches via py — its availability must
    # also refuse up front, not fail mid-run at port-bridge.
    assert "Get-Command py" in body, "py availability is probed before any mutation"
    assert "py (the Python 3.9+ launcher) is not on PATH" in body, (
        "py boundary refusal names the missing launcher"
    )
    # T030 (convergence): concurrent-run guard — a named mutex held before
    # any mutation; a second simultaneous run refuses honestly.
    assert "System.Threading.Mutex" in body, "run-lock uses a named mutex"
    assert "Global\\agentic-rag-client-install" in body, "stable named mutex"
    assert "already running on this machine" in body, "concurrent-run refusal message"
    # T031 (convergence): OS-build boundary — named honest refusal on a
    # non-Windows-11/unsupported edition before any mutation.
    assert "Win32_OperatingSystem" in body, "OS caption probe"
    assert "unsupported build" in body, "named refusal for unsupported builds"
    assert "Windows 11" in body, "target build is named"


def test_component_failures_name_component_and_continue_independents() -> None:
    src = source()
    runner = src[src.index("function Invoke-Component"):]
    runner = runner[: runner.index("\n}\n") + 3]
    assert "Add-Result -Name $Name -Status 'FAIL'" in runner, (
        "the runner converts thrown errors into a named FAIL"
    )
    assert "catch" in runner
    assert "foreach ($port in 8800, 8888, 18800, 18888)" in src, (
        "self-check re-verifies every port after all components ran"
    )
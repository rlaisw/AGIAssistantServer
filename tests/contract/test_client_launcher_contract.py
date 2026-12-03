"""Spec 056 contract: the launcher artifact (windows/install-agi-client.cmd).

The launcher is the user-facing entry to the spec-054 installer: double-click ->
UAC -> fetch-fresh run. It is a static plain-text file, never regenerated, so its
content is pinned by this source contract (the same discipline as the installer
source contract). Every FR-00x behavior of the spec traces to a pinned string.
"""

from __future__ import annotations

import hashlib
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = REPO_ROOT / "windows" / "install-agi-client.cmd"

FETCH_URL = "http://agia.tvb.com.hk/api/client-app/install.ps1"


def source() -> str:
    return LAUNCHER.read_text(encoding="utf-8")


def test_launcher_exists_in_repo() -> None:
    assert LAUNCHER.is_file(), "windows/install-agi-client.cmd must exist in the repo"


def test_plain_text_under_1kb() -> None:
    raw = LAUNCHER.read_bytes()
    assert len(raw) < 1024, f"launcher must stay under 1 KB (SC-004); is {len(raw)} bytes"
    raw.decode("utf-8")  # plain text, no binary packing (FR-005)


def test_byte_stable_never_regenerated() -> None:
    """SC-004: the launcher never changes when the installer is re-pinned —
    its sha256 is recorded here as evidence; a change is a deliberate contract
    update that must update this pin."""
    sha = hashlib.sha256(LAUNCHER.read_bytes()).hexdigest()
    assert sha == LAUNCHER_SHA256_EVIDENCE, (
        f"launcher byte-drift: {sha} != pinned {LAUNCHER_SHA256_EVIDENCE} "
        "(update the pin deliberately if the launcher contract changes)"
    )


def test_elevation_shim_self_relaunch_runas() -> None:
    """FR-002: unelevated double-click must reach the native UAC prompt via a
    self-relaunch with -Verb RunAs; the elevation probe precedes everything."""
    src = source()
    assert "net session" in src, "elevation probe (net session)"
    assert "-Verb RunAs" in src, "self-relaunch triggers the native UAC prompt"
    assert "%~f0" in src, "the launcher re-launches ITSELF (no second file)"
    # probe happens before any fetch/run leg
    assert src.index("net session") < src.index("Invoke-WebRequest"), (
        "elevation is probed before any network work"
    )


def test_fetch_fresh_only_no_local_paths() -> None:
    """FR-003/FR-004 (US2): the run leg executes ONLY the fetched %TEMP% copy;
    no local execution path may exist anywhere in the launcher."""
    src = source()
    assert FETCH_URL in src, "the fetch URL constant (the .ps1 route)"
    assert "%TEMP%" in src and "agi-install.ps1" in src, "transient fetch target"
    assert "%~dp0" not in src, "NO launcher-relative file execution (fetch-fresh only)"
    assert "Downloads" not in src, "NO Downloads-folder file execution"
    assert "invoke-webrequest" in src.lower(), "the elevated leg fetches via HTTP"
    assert "-UseBasicParsing" in src, "PS 5.1-safe fetch (no IE-DOM parser)"
    assert src.count("http://") + src.count("https://") == 1, (
        "the fetch URL is the only URL constant in the launcher"
    )
    # T006 (US2): the RUN line executes the transient fetch target and nothing
    # else — every run is a fresh fetch; no stashed copy may ever be reused.
    # (Filter to actual powershell -File invocations; the manual-recipe echo
    # line legitimately prints a bare install.ps1 reference.)
    run_lines = [
        ln for ln in src.splitlines()
        if "-ExecutionPolicy Bypass -File" in ln and "echo" not in ln.lower()
    ]
    assert run_lines, "the run line exists"
    for ln in run_lines:
        assert "%TMP_PS1%" in ln, (
            f"the run line executes ONLY the transient fetch target: {ln.strip()!r}"
        )
        assert "%~" not in ln and "C:" not in ln, (
            f"no local/absolute path on the run line: {ln.strip()!r}"
        )


def test_per_invocation_policy_bypass() -> None:
    """FR-003: the run leg uses the same explicit per-run policy bypass as the
    manual recipe."""
    src = source()
    assert "-ExecutionPolicy Bypass -File" in src, (
        "explicit per-invocation bypass on the run line"
    )
    assert "Set-ExecutionPolicy" not in src, "the launcher must not change machine policy"


def test_honest_failure_paths() -> None:
    """FR-002 (decline) / FR-007 (fetch failure): named, zero-mutation aborts;
    FR-005/006: no launcher text claims success — the installer's RESULT: line
    is the only evidence.

    UAC-decline note (honest design): the launcher cannot observe the UAC
    verdict — a decline means Windows refuses the re-launch and the elevated
    leg NEVER STARTS. The launcher's unelevated leg prints only the request
    line ("Requesting Administrator") and exits; no text claims elevation or
    installation happened. The fetch-failed block carries the explicit
    "Nothing was changed" honesty line."""
    src = source()
    assert "Requesting Administrator" in src, (
        "the unelevated leg names the UAC request (and nothing more)"
    )
    assert "could not fetch" in src.lower(), "fetch failure is named (FR-007)"
    assert "powershell -NoProfile -ExecutionPolicy Bypass -File" in src, (
        "the manual-recipe fallback is printed verbatim"
    )
    assert "exit /b 1" in src, "fetch failure exits non-zero"
    assert "pause" in src.lower(), "console is held so RESULT: is readable (FR-006)"
    assert "Nothing was changed" in src, "fetch failure states zero mutation"
    # success claims belong to the installer, never to the launcher
    assert "RESULT: OK" not in src, "the launcher never prints the installer's success line"
    assert "install complete" not in src.lower(), "no launcher-authored success text"


def test_no_installer_content_no_credentials() -> None:
    """FR-005 whitelist: the launcher carries NO installer content and NO
    credential-shaped literals (the .exe method's risks do not smuggle back)."""
    src = source()
    assert "$PIN_" not in src, "no pin table (installer content)"
    assert "FromBase64String" not in src, "no embedded base64 payload"
    assert len(src.splitlines()) < 40, "a shim, not a program (< 40 lines)"
    secretish = re.compile(
        r"(?i)(api[_-]?key|secret|password|token|credential)\s*=\s*['\"][^'\"]{4,}"
    )
    assert not secretish.search(src), "no credential-shaped literals"
    assert "ENTRA_CLIENT" not in src and "api_key" not in src.lower(), (
        "no config-coupled secrets"
    )


# Evidence pin: the launcher is byte-stable (SC-004). Updated deliberately only
# when the launcher contract itself changes (spec 056 contracts/launcher-artifact.md).
LAUNCHER_SHA256_EVIDENCE = "636217b0c065993883c6136158b285f5cd4f1d57b2c1d484abdce201d3f387df"
"""Spec 054 contract: the client installer pin table must match the repo.

The installer is served verbatim by the Chat UI download route; a pin that
drifts from the repo constants ships a stale installer silently. This test
is the drift guard (contracts/installer-pins.md).
"""

from __future__ import annotations

import base64
import hashlib
import re
from pathlib import Path

import pytest

from agentic_rag_mcp.deploy import host_assets
from agentic_rag_mcp.mcp_action.health import HEALTH_SCRIPT_SHA256

REPO_ROOT = Path(__file__).resolve().parents[2]
INSTALLER = REPO_ROOT / "windows" / "client-install.ps1"
BRIDGE = REPO_ROOT / "services" / "client-bridge" / "bridge.py"
HEALTH = REPO_ROOT / "windows" / "health-check.ps1"

PIN_BRIDGE_RE = re.compile(r"\$PIN_BRIDGE_PY_SHA256\s*=\s*'([0-9a-f]{64})'")
PIN_HEALTH_RE = re.compile(r"\$PIN_HEALTH_SCRIPT_SHA256\s*=\s*'([0-9a-f]{64})'")
PIN_WINVER_RE = re.compile(r"\$PIN_WINDOWS_MCP_VERSION\s*=\s*'([^']+)'")
PIN_OFFVER_RE = re.compile(r"\$PIN_OFFICE_MCP_VERSION\s*=\s*'([^']+)'")
EMBED_HEALTH_RE = re.compile(r"\$HEALTH_PS1_B64 = @'\n(.*?)\n'@", re.DOTALL)
EMBED_BRIDGE_RE = re.compile(r"\$BRIDGE_PY_B64 = @'\n(.*?)\n'@", re.DOTALL)


class _Report:
    def __init__(self) -> None:
        self.rows: list[tuple[str, str, str]] = []

    def add(self, key: str, status: str = "ok", *, evidence: str = "") -> None:
        self.rows.append((key, status, evidence))


def _source() -> str:
    return INSTALLER.read_text(encoding="utf-8")


def test_installer_exists_in_repo() -> None:
    assert INSTALLER.is_file(), "windows/client-install.ps1 must exist in the repo"


def test_bridge_pin_matches_repo_bridge() -> None:
    match = PIN_BRIDGE_RE.search(_source())
    assert match, "installer pin table missing PIN_BRIDGE_PY_SHA256"
    assert match.group(1) == hashlib.sha256(BRIDGE.read_bytes()).hexdigest()


def test_health_pin_matches_health_constant() -> None:
    match = PIN_HEALTH_RE.search(_source())
    assert match, "installer pin table missing PIN_HEALTH_SCRIPT_SHA256"
    assert match.group(1) == HEALTH_SCRIPT_SHA256


def test_version_pins_match_deploy_constants() -> None:
    source = _source()
    assert (
        PIN_WINVER_RE.search(source).group(1)
        == host_assets.CLIENT_WINDOWS_MCP_VERSION
    )
    assert (
        PIN_OFFVER_RE.search(source).group(1)
        == host_assets.CLIENT_OFFICE_MCP_VERSION
    )


def test_embedded_blobs_hash_to_their_pins() -> None:
    source = _source()
    health_blob = base64.b64decode(EMBED_HEALTH_RE.search(source).group(1))
    bridge_blob = base64.b64decode(EMBED_BRIDGE_RE.search(source).group(1))
    assert (
        hashlib.sha256(bridge_blob).hexdigest()
        == PIN_BRIDGE_RE.search(source).group(1)
    )
    assert (
        hashlib.sha256(health_blob).hexdigest()
        == PIN_HEALTH_RE.search(source).group(1)
    )


def test_deploy_regeneration_is_idempotent(tmp_path) -> None:
    """stage_client_installer: a current installer is untouched; a stale pin
    is regenerated in place and re-verified; a health source that drifted
    from its own pin fails closed (contracts/installer-pins.md)."""
    from agentic_rag_mcp.deploy.host_assets import HostAssetError

    installer = tmp_path / "client-install.ps1"
    installer.write_text(INSTALLER.read_text(encoding="utf-8"), encoding="utf-8")
    report = _Report()

    # current pins -> byte-identical, status=current
    host_assets.stage_client_installer(report, installer=installer)
    assert installer.read_text(encoding="utf-8") == INSTALLER.read_text(encoding="utf-8")
    assert any(
        r[0] == "client-installer" and "status=current" in r[2] for r in report.rows
    )

    # stale bridge pin -> regenerated and verified back to the current content
    original = installer.read_text(encoding="utf-8")
    installer.write_text(
        host_assets._PIN_BRIDGE_RE.sub(
            lambda m: m.group(1) + "0" * 64 + m.group(2), original
        ),
        encoding="utf-8",
    )
    assert installer.read_text(encoding="utf-8") != original, "fixture must drift"
    host_assets.stage_client_installer(_Report(), installer=installer)
    assert installer.read_text(encoding="utf-8") == original, "regeneration restored content"

    # a health source that drifted from its own pin -> fail closed
    bad_health = tmp_path / "bad-health.ps1"
    bad_health.write_bytes(HEALTH.read_bytes() + b"\n# drifted\n")
    with pytest.raises(HostAssetError):
        host_assets.stage_client_installer(
            _Report(), installer=installer, health_source=bad_health
        )
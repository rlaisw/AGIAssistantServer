"""Stage reviewed host assets for the Windows health check (spec 048, T024).

Copies ``windows/health-check.ps1`` to the fixed host path, verifies the pinned
SHA-256 on both sides, and fails closed without touching machine policy.

Spec 054 adds the client installer: ``windows/client-install.ps1`` embeds the
pinned artifacts (bridge.py, health-check.ps1) and a pin table;
``stage_client_installer`` regenerates both from the repo files on every
deploy so a re-pin (or bridge change) never ships a stale installer.
"""

from __future__ import annotations

import base64
import hashlib
import os
import re
from pathlib import Path

from ..mcp_action.health import HEALTH_SCRIPT_SHA256

REPO_ROOT = Path(__file__).resolve().parents[3]
SOURCE_SCRIPT = REPO_ROOT / "windows" / "health-check.ps1"
HOST_HEALTH_DIR = Path("/mnt/c/ProgramData/agentic-rag/health")
HOST_SCRIPT = HOST_HEALTH_DIR / "health-check.ps1"
HOST_REPORT_DIR = HOST_HEALTH_DIR / "reports"

BRIDGE_SOURCE = REPO_ROOT / "services" / "client-bridge" / "bridge.py"
CLIENT_INSTALLER = REPO_ROOT / "windows" / "client-install.ps1"
CLIENT_WINDOWS_MCP_VERSION = "0.8.8"
CLIENT_OFFICE_MCP_VERSION = "1.0.5"

_PIN_BRIDGE_RE = re.compile(r"(\$PIN_BRIDGE_PY_SHA256\s*=\s*')[0-9a-f]{64}(')")
_PIN_HEALTH_RE = re.compile(r"(\$PIN_HEALTH_SCRIPT_SHA256\s*=\s*')[0-9a-f]{64}(')")
_PIN_WINVER_RE = re.compile(r"(\$PIN_WINDOWS_MCP_VERSION\s*=\s*')[^']+(')")
_PIN_OFFVER_RE = re.compile(r"(\$PIN_OFFICE_MCP_VERSION\s*=\s*')[^']+(')")
_EMBED_HEALTH_RE = re.compile(r"(\$HEALTH_PS1_B64 = @'\n)(.*?)(\n'@)", re.DOTALL)
_EMBED_BRIDGE_RE = re.compile(r"(\$BRIDGE_PY_B64 = @'\n)(.*?)(\n'@)", re.DOTALL)


class HostAssetError(RuntimeError):
    """Host staging failed; deploy must stop without changing machine policy."""


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def stage_health_script(
    report,
    *,
    source: Path = SOURCE_SCRIPT,
    dest: Path = HOST_SCRIPT,
    report_dir: Path = HOST_REPORT_DIR,
    expected_sha256: str = HEALTH_SCRIPT_SHA256,
) -> str:
    """Copy the pinned script to the host path and verify both hashes."""
    try:
        source_hash = _sha256_file(source)
        if source_hash != expected_sha256:
            raise HostAssetError(
                f"source hash mismatch: {source_hash} != {expected_sha256}"
            )
        dest.parent.mkdir(parents=True, exist_ok=True)
        report_dir.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_name(dest.name + ".tmp")
        try:
            tmp.write_bytes(source.read_bytes())
            os.replace(tmp, dest)
        finally:
            tmp.unlink(missing_ok=True)
        dest_hash = _sha256_file(dest)
        if dest_hash != expected_sha256:
            raise HostAssetError(
                f"destination hash mismatch: {dest_hash} != {expected_sha256}"
            )
    except HostAssetError as exc:
        report.add("host-assets", "failed", evidence=str(exc))
        raise
    except OSError as exc:
        report.add("host-assets", "failed", evidence=f"staging error: {exc}")
        raise HostAssetError(f"staging error: {exc}") from exc
    report.add("host-assets", "ok", evidence=f"sha256={dest_hash} status=staged")
    report.add("host-report-dir", "ok", evidence=f"created {report_dir}")
    return dest_hash


def stage_client_installer(
    report,
    *,
    installer: Path = CLIENT_INSTALLER,
    bridge_source: Path = BRIDGE_SOURCE,
    health_source: Path = SOURCE_SCRIPT,
) -> str:
    """Regenerate the installer pin table + embedded blobs from the repo files.

    The installer is served verbatim by the Chat UI download route, so its
    pins must always match the repo constants (spec 054, contracts/installer-pins).
    Idempotent: a current installer is left byte-for-byte untouched; a stale
    one is regenerated in place and re-verified. Fail-closed: a health script
    that drifted from its own pin aborts the deploy (same guard as staging).
    """
    health_bytes = health_source.read_bytes()
    bridge_bytes = bridge_source.read_bytes()
    health_sha = hashlib.sha256(health_bytes).hexdigest()
    if health_sha != HEALTH_SCRIPT_SHA256:
        raise HostAssetError(
            f"health source hash {health_sha} != pinned HEALTH_SCRIPT_SHA256"
        )
    bridge_sha = hashlib.sha256(bridge_bytes).hexdigest()
    health_embed = base64.b64encode(health_bytes).decode(
        "ascii"
    )  # plain base64 — PS 5.1 stream handling removed (live bug, 2026-12-01)
    bridge_embed = base64.b64encode(bridge_bytes).decode("ascii")

    text = installer.read_text(encoding="utf-8")
    expected = _PIN_BRIDGE_RE.sub(
        rf"\g<1>{bridge_sha}\g<2>",
        _PIN_HEALTH_RE.sub(
            rf"\g<1>{health_sha}\g<2>",
            _PIN_WINVER_RE.sub(
                rf"\g<1>{CLIENT_WINDOWS_MCP_VERSION}\g<2>",
                _PIN_OFFVER_RE.sub(
                    rf"\g<1>{CLIENT_OFFICE_MCP_VERSION}\g<2>",
                    _EMBED_HEALTH_RE.sub(
                        rf"\g<1>{health_embed}\g<3>",
                        _EMBED_BRIDGE_RE.sub(rf"\g<1>{bridge_embed}\g<3>", text),
                    ),
                ),
            ),
        ),
    )
    if expected != text:
        tmp = installer.with_name(installer.name + ".tmp")
        tmp.write_text(expected, encoding="utf-8")
        os.replace(tmp, installer)
        status = "regenerated"
    else:
        status = "current"
    final = installer.read_text(encoding="utf-8")
    if _PIN_BRIDGE_RE.search(final).group(0).count(bridge_sha) != 1:
        raise HostAssetError(f"client installer bridge pin drift after {status}")
    if _PIN_HEALTH_RE.search(final).group(0).count(health_sha) != 1:
        raise HostAssetError(f"client installer health pin drift after {status}")
    bridge_blob = base64.b64decode(_EMBED_BRIDGE_RE.search(final).group(2))
    if hashlib.sha256(bridge_blob).hexdigest() != bridge_sha:
        raise HostAssetError(f"client installer bridge embed mismatch after {status}")
    health_blob = base64.b64decode(_EMBED_HEALTH_RE.search(final).group(2))
    if hashlib.sha256(health_blob).hexdigest() != health_sha:
        raise HostAssetError(f"client installer health embed mismatch after {status}")
    final_sha = hashlib.sha256(final.encode("utf-8")).hexdigest()
    report.add(
        "client-installer",
        "ok",
        evidence=f"sha256={final_sha} status={status} pins=bridge:{bridge_sha[:12]},health:{health_sha[:12]}",
    )
    return final_sha

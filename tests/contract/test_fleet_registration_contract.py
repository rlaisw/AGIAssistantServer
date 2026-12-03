"""Spec 057 T023/T014 — the cross-language registry contract.

The TS writer (ai-chat-landing/lib/fleet/writer.ts) writes the spec-053
routing registry; the sidecar's Python resolver (remote_clients.py) is the
canonical reader. These tests pin the writer's byte-shape fixtures
(tests/contract/fixtures/fleet/) to the reader's semantics: the IP-key fast
path, the hostname fallback for DHCP-moved IPs, extra-field refusal, and
the disabled-entry local fallback. If the writer ever changes shape in a way
the reader misreads, these fail first.
"""

from pathlib import Path
from socket import AF_INET, SOCK_STREAM

import pytest
import socket as socket_module

from agentic_rag_mcp.remote_clients import (
    RegistryError,
    load_registry,
    resolve_target,
)

FIXTURES = Path(__file__).parent / "fixtures" / "fleet"
HOSTNAME_REGISTRY = str(FIXTURES / "registry_hostname.toml")
EXTRA_FIELD_REGISTRY = str(FIXTURES / "registry_extra_field.toml")


def test_loads_the_ts_writer_byte_shape():
    registry = load_registry(HOSTNAME_REGISTRY)
    assert set(registry) == {"10.161.92.40", "10.161.92.41"}
    first = registry["10.161.92.40"]
    assert first.name == "test-1234"
    assert first.bridge_url == "http://test-1234.tvb-oa.tvb.org.hk:18800/sse"
    assert first.enabled is True
    assert registry["10.161.92.41"].enabled is False


def test_ip_key_fast_path_resolves_remote():
    resolution = resolve_target(HOSTNAME_REGISTRY, "10.161.92.40")
    assert resolution.status == "remote"
    assert resolution.client is not None
    assert resolution.client.name == "test-1234"


def test_disabled_entry_refuses_never_retargets():
    resolution = resolve_target(HOSTNAME_REGISTRY, "10.161.92.41")
    assert resolution.status == "refused"
    assert resolution.client is not None
    assert resolution.client.name == "second-pc"


def test_hostname_fallback_matches_a_dhcp_moved_ip(monkeypatch):
    """The 2026-12-02 amendment: on an IP-key miss, the enabled entry's DNS
    bridge hostname resolves to the moved origin — the machine follows its
    name, never a silent local fallback."""
    # remote_clients imports socket lazily inside the fallback — patch the
    # stdlib module attribute, which is what the function re-imports
    monkeypatch.setattr(
        socket_module,
        "getaddrinfo",
        lambda host, port: [(AF_INET, SOCK_STREAM, 6, "", ("10.161.92.99", 0))],
    )
    resolution = resolve_target(HOSTNAME_REGISTRY, "10.161.92.99")
    assert resolution.status == "remote"
    assert resolution.client is not None
    assert resolution.client.name == "test-1234"


def test_unregistered_origin_keeps_the_local_default():
    resolution = resolve_target(HOSTNAME_REGISTRY, "10.161.92.77")
    assert resolution.status == "local"
    assert resolution.client is None


def test_missing_registry_is_empty_and_local():
    missing = str(FIXTURES / "no-such-file.toml")
    assert load_registry(missing) == {}
    assert resolve_target(missing, "10.161.92.40").status == "local"


def test_extra_field_entry_is_refused_by_the_reader():
    with pytest.raises(RegistryError, match="unsupported fields"):
        load_registry(EXTRA_FIELD_REGISTRY)
    resolution = resolve_target(EXTRA_FIELD_REGISTRY, "10.161.92.42")
    assert resolution.status == "refused"
    assert resolution.reason is not None
    assert "super-secret" not in resolution.reason  # no credential echo
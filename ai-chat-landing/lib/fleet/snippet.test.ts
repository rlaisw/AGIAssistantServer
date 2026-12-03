import { describe, expect, it } from "vitest"
import { isSnippetError, parseSnippet, type SnippetError } from "./snippet"

const INSTALLER_OUTPUT = `

Registration snippet — send this to the AGI Assistant operator:
[clients."10.161.92.40"]
name = "test-1234"
bridge_url = "http://10.161.92.40:18800/sse"
enabled = true

IMPORTANT: this machine is installed but NOT fleet-registered yet.
Send the snippet above to the operator; after they add it, run a test
chat from THIS machine (e.g. open excel) and confirm the answer says the
window opened here — until then your desktop actions open on the host.
`

const MINIMAL = `[clients."10.161.92.40"]
name = "test-1234"
bridge_url = "http://10.161.92.40:18800/sse"
enabled = true`

const refused = (text: string): SnippetError => {
  const result = parseSnippet(text)
  expect(isSnippetError(result)).toBe(true)
  return result as SnippetError
}

describe("registration snippet parser (spec 057 FR-003/FR-010)", () => {
  it("parses the installer's verbatim output including warning prose", () => {
    const result = parseSnippet(INSTALLER_OUTPUT)
    expect(isSnippetError(result)).toBe(false)
    expect(result).toEqual({
      name: "test-1234",
      ip: "10.161.92.40",
      bridgeUrl: "http://10.161.92.40:18800/sse",
    })
  })

  it("parses the minimal block alone", () => {
    const result = parseSnippet(MINIMAL)
    expect(isSnippetError(result)).toBe(false)
    if (isSnippetError(result)) throw new Error("expected a parse")
    expect(result.name).toBe("test-1234")
  })

  it("refuses garbage and empty input as snippet_invalid", () => {
    expect(refused("")).toEqual(expect.objectContaining({ error: "snippet_invalid" }))
    expect(refused("   ")).toEqual(expect.objectContaining({ error: "snippet_invalid" }))
    expect(refused("hello world")).toEqual(
      expect.objectContaining({ error: "snippet_invalid" }),
    )
  })

  it("refuses a machine name violating the grammar, naming the name", () => {
    const bad = MINIMAL.replace("test-1234", "Test_1234")
    const result = refused(bad)
    expect(result.error).toBe("snippet_invalid")
    expect(result.reason).toContain("Test_1234")
  })

  it("refuses a name outside the registry reader's grammar (length/start)", () => {
    // remote_clients._NAME_RE is ^[a-z0-9][a-z0-9-]{1,40}$ — the writer must
    // never emit a registry entry the Python reader would refuse
    const tooLong = MINIMAL.replace("test-1234", `${"a".repeat(41)}-1`)
    expect(refused(tooLong).error).toBe("snippet_invalid")
    const leadingDash = MINIMAL.replace("test-1234", "-test")
    expect(refused(leadingDash).error).toBe("snippet_invalid")
  })

  it("refuses a non-IPv4 registry key as snippet_invalid", () => {
    const bad = MINIMAL.replace("10.161.92.40", "not-an-ip")
    expect(refused(bad).error).toBe("snippet_invalid")
  })

  it("refuses a bad bridge URL shape as snippet_invalid", () => {
    for (const url of [
      "http://10.161.92.40:18801/sse",
      "http://10.161.92.40:18800/other",
      "https://10.161.92.40:18800/sse",
    ]) {
      const bad = MINIMAL.replace("http://10.161.92.40:18800/sse", url)
      expect(refused(bad).error).toBe("snippet_invalid")
    }
  })

  it("refuses a bridge URL whose host is not the origin IP as snippet_mismatch", () => {
    const bad = MINIMAL.replace("http://10.161.92.40:18800/sse", "http://10.99.99.99:18800/sse")
    const result = refused(bad)
    expect(result.error).toBe("snippet_mismatch")
    expect(result.reason).toContain("10.99.99.99")
  })

  it("refuses an extra field naming the key — never its value (SC-004)", () => {
    const bad = MINIMAL.replace(
      'bridge_url = "http://10.161.92.40:18800/sse"',
      'bridge_url = "http://10.161.92.40:18800/sse"\napi_key = "super-secret"',
    )
    const result = refused(bad)
    expect(result.error).toBe("extra_fields_refused")
    expect(result.reason).toContain("api_key")
    expect(result.reason).not.toContain("super-secret")
  })

  it("refuses a block missing a required key as snippet_invalid", () => {
    const partial = `[clients."10.161.92.40"]
name = "test-1234"`
    expect(refused(partial).error).toBe("snippet_invalid")
  })

  it("refuses enabled = false as snippet_invalid (the installer prints true)", () => {
    const bad = MINIMAL.replace("enabled = true", "enabled = false")
    expect(refused(bad).error).toBe("snippet_invalid")
  })

  it("tolerates case differences in keys and values", () => {
    const loose = `[CLIENTS."10.161.92.40"]
NAME = "test-1234"
BRIDGE_URL = "http://10.161.92.40:18800/sse"
ENABLED = true`
    const result = parseSnippet(loose)
    expect(isSnippetError(result)).toBe(false)
    if (isSnippetError(result)) throw new Error("expected a parse")
    expect(result.name).toBe("test-1234")
  })

  it("refuses prose that interrupts the block (missing keys after the prose)", () => {
    const interrupted = `[clients."10.161.92.40"]
name = "test-1234"
NOTE: send this to the operator
bridge_url = "http://10.161.92.40:18800/sse"
enabled = true`
    expect(refused(interrupted).error).toBe("snippet_invalid")
  })
})
// Bug verification-screenshot-does-not-display: the answer's loopback
// screenshot/report URLs must become same-origin /mcp-action/ paths.
import { describe, expect, it } from "vitest"
import { isMcpActionUrl, mcpActionHref } from "./mcp-action-url"

const TOKEN = "abcdefghijabcdefghijabcdefghijabcdefghijabc" // 43 chars

describe("mcp-action URL helpers (bug verification-screenshot-does-not-display)", () => {
  it("rewrites the loopback screenshot URL to same-origin", () => {
    expect(mcpActionHref(`http://localhost:28080/mcp-action/screenshots/${TOKEN}`))
      .toBe(`/mcp-action/screenshots/${TOKEN}`)
  })
  it("rewrites the loopback report URL to same-origin", () => {
    expect(mcpActionHref(`http://localhost:28080/mcp-action/reports/${TOKEN}`))
      .toBe(`/mcp-action/reports/${TOKEN}`)
  })
  it("strips a fabricated host wrapping the /mcp-action/ path", () => {
    expect(mcpActionHref(`https://mcpaction.local/mcp-action/screenshots/${TOKEN}`))
      .toBe(`/mcp-action/screenshots/${TOKEN}`)
  })
  it("keeps already-same-origin URLs and undefined untouched", () => {
    expect(mcpActionHref(`/mcp-action/screenshots/${TOKEN}`)).toBe(`/mcp-action/screenshots/${TOKEN}`)
    expect(mcpActionHref(undefined)).toBeUndefined()
  })
  it("leaves non-mcp-action URLs alone", () => {
    const remote = "https://learn.microsoft.com/img/printer.png"
    expect(mcpActionHref(remote)).toBe(remote)
    expect(mcpActionHref("http://localhost:28080/infographics/4cafe75efa03/"))
      .toBe("http://localhost:28080/infographics/4cafe75efa03/")
    expect(isMcpActionUrl(remote)).toBe(false)
  })
  it("detects the family and rejects malformed token paths from rewriting", () => {
    expect(isMcpActionUrl(`http://localhost:28080/mcp-action/screenshots/${TOKEN}`)).toBe(true)
    expect(mcpActionHref(`http://localhost:28080/mcp-action/screenshots/short`))
      .toBe(`http://localhost:28080/mcp-action/screenshots/short`)
  })
})
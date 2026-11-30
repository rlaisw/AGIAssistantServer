// Bug verification-screenshot-does-not-display: the sidecar bakes
// http://localhost:28080/mcp-action/... into answers (spec 047 screenshots,
// spec 048 reports), but 28080 is published on the WSL host only — any other
// browser resolves localhost to itself and the evidence breaks. Rebuild
// /mcp-action/ URLs same-origin (the proxy route serves them), no matter
// what host the text carried (spec 052 pattern).
const MCP_ACTION_PATH = /\/mcp-action\/(screenshots|reports)\/([A-Za-z0-9_-]{43})([?#][^\s)]*)?/

export function isMcpActionUrl(href: string | undefined): boolean {
  return typeof href === "string" && href.includes("/mcp-action/")
}

// react-markdown types img src as string | Blob | undefined — callers narrow
export function mcpActionHref(href?: string): string | undefined {
  if (typeof href !== "string") return href
  const m = href.match(MCP_ACTION_PATH)
  if (!m) return href
  return `/mcp-action/${m[1]}/${m[2]}${m[3] ?? ""}`
}
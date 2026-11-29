/** Text for a workout card's main action and its "next" tag. */
export function startLabel(hasOpenSession: boolean) {
  return hasOpenSession ? "◀ המשך אימון" : "◀ התחל אימון";
}

export function nextTag(hasOpenSession: boolean) {
  return hasOpenSession ? "אימון בעיצומו" : "האימון הבא";
}

/** Full MCP connector URL for a key (no trailing slash on the origin). */
export function mcpUrl(origin: string, key: string) {
  return `${origin.replace(/\/+$/, "")}/api/mcp/${encodeURIComponent(key)}`;
}

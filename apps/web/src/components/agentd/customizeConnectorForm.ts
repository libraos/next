/** `NAME=value` (or `Name: value`) per line into a record; null when a line has no name or separator. */
export function parseConnectorPairs(
  text: string,
  separator: "=" | ":",
): Record<string, string> | null {
  const pairs: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "") continue;
    const at = line.indexOf(separator);
    const name = at < 0 ? "" : line.slice(0, at).trim();
    if (name === "") return null;
    pairs[name] = line.slice(at + 1).trim();
  }
  return pairs;
}

const GENERIC_HOST_LABELS = new Set(["mcp", "www", "api", "app"]);

/** A connector name from a server's address, such as `casebook` for `https://mcp.casebook.ai/mcp`. */
export function connectorNameFromUrl(url: string): string {
  if (!URL.canParse(url.trim())) return "";
  const hostname = new URL(url.trim()).hostname;
  // An IP address has no name in it; the person types one.
  if (/^[\d.]+$/.test(hostname) || hostname.includes(":")) return "";
  const labels = hostname.split(".").filter((label) => label !== "");
  const meaningful = labels.slice(0, -1).find((label) => !GENERIC_HOST_LABELS.has(label));
  return (meaningful ?? labels[0] ?? "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

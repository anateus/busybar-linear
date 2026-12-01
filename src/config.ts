/**
 * App configuration derived from BUSY Bar settings.json values.
 * Kept free of device imports so it runs directly in unit tests.
 */

export type SettingsValues = Record<string, unknown>;

export interface Config {
  /** Linear Personal API key, or "demo" for built-in sample issues. */
  apiKey: string;
  demo: boolean;
  includeBacklog: boolean;
  refreshMinutes: number;
  sound: boolean;
  /** HTTP endpoint on the linked computer that opens linear:// URLs (empty if disabled). */
  openerUrl: string;
  /** Optional shared secret sent in the X-Opener-Token header. */
  openerToken: string;
}

/**
 * Normalizes a user-entered opener URL without relying on the WHATWG URL class
 * (which may be absent in JerryScript). Adds `http://` if no scheme is present
 * and appends `/open` when only a bare host[:port] is supplied.
 */
export function normalizeOpenerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `http://${trimmed}`;
  const schemeEnd = withScheme.indexOf("://");
  const scheme = withScheme.slice(0, schemeEnd).toLowerCase();
  if (scheme !== "http" && scheme !== "https") return "";
  const rest = withScheme.slice(schemeEnd + 3);
  if (rest === "" || rest.charAt(0) === "/") return "";
  const slash = rest.indexOf("/");
  if (slash < 0) return `${withScheme}/open`;
  if (slash === rest.length - 1) return `${withScheme}open`;
  return withScheme;
}

function group(values: SettingsValues | null, key: string): SettingsValues {
  const g = values !== null ? values[key] : null;
  return g !== null && typeof g === "object" ? (g as SettingsValues) : {};
}

function str(v: unknown, fallback: string): string {
  return typeof v === "string" ? v : fallback;
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

export function configFrom(values: SettingsValues | null): Config {
  const linear = group(values, "linear");
  const general = group(values, "general");
  const computer = group(values, "computer");
  const rawKey = str(linear.api_key, "").trim();
  const demo = rawKey.toLowerCase() === "demo";
  const refresh = +str(general.refresh_minutes, "5");
  return {
    apiKey: rawKey,
    demo,
    includeBacklog: bool(linear.include_backlog, true),
    refreshMinutes: Number.isFinite(refresh) && refresh >= 1 ? refresh : 5,
    sound: bool(general.sound, true),
    openerUrl: normalizeOpenerUrl(str(computer.opener_url, "")),
    openerToken: str(computer.opener_token, "").trim(),
  };
}

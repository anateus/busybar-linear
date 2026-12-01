/**
 * App configuration derived from BUSY Bar settings.json values.
 * Kept free of device imports so it runs directly in unit tests.
 */

export type SettingsValues = Record<string, unknown>;

export type StartAction =
  | "in_progress"
  | "in_progress_cycle"
  | "cycle_only"
  | "on_it_only";

export type PauseAction =
  | "to_todo"
  | "to_todo_leave_cycle"
  | "leave_cycle_only"
  | "clear_on_it";

export interface Config {
  /** Linear Personal API key, or "demo" for built-in sample issues. */
  apiKey: string;
  demo: boolean;
  includeBacklog: boolean;
  startAction: StartAction;
  pauseAction: PauseAction;
  /** Optional Linear label name synced with the bar's ON IT state (empty = local only). */
  onItLabel: string;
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

function parseStartAction(raw: string): StartAction {
  switch (raw) {
    case "in_progress":
    case "in_progress_cycle":
    case "cycle_only":
    case "on_it_only":
      return raw;
    default:
      return "in_progress";
  }
}

function parsePauseAction(raw: string): PauseAction {
  switch (raw) {
    case "to_todo":
    case "to_todo_leave_cycle":
    case "leave_cycle_only":
    case "clear_on_it":
      return raw;
    default:
      return "to_todo";
  }
}

/** Short back-OLED detail label for the START menu option. */
export function startActionDetail(action: StartAction): string {
  switch (action) {
    case "in_progress":
      return "In Progress";
    case "in_progress_cycle":
      return "Prog + Cycle";
    case "cycle_only":
      return "Add to Cycle";
    case "on_it_only":
      return "ON IT only";
  }
}

/** Short back-OLED detail label for the PAUSE menu option. */
export function pauseActionDetail(action: PauseAction): string {
  switch (action) {
    case "to_todo":
      return "Back to Todo";
    case "to_todo_leave_cycle":
      return "Todo - Cycle";
    case "leave_cycle_only":
      return "Leave Cycle";
    case "clear_on_it":
      return "Clear ON IT";
  }
}

export function configFrom(values: SettingsValues | null): Config {
  const linear = group(values, "linear");
  const actions = group(values, "actions");
  const general = group(values, "general");
  const computer = group(values, "computer");
  const rawKey = str(linear.api_key, "").trim();
  const demo = rawKey.toLowerCase() === "demo";
  const refresh = +str(general.refresh_minutes, "1");
  return {
    apiKey: rawKey,
    demo,
    includeBacklog: bool(linear.include_backlog, true),
    startAction: parseStartAction(str(actions.start_action, "in_progress")),
    pauseAction: parsePauseAction(str(actions.pause_action, "to_todo")),
    onItLabel: str(actions.on_it_label, "").trim(),
    refreshMinutes: Number.isFinite(refresh) && refresh >= 0.5 ? refresh : 1,
    sound: bool(general.sound, true),
    openerUrl: normalizeOpenerUrl(str(computer.opener_url, "")),
    openerToken: str(computer.opener_token, "").trim(),
  };
}

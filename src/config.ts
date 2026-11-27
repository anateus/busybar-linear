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
  const rawKey = str(linear.api_key, "").trim();
  const demo = rawKey.toLowerCase() === "demo";
  const refresh = +str(general.refresh_minutes, "5");
  return {
    apiKey: rawKey,
    demo,
    includeBacklog: bool(linear.include_backlog, true),
    refreshMinutes: Number.isFinite(refresh) && refresh >= 1 ? refresh : 5,
    sound: bool(general.sound, true),
  };
}

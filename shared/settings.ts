// Reads app settings from the BUSY Bar's HTTP API: GET /api/apps/settings?app_id=<this app>.
// Apps can read settings at startup (and re-read while unconfigured), never write them.

import manifest from "../src/appmeta/manifest.json";
import { device } from "./device";

export type SettingsValues = Record<string, unknown>;

export async function loadValues(): Promise<SettingsValues | null> {
  try {
    const answer: unknown = await device.AppsSettingsGet({ app_id: manifest.id });
    const values = (answer as { values?: unknown } | null)?.values;
    return values !== null && typeof values === "object" ? (values as SettingsValues) : null;
  } catch {
    return null;
  }
}

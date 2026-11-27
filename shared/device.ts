/**
 * Thin HTTP client for the BUSY Bar's local API over plain `fetch`.
 *
 * Avoids `BusyBar` from `@busy-app/busy-lib` at runtime: that client attaches a
 * 3 s AbortController timeout which can throw on firmware builds where
 * AbortController is stubbed, and adds ~28 KB of script to the app's heap.
 */

import type { DisplayDrawParams } from "@busy-app/busy-lib";

export type DisplayElement = DisplayDrawParams["elements"][number];

const BASE = `${__BUSY_ADDR__.indexOf("://") >= 0 ? __BUSY_ADDR__ : `http://${__BUSY_ADDR__}`}/api/`;

export class DeviceHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call(method: string, path: string, body?: unknown): Promise<Response> {
  // The firmware's fetch rejects `headers: undefined`, so only set headers/body when present.
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const response = await fetch(BASE + path, init);
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new DeviceHttpError(
      response.status,
      `${method} ${path}: HTTP ${response.status} ${text.slice(0, 80)}`,
    );
  }
  return response;
}

export const device = {
  async DisplayDraw(params: {
    application_name: string;
    priority?: number;
    led_notification_color?: string;
    elements: DisplayElement[];
  }): Promise<void> {
    await (await call("POST", "display/draw", params)).text();
  },

  async DisplayClear(params: { application_name: string; element_ids?: string[] }): Promise<void> {
    await (await call("DELETE", "display/draw", params)).text();
  },

  async GetJson<T>(path: string): Promise<T | null> {
    try {
      return (await (await call("GET", path)).json()) as T;
    } catch {
      return null;
    }
  },

  async PlayAudio(params: { application_name: string; stock_path: string }): Promise<void> {
    await (await call("POST", "audio/play", params)).text();
  },

  async AppsSettingsGet(params: { app_id: string }): Promise<{ values: Record<string, unknown> }> {
    const response = await call("GET", `apps/settings?app_id=${params.app_id}`);
    return (await response.json()) as { values: Record<string, unknown> };
  },
};

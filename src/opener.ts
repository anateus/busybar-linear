/**
 * Sends a `linear://<workspace>/issue/<identifier>` deep link to a linked
 * computer's HTTP opener endpoint (e.g. the macOS launchd socket-activated
 * one-shot handler in `tools/linear-opener.pl`).
 */

export interface OpenResult {
  readonly ok: boolean;
  readonly error: string;
}

export async function sendOpenUrl(
  openerUrl: string,
  openerToken: string,
  deepLink: string,
  fetchImpl: typeof fetch = fetch,
): Promise<OpenResult> {
  if (openerUrl === "") return { ok: false, error: "Set Opener URL" };
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (openerToken !== "") headers["X-Opener-Token"] = openerToken;

  let response: Response;
  try {
    response = await fetchImpl(openerUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ url: deepLink }),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg.slice(0, 32) || "Unreachable" };
  }

  // Drain response body so the firmware's HTTP client releases the socket cleanly.
  let text = "";
  try {
    text = await response.text();
  } catch {
    // Ignore body read error after status is already known.
  }

  if (response.ok) return { ok: true, error: "" };
  if (response.status === 401 || response.status === 403) {
    return { ok: false, error: "Check opener token" };
  }
  try {
    const parsed = JSON.parse(text) as { error?: unknown };
    if (typeof parsed.error === "string" && parsed.error.trim() !== "") {
      return { ok: false, error: parsed.error.trim().slice(0, 32) };
    }
  } catch {
    // Non-JSON error body; fall back to status code.
  }
  return { ok: false, error: `HTTP ${response.status}` };
}

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { sendOpenUrl } from "../src/opener.ts";

const HANDLER_PATH = resolve("tools/linear-opener.pl");
const INSTALLER_PATH = resolve("tools/install-opener.sh");

interface HttpResult {
  status: number;
  headers: Record<string, string>;
  body: string;
  json: Record<string, unknown> | null;
}

function invokeHandler(rawHttp: string, env: Record<string, string>): HttpResult {
  const proc = spawnSync("/usr/bin/perl", [HANDLER_PATH], {
    input: rawHttp,
    encoding: "utf8",
    env: { PATH: "/usr/bin:/bin", ...env },
    timeout: 5000,
  });
  assert.equal(proc.error, undefined, `handler spawn failed: ${String(proc.error)}`);
  assert.equal(proc.status, 0, `handler exited ${proc.status}: ${proc.stderr}`);

  const sep = proc.stdout.indexOf("\r\n\r\n");
  assert.ok(sep > 0, `expected HTTP response headers, got: ${JSON.stringify(proc.stdout)}`);
  const head = proc.stdout.slice(0, sep).split("\r\n");
  const body = proc.stdout.slice(sep + 4);
  const statusMatch = /^HTTP\/1\.1 (\d{3}) /.exec(head[0] ?? "");
  assert.ok(statusMatch, `bad status line: ${head[0]}`);
  const headers: Record<string, string> = {};
  for (let i = 1; i < head.length; i += 1) {
    const idx = head[i].indexOf(":");
    if (idx > 0) headers[head[i].slice(0, idx).toLowerCase()] = head[i].slice(idx + 1).trim();
  }
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(body) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: Number(statusMatch[1]), headers, body, json };
}

function httpPost(path: string, body: string, extraHeaders: Record<string, string> = {}): string {
  const headers: Record<string, string> = {
    Host: "10.0.4.19:47821",
    "Content-Type": "application/json",
    "Content-Length": String(Buffer.byteLength(body, "utf8")),
    ...extraHeaders,
  };
  const headerLines = Object.entries(headers).map(([k, v]) => `${k}: ${v}`);
  return `POST ${path} HTTP/1.1\r\n${headerLines.join("\r\n")}\r\n\r\n${body}`;
}

test("sendOpenUrl posts JSON deep link with X-Opener-Token and reports errors cleanly", async () => {
  let seenUrl = "";
  let seenMethod = "";
  let seenHeaders: Record<string, string> = {};
  let seenBody = "";

  const okFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    seenUrl = String(url);
    seenMethod = init?.method ?? "";
    seenHeaders = (init?.headers ?? {}) as Record<string, string>;
    seenBody = String(init?.body ?? "");
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  const ok = await sendOpenUrl(
    "http://10.0.4.19:47821/open",
    "tok-abc",
    "linear://acme/issue/ENG-412",
    okFetch,
  );
  assert.deepEqual(ok, { ok: true, error: "" });
  assert.equal(seenUrl, "http://10.0.4.19:47821/open");
  assert.equal(seenMethod, "POST");
  assert.equal(seenHeaders["Content-Type"], "application/json");
  assert.equal(seenHeaders["X-Opener-Token"], "tok-abc");
  assert.deepEqual(JSON.parse(seenBody), { url: "linear://acme/issue/ENG-412" });

  const unauth = await sendOpenUrl(
    "http://10.0.4.19:47821/open",
    "wrong",
    "linear://acme/issue/ENG-412",
    (async () => new Response(JSON.stringify({ ok: false, error: "Invalid token" }), { status: 401 })) as typeof fetch,
  );
  assert.deepEqual(unauth, { ok: false, error: "Check opener token" });

  const badReq = await sendOpenUrl(
    "http://10.0.4.19:47821/open",
    "tok",
    "linear://acme/issue/ENG-412",
    (async () => new Response(JSON.stringify({ ok: false, error: "Invalid Linear URL" }), { status: 400 })) as typeof fetch,
  );
  assert.deepEqual(badReq, { ok: false, error: "Invalid Linear URL" });

  const netErr = await sendOpenUrl(
    "http://10.0.4.19:47821/open",
    "tok",
    "linear://acme/issue/ENG-412",
    (async () => {
      throw new Error("connect ECONNREFUSED");
    }) as typeof fetch,
  );
  assert.equal(netErr.ok, false);
  assert.ok(netErr.error.includes("ECONNREFUSED"));

  const unconfigured = await sendOpenUrl("", "", "linear://acme/issue/ENG-412", okFetch);
  assert.deepEqual(unconfigured, { ok: false, error: "Set Opener URL" });
});

test("linear-opener.pl handles /health, authenticated /open, and rejects invalid tokens and URLs", () => {
  const dir = mkdtempSync(join(tmpdir(), "busybar-linear-opener-"));
  try {
    const logFile = join(dir, "opened.log");
    const tokenFile = join(dir, "opener.token");
    const stubCmd = join(dir, "fake-open.sh");

    writeFileSync(tokenFile, "super-secret-token-42\n", { mode: 0o600 });
    writeFileSync(
      stubCmd,
      `#!/bin/sh\nprintf '%s\\n' "$1" >> "${logFile}"\n`,
      { mode: 0o700 },
    );
    chmodSync(stubCmd, 0o700);

    const baseEnv = {
      LINEAR_OPENER_TOKEN_FILE: tokenFile,
      LINEAR_OPENER_CMD: stubCmd,
    };

    // 1. Health check
    const health = invokeHandler("GET /health HTTP/1.1\r\nHost: localhost\r\n\r\n", baseEnv);
    assert.equal(health.status, 200);
    assert.equal(health.headers.connection, "close");
    assert.deepEqual(health.json, { ok: true });

    // 2. Valid JSON POST /open
    const opened = invokeHandler(
      httpPost("/open", JSON.stringify({ url: "linear://acme-co/issue/ENG-412" }), {
        "X-Opener-Token": "super-secret-token-42",
      }),
      baseEnv,
    );
    assert.equal(opened.status, 200);
    assert.deepEqual(opened.json, { ok: true, url: "linear://acme-co/issue/ENG-412" });

    // 3. Valid text/plain POST /open
    const openedPlain = invokeHandler(
      httpPost("/open", "linear://my.org/issue/OPS-7\n", {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Opener-Token": "super-secret-token-42",
      }),
      baseEnv,
    );
    assert.equal(openedPlain.status, 200);
    assert.deepEqual(openedPlain.json, { ok: true, url: "linear://my.org/issue/OPS-7" });

    // Verify stub received ONLY the two valid URLs
    assert.deepEqual(readFileSync(logFile, "utf8").trim().split("\n"), [
      "linear://acme-co/issue/ENG-412",
      "linear://my.org/issue/OPS-7",
    ]);

    // 4. Missing or wrong token -> 401
    const noTok = invokeHandler(
      httpPost("/open", JSON.stringify({ url: "linear://acme-co/issue/ENG-999" })),
      baseEnv,
    );
    assert.equal(noTok.status, 401);

    const badTok = invokeHandler(
      httpPost("/open", JSON.stringify({ url: "linear://acme-co/issue/ENG-999" }), {
        "X-Opener-Token": "wrong-token",
      }),
      baseEnv,
    );
    assert.equal(badTok.status, 401);

    // 5. Fail closed when no token is configured
    const unconfigured = invokeHandler(
      httpPost("/open", JSON.stringify({ url: "linear://acme-co/issue/ENG-999" }), {
        "X-Opener-Token": "anything",
      }),
      { LINEAR_OPENER_CMD: stubCmd },
    );
    assert.equal(unconfigured.status, 500);

    // 6. Strict linear:// allowlist rejects other schemes, traversal, and metacharacters
    const disallowed = [
      "https://linear.app/acme/issue/ENG-1",
      "file:///etc/passwd",
      "linear://../issue/ENG-1",
      "linear://acme/issue/ENG-1;id",
      "linear://acme/issue/ENG-1$(id)",
      "linear://acme/projects/123",
      "linear://acme/issue/ENG-1?foo=bar",
      "",
    ];
    for (const badUrl of disallowed) {
      const res = invokeHandler(
        httpPost("/open", JSON.stringify({ url: badUrl }), {
          "X-Opener-Token": "super-secret-token-42",
        }),
        baseEnv,
      );
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(badUrl)}, got ${res.status}`);
    }

    // 7. Method / path / framing guards
    assert.equal(
      invokeHandler("GET /open HTTP/1.1\r\nHost: localhost\r\n\r\n", baseEnv).status,
      405,
    );
    assert.equal(
      invokeHandler("GET /nope HTTP/1.1\r\nHost: localhost\r\n\r\n", baseEnv).status,
      404,
    );
    assert.equal(
      invokeHandler(
        "POST /open HTTP/1.1\r\nHost: localhost\r\nX-Opener-Token: super-secret-token-42\r\n\r\n",
        baseEnv,
      ).status,
      411,
    );
    assert.equal(
      invokeHandler(
        "POST /open HTTP/1.1\r\nHost: localhost\r\nX-Opener-Token: super-secret-token-42\r\nContent-Length: 9999\r\n\r\n",
        baseEnv,
      ).status,
      413,
    );

    // Confirm none of the rejected requests ever invoked the opener command
    assert.deepEqual(readFileSync(logFile, "utf8").trim().split("\n"), [
      "linear://acme-co/issue/ENG-412",
      "linear://my.org/issue/OPS-7",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("install-opener.sh CLI validates flags and prints help", () => {
  const help = spawnSync("/bin/bash", [INSTALLER_PATH, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0, `help failed: ${String(help.error)} ${help.stderr}`);
  assert.ok(help.stdout.includes("launchd socket activation"));
  assert.ok(help.stdout.includes("--configure-bar"));

  const badPort = spawnSync("/bin/bash", [INSTALLER_PATH, "install", "--port", "80"], {
    encoding: "utf8",
  });
  assert.equal(badPort.status, 2);
  assert.ok(badPort.stderr.includes("Invalid --port"));

  const badBind = spawnSync("/bin/bash", [INSTALLER_PATH, "install", "--bind", "not-an-ip"], {
    encoding: "utf8",
  });
  assert.equal(badBind.status, 2);
  assert.ok(badBind.stderr.includes("Invalid --bind"));

  // Validate generated LaunchAgent plist XML against Apple's plutil (both default and --bind)
  for (const args of [
    ["print-plist", "--port", "47821"],
    ["print-plist", "--port", "47822", "--bind", "10.0.4.19"],
  ]) {
    const rendered = spawnSync("/bin/bash", [INSTALLER_PATH, ...args], { encoding: "utf8" });
    assert.equal(rendered.status, 0, rendered.stderr);
    const lint = spawnSync("/usr/bin/plutil", ["-lint", "-"], {
      input: rendered.stdout,
      encoding: "utf8",
    });
    assert.equal(lint.status, 0, `plutil rejected plist: ${lint.stdout} ${lint.stderr}`);
    assert.ok(rendered.stdout.includes("<key>inetdCompatibility</key>"));
    assert.ok(!rendered.stdout.includes("<key>KeepAlive</key>"));
  }
});

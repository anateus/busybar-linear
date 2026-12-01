import assert from "node:assert/strict";
import { test } from "node:test";

import { demoIssues } from "../src/demo.ts";
import { asciiText } from "../src/glyphs.ts";
import {
  backFrame,
  bevelPanelXpm,
  CELEBRATION_FRAMES,
  celebrationXpm,
  frontFrame,
  wrapLines,
  type AppScreenState,
} from "../src/screens.ts";

const NOW = Date.UTC(2026, 10, 27, 19, 0);

function baseState(overrides: Partial<AppScreenState> = {}): AppScreenState {
  const issues = demoIssues();
  return {
    now: NOW,
    configured: true,
    authError: false,
    loaded: true,
    loadingMore: false,
    busyAction: "",
    error: "",
    updated: NOW - 60000,
    issues,
    active: issues[0],
    browsing: false,
    selectedIndex: 0,
    hasMore: false,
    confirm: null,
    toast: null,
    addresses: [{ how: "USB", address: "10.0.4.20" }],
    ...overrides,
  };
}

const texts = (elements: readonly { type: string }[]) =>
  elements
    .filter((e) => e.type === "text")
    .map((e) => (e as unknown as { text: string }).text);

test("asciiText strips emoji and folds diacritics for BUSY Bar bitmap fonts", () => {
  assert.equal(asciiText("🔥 Fix Zürich — café"), "Fix Zurich - cafe");
  assert.equal(asciiText("ENG-142: Deploy"), "ENG-142: Deploy");
});

test("wrapLines wraps titles cleanly within maxLines", () => {
  const lines = wrapLines("Fix webhook retry storm on payment timeouts in EU", 20, 2);
  assert.equal(lines.length, 2);
  assert.ok(lines[0].length <= 20);
  assert.ok(lines[1].endsWith("..."));
});

test("frontFrame and backFrame render Active ON IT view with pill and acquired issue code", () => {
  const state = baseState();
  const front = frontFrame(state);
  assert.ok(front.elements.some((e) => e.id === "f_bg" && e.type === "xpmbitmap"));
  assert.ok(front.elements.some((e) => e.id === "f_pill" && e.type === "xpmbitmap"));
  assert.deepEqual(texts(front.elements), [
    "ENG-412",
    "Fix webhook retry storm on payment timeouts",
  ]);

  const panel = bevelPanelXpm({
    spec: "#FFFFFF",
    top: "#CCCCCC",
    sideHi: "#999999",
    sideLo: "#666666",
    corner: "#444444",
    bot: "#333333",
    g0: "#222222",
    g1: "#1A1A1A",
    g2: "#111111",
    g3: "#0A0A0A",
  });
  const panelLines = panel.split("\n");
  assert.equal(panelLines[0], "! XPM2");
  assert.ok(panelLines[1].startsWith("72 16 "));
  const pixelRows = panelLines.slice(panelLines.length - 16);
  assert.equal(pixelRows.length, 16);
  assert.equal(pixelRows[0].charAt(0), "k");
  assert.equal(pixelRows[0].charAt(71), "k");
  assert.equal(pixelRows[15].charAt(0), "k");
  assert.equal(pixelRows[15].charAt(71), "k");

  const back = backFrame(state);
  const bTexts = texts(back);
  assert.ok(bTexts.includes("ON IT"));
  assert.ok(bTexts.includes("ENG-412"));
  assert.ok(bTexts.includes("Urgent"));
  assert.ok(bTexts.includes("OK Open | START Menu"));
});

test("frontFrame and backFrame render Browsing view with priority badge, position, and controls", () => {
  const state = baseState({ browsing: true, selectedIndex: 1, hasMore: true });
  const front = frontFrame(state);
  assert.ok(front.elements.some((e) => e.id === "f_pri" && e.type === "xpmbitmap"));
  assert.ok(front.elements.some((e) => e.id === "f_thumb"));
  assert.deepEqual(texts(front.elements), [
    "ENG-418",
    "2/6+",
    "Rate limit GraphQL batch queries",
  ]);

  const back = backFrame(state);
  const bTexts = texts(back);
  assert.ok(bTexts.includes("ISSUES 2/6+"));
  assert.ok(bTexts.includes("ON IT ENG-412"));
  assert.ok(bTexts.includes("OK Open | START Start"));

  // Browse frames across active/inactive and 1-line/2-line issues keep identical element IDs (zero DELETE calls while scrolling).
  const idsOf = (s: AppScreenState) =>
    [...frontFrame(s).elements, ...backFrame(s)].map((e) => e.id).sort();
  assert.deepEqual(
    idsOf(baseState({ browsing: true, selectedIndex: 0 })),
    idsOf(baseState({ browsing: true, selectedIndex: 5 })),
  );
});

test("frontFrame and backFrame handle unconfigured, auth error, done toast, confirm menu, and empty states", () => {
  const unconf = baseState({ configured: false, issues: [], active: null });
  assert.deepEqual(texts(frontFrame(unconf).elements), ["ADD LINEAR KEY", "SEE BACK SCREEN"]);
  assert.ok(texts(backFrame(unconf)).includes("Connect Linear"));

  const auth = baseState({ authError: true, issues: [], active: null });
  assert.deepEqual(texts(frontFrame(auth).elements), ["CHECK API KEY", "SEE BACK SCREEN"]);
  assert.ok(texts(backFrame(auth)).includes("Linear key rejected"));

  const done = baseState({
    toast: { kind: "done", title: "Done ENG-412", subtitle: "Fix webhook retry storm" },
  });
  const doneFront = frontFrame(done);
  assert.equal(doneFront.led, "#3FC069FF");
  assert.ok(texts(doneFront.elements).includes("Done ENG-412"));

  const empty = baseState({ issues: [], active: null });
  assert.deepEqual(texts(frontFrame(empty).elements), ["All clear", "No open issues"]);

  const activeOpts = [
    { action: "done" as const, label: "DONE", detail: "Mark Done" },
    { action: "pause" as const, label: "PAUSE", detail: "Back to Todo" },
    { action: "cancel" as const, label: "BACK", detail: "Cancel" },
  ];
  const confirmPause = baseState({
    confirm: { issue: baseState().issues[0], options: activeOpts, selectedIndex: 1 },
  });
  assert.deepEqual(texts(frontFrame(confirmPause).elements), ["ENG-412", "2/3", "< PAUSE >"]);
  const backConfirm = texts(backFrame(confirmPause));
  assert.ok(backConfirm.includes("DONE"));
  assert.ok(backConfirm.includes("PAUSE"));
  assert.ok(backConfirm.includes("BACK"));
  assert.ok(backConfirm.includes("OK Confirm | WHEEL Pick"));

  const startOpts = [
    { action: "start" as const, label: "START", detail: "In Progress" },
    { action: "cancel" as const, label: "BACK", detail: "Cancel" },
  ];
  const confirmStart = baseState({
    browsing: true,
    selectedIndex: 1,
    confirm: { issue: baseState().issues[1], options: startOpts, selectedIndex: 0 },
  });
  assert.deepEqual(texts(frontFrame(confirmStart).elements), ["ENG-418", "1/2", "< START >"]);
});

test("Task Done celebration renders valid 72x16 XPM frames with stable element IDs and green LED on frame 0", () => {
  const frameIds: string[][] = [];
  let backSnapshot = "";
  for (let f = 0; f < CELEBRATION_FRAMES; f += 1) {
    const xpm = celebrationXpm(f);
    const lines = xpm.split("\n");
    assert.equal(lines[0], "! XPM2");
    assert.ok(lines[1].startsWith("72 16 "));
    const pixelRows = lines.slice(lines.length - 16);
    assert.equal(pixelRows.length, 16);
    for (const row of pixelRows) assert.equal(row.length, 72);

    const state = baseState({
      celebration: {
        identifier: "ENG-412",
        title: "Fix webhook retry storm",
        extraCount: 0,
        frame: f,
      },
    });
    const front = frontFrame(state);
    assert.equal(front.led, f === 0 ? "#3FC069FF" : null);
    frameIds.push(front.elements.map((e) => e.id).sort());

    const back = backFrame(state);
    const backJson = JSON.stringify(back);
    if (f === 0) {
      backSnapshot = backJson;
      assert.ok(texts(back).includes("TASK DONE"));
      assert.ok(texts(back).includes("ENG-412"));
    } else {
      // Back OLED stays identical across all celebration frames so diff drawing skips redundant updates.
      assert.equal(backJson, backSnapshot);
    }
  }

  for (let f = 1; f < CELEBRATION_FRAMES; f += 1) {
    assert.deepEqual(frameIds[f], frameIds[0]);
  }
  // Frame 0 pops with "DONE!", later frames display "Done ENG-412".
  assert.ok(
    texts(
      frontFrame(
        baseState({
          celebration: { identifier: "ENG-412", title: "Fix storm", extraCount: 0, frame: 0 },
        }),
      ).elements,
    ).includes("DONE!"),
  );
  assert.ok(
    texts(
      frontFrame(
        baseState({
          celebration: { identifier: "ENG-412", title: "Fix storm", extraCount: 2, frame: 3 },
        }),
      ).elements,
    ).includes("3 Done!"),
  );
});

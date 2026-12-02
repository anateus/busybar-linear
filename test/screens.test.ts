import assert from "node:assert/strict";
import { test } from "node:test";

import { demoIssues } from "../src/demo.ts";
import { asciiText } from "../src/glyphs.ts";
import {
  backFrame,
  bevelPanelXpm,
  browseMetaBadge,
  CELEBRATION_FRAMES,
  celebrationXpm,
  frontFrame,
  frontScrubElements,
  scrollbarXpm,
  splitTitleChunks,
  splitTitlePages,
  TITLE_PREARM_DELAY_MS,
  TITLE_SLIDE_RATE,
  titleSlideDurationMs,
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
  assert.deepEqual(texts(front.elements), ["ENG-412", "Fix webhook retry storm on payment timeouts"]);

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

test("frontFrame and backFrame render Browsing view with priority badge, metadata badge, segmented scrollbar, and controls", () => {
  const state = baseState({ browsing: true, selectedIndex: 1, hasMore: true });
  const front = frontFrame(state);
  assert.ok(front.elements.some((e) => e.id === "f_pri" && e.type === "xpmbitmap"));
  assert.ok(front.elements.some((e) => e.id === "f_bar" && e.type === "xpmbitmap"));
  assert.ok(front.elements.some((e) => e.id === "f_arr_l" && e.type === "xpmbitmap"));
  assert.ok(front.elements.some((e) => e.id === "f_arr_r" && e.type === "xpmbitmap"));
  assert.deepEqual(texts(front.elements), ["ENG-418", "TODO", "Rate limit GraphQL batch queries"]);

  // Issue in Cycle 12 shows C12 metadata badge instead of page count.
  const cycFront = frontFrame(baseState({ browsing: true, selectedIndex: 2 }));
  assert.equal(texts(cycFront.elements)[1], "C12");

  // Backlog issue shows BKLG metadata badge.
  const bklgFront = frontFrame(baseState({ browsing: true, selectedIndex: 4 }));
  assert.equal(texts(bklgFront.elements)[1], "BKLG");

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

test("scrollbarXpm renders alternating neutral subdivisions with glowing active segment, and browseMetaBadge maps states", () => {
  const bar = scrollbarXpm(1, 6, true, false);
  const lines = bar.split("\n");
  assert.equal(lines[0], "! XPM2");
  assert.ok(lines[1].startsWith("68 1 "));
  const row = lines[lines.length - 1];
  assert.equal(row.length, 68);
  assert.ok(row.includes("a") && row.includes("b"), "expected alternating neutral subdivisions");
  assert.ok(row.includes("H") && row.includes("A"), "expected highlighted active segment");
  assert.equal(row.charAt(67), "m", "expected continuation marker when hasMore is true");

  // Always visible even for a single issue.
  const single = scrollbarXpm(0, 1, false, true).split("\n").pop()!;
  assert.equal(single.length, 68);
  assert.ok(single.includes("H"));

  const issues = demoIssues();
  assert.equal(browseMetaBadge(issues[0], true).text, "ON IT");
  assert.equal(browseMetaBadge(issues[0], false).text, "PROG");
  assert.equal(
    browseMetaBadge({ ...issues[0], stateName: "In Review" }, false).text,
    "REVW",
  );
  assert.equal(browseMetaBadge(issues[2], false).text, "C12");
  assert.equal(browseMetaBadge(issues[1], false).text, "TODO");
  assert.equal(browseMetaBadge(issues[4], false).text, "BKLG");

  // Wheel-scrub elements dim y=0..14 (z=4) while keeping the static track (z=5) and fast rectangle thumb (z=6) bright.
  const scrub = frontScrubElements(2, 6, false, false, true) as unknown as Array<{
    id: string;
    type: string;
    z_index: number;
    fill_colors?: string[];
  }>;
  assert.deepEqual(
    scrub.map((e) => e.id),
    ["f_dim", "f_bar", "f_thumb"],
  );
  assert.equal(scrub[0].z_index, 4);
  assert.equal(scrub[1].z_index, 5);
  assert.equal(scrub[2].z_index, 6);
  assert.equal(scrub[2].type, "rectangle");
  assert.equal(scrub[0].fill_colors?.[0], "#00000070");
  const settled = frontScrubElements(2, 6, false, false, false) as unknown as Array<{
    fill_colors?: string[];
  }>;
  assert.equal(settled[0].fill_colors?.[0], "#00000000");
});

test("splitTitlePages and titleTicker render 2x4 subpixel triangles and fast fixed-width native LVGL slides", () => {
  assert.deepEqual(splitTitlePages("Short title"), ["Short title"]);

  const title = "Fix webhook retry storm on payment timeouts";
  const chunks = splitTitleChunks(title);
  const pages = splitTitlePages(title);
  assert.ok(pages.length >= 2, `expected >= 2 pages, got ${pages.length}: ${JSON.stringify(pages)}`);
  assert.equal(chunks.map((c) => `${c.text}${c.joinAfter}`).join(""), title);

  const getEl = (s: AppScreenState, id: string) =>
    frontFrame(s).elements.find((e) => e.id === id) as unknown as {
      x: number;
      width?: number;
      text?: string;
      data?: string;
      scroll_rate?: number;
      scroll_start_delay?: number;
    };

  // Page 0 holding: no left triangle, 2x4 subpixel right triangle, static continuous title
  // clipped 1px before the right triangle (x=67 -> width=65) so there is no trailing gap.
  const p0State = baseState({ titleTicker: { page: 0, sliding: false } });
  const arrR = getEl(p0State, "f_arr_r").data!;
  assert.ok(arrR.includes("2 4 "), "expected 2x4 triangle XPM");
  assert.ok(!getEl(p0State, "f_arr_l").data!.includes("H"));
  assert.ok(arrR.includes("H") && arrR.includes("a") && arrR.includes("m") && arrR.includes("s") && arrR.includes("b"));
  const p0Title = getEl(p0State, "f_title");
  assert.equal(p0Title.scroll_rate, undefined);
  assert.equal(p0Title.width, 65);
  assert.equal(p0Title.text, title);

  // Middle page holding (use a 3+ page title): both triangles visible, renders remaining continuous title.
  const longTitle = "Rotate 22 credentials exposed in plaintext in Domu-ai/windmill and stop git-sync from exporting";
  const longChunks = splitTitleChunks(longTitle);
  assert.ok(longChunks.length >= 4, `expected >= 4 fixed-width stops, got ${JSON.stringify(longChunks)}`);
  assert.equal(longChunks.map((c) => `${c.text}${c.joinAfter}`).join(""), longTitle);
  const longBase = {
    issues: [{ ...baseState().issues[0], title: longTitle }],
    active: { ...baseState().issues[0], title: longTitle },
  };
  const p1State = baseState({ ...longBase, titleTicker: { page: 1, sliding: false } });
  assert.ok(getEl(p1State, "f_arr_l").data!.includes("H"));
  assert.ok(getEl(p1State, "f_arr_r").data!.includes("H"));
  assert.equal(getEl(p1State, "f_title").width, 61);
  assert.equal(
    getEl(p1State, "f_title").text,
    longChunks
      .slice(1)
      .map((c, idx, arr) => `${c.text}${idx < arr.length - 1 ? c.joinAfter : ""}`)
      .join(""),
  );

  // Last page holding: left triangle visible, no right triangle.
  const pLast = baseState({ titleTicker: { page: pages.length - 1, sliding: false } });
  assert.ok(getEl(pLast, "f_arr_l").data!.includes("H"));
  assert.ok(!getEl(pLast, "f_arr_r").data!.includes("H"));
  assert.equal(getEl(pLast, "f_title").text, pages[pages.length - 1]);

  // Sliding into page 1 starts from the exact same continuous title as page 0 hold (zero pop-in)
  // with trailing spaces wide enough to prevent premature circular wraparound.
  const slideState = baseState({ titleTicker: { page: 1, sliding: true } });
  const slideTitle = getEl(slideState, "f_title");
  assert.equal(slideTitle.scroll_rate, TITLE_SLIDE_RATE);
  assert.equal(slideTitle.scroll_start_delay, TITLE_PREARM_DELAY_MS);
  assert.ok(slideTitle.text!.startsWith(`${title}   `), `got ${JSON.stringify(slideTitle.text)}`);

  // Wrapping from last page back to page 0 starts at x=2 with 2 leading spaces (x=6 visual start)
  // and pads past the right edge so the restarted title glides in cleanly from off-screen.
  const wrapState = baseState({ titleTicker: { page: 0, sliding: true } });
  const wrapTitle = getEl(wrapState, "f_title");
  assert.equal(wrapTitle.x, 2);
  assert.ok(wrapTitle.text!.startsWith(`  ${pages[pages.length - 1]}    `));
  assert.ok(wrapTitle.text!.includes(`${title}   `));

  const ms = titleSlideDurationMs(longTitle, 0, 1, 2);
  assert.ok(ms >= 180 && ms <= 1400, `expected fast fixed-width slide duration, got ${ms}ms`);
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

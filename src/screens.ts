/**
 * Front (72x16 RGB) and Back (160x80 greyscale OLED, 148 px usable width)
 * screen builders for Linear on BUSY Bar.
 */

import type { DisplayElement } from "@shared/device";
import { asciiText } from "./glyphs.ts";
import { helpElements, type WebAddress } from "./help.ts";
import { priorityLabel, type Issue, type Priority } from "./linear.ts";

export type Element = DisplayElement;

const FRONT_W = 72;
const BACK_W = 148;
const MIN = 60000;

export const BUSY_RED = "#F2453DFF";
const BUSY_BG = "#2E0908FF";
const BUSY_SUB = "#FFD8D4FF";
export const DONE_GREEN = "#3FC069FF";
const DONE_BG = "#0B2E19FF";
const PAUSE_AMBER = "#F5A623FF";
const PAUSE_BG = "#332106FF";
const START_INDIGO = "#A5B4FCFF";
const START_BG = "#1B1E3BFF";
const CANCEL_BG = "#1C1F26FF";
const LINEAR_INDIGO = "#6366F1FF";
const WHITE = "#FFFFFFFF";
const LIGHT = "#D5DAE2FF";
const GREY = "#8E95A5FF";
const TRACK_BG = "#282C36FF";

const BACK_WHITE = "#FFFFFFFF";
const BACK_LIGHT = "#D0D0D0FF";
const BACK_GREY = "#888888FF";
const BACK_DIM = "#484848FF";

const SCROLL = { scroll_rate: 1200, scroll_start_delay: 1200, scroll_repeat_delay: 2000 };

function xpm(rows: readonly string[], colors: Record<string, string>): string {
  const keys = Object.keys(colors);
  const header = ["! XPM2", `${rows[0].length} ${rows.length} ${keys.length + 1} 1`, ". c none"];
  for (let i = 0; i < keys.length; i += 1) {
    header.push(`${keys[i]} c ${colors[keys[i]].slice(0, 7)}`);
  }
  return header.concat(rows).join("\n");
}

/** 21x7 red "ON IT" pill with crisp 5 px tall white pixel letters. */
function makeOnItPillXpm(): string {
  const glyphs: Record<string, string[]> = {
    O: ["www", "w.w", "w.w", "w.w", "www"],
    N: ["w..w", "ww.w", "w.ww", "w..w", "w..w"],
    " ": ["..", "..", "..", "..", ".."],
    I: ["www", ".w.", ".w.", ".w.", "www"],
    T: ["www", ".w.", ".w.", ".w.", ".w."],
  };
  const chars = ["O", "N", " ", "I", "T"];
  const bodyRows: string[] = [];
  for (let r = 0; r < 5; r += 1) {
    let line = "rr";
    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i];
      if (i > 0 && ch !== " " && chars[i - 1] !== " ") line += "r";
      const g = glyphs[ch][r];
      for (let c = 0; c < g.length; c += 1) line += g.charAt(c) === "w" ? "w" : "r";
    }
    line += "rr";
    bodyRows.push(line);
  }
  const w = bodyRows[0].length;
  const cap = `.${"r".repeat(w - 2)}.`;
  return xpm([cap, ...bodyRows, cap], { r: BUSY_RED, w: WHITE });
}

const ON_IT_PILL_XPM = makeOnItPillXpm();

/** 6x6 Linear emblem for loading/empty states. */
const LINEAR_MARK_XPM = xpm(
  [
    "..hh..",
    ".bbhh.",
    "s.bbhh",
    ".s.bbb",
    "s.s.b.",
    "..s...",
  ],
  { h: "#A5B4FC", b: "#6366F1", s: "#4338CA" },
);

/** 6x5 green checkmark for All Clear / Done states. */
const CHECK_MARK_XPM = xpm(
  [
    ".....g",
    "....gg",
    "g..gg.",
    "gggg..",
    ".gg...",
  ],
  { g: DONE_GREEN },
);

/** 5x5 priority icon with distinct shape and color so priority never relies on color alone. */
export function priorityXpm(priority: Priority): string {
  switch (priority) {
    case 1:
      return xpm(
        [
          ".rrr.",
          "rrwrr",
          "rrwrr",
          "rrrrr",
          ".rwr.",
        ],
        { r: "#F2453D", w: "#FFFFFF" },
      );
    case 2:
      return xpm(
        [
          "....o",
          "....o",
          "..o.o",
          "..o.o",
          "o.o.o",
        ],
        { o: "#F5A623" },
      );
    case 3:
      return xpm(
        [
          "....d",
          "....d",
          "..y.d",
          "..y.d",
          "y.y.d",
        ],
        { y: "#EAB308", d: "#3C4048" },
      );
    case 4:
      return xpm(
        [
          "....d",
          "....d",
          "..d.d",
          "..d.d",
          "b.d.d",
        ],
        { b: "#7C93B0", d: "#3C4048" },
      );
    default:
      return xpm(
        [
          ".....",
          ".....",
          ".ggg.",
          ".....",
          ".....",
        ],
        { g: "#6B7280" },
      );
  }
}

function fText(
  id: string,
  value: string,
  x: number,
  y: number,
  color: string,
  options: Record<string, unknown> = {},
): Element {
  const safe = asciiText(value);
  return {
    id,
    type: "text",
    display: "front",
    align: "top_left",
    x,
    y,
    text: safe === "" ? " " : safe,
    font: "small",
    color,
    z_index: 2,
    ...options,
  } as Element;
}

function fRect(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  color: string,
  z = 0,
): Element {
  return {
    id,
    type: "rectangle",
    display: "front",
    align: "top_left",
    x,
    y,
    width,
    height,
    fill: "solid",
    fill_colors: [color],
    border_width: 0,
    z_index: z,
  } as Element;
}

function fXpm(id: string, data: string, x: number, y: number, z = 2): Element {
  return {
    id,
    type: "xpmbitmap",
    display: "front",
    align: "top_left",
    x,
    y,
    data,
    z_index: z,
  } as Element;
}

function bText(
  id: string,
  value: string,
  x: number,
  y: number,
  font: "small" | "normal" | "bold",
  color: string,
  options: Record<string, unknown> = {},
): Element {
  const safe = asciiText(value);
  return {
    id,
    type: "text",
    display: "back",
    align: "top_left",
    x,
    y,
    text: safe === "" ? " " : safe,
    font,
    color,
    z_index: 2,
    ...options,
  } as Element;
}

function bRect(id: string, x: number, y: number, width: number, height: number, color: string): Element {
  return {
    id,
    type: "rectangle",
    display: "back",
    align: "top_left",
    x,
    y,
    width,
    height,
    fill: "solid",
    fill_colors: [color],
    border_width: 0,
    z_index: 1,
  } as Element;
}

/** Splits an issue title across at most `maxLines` lines of roughly `maxChars` characters for the back OLED. */
export function wrapLines(raw: string, maxChars: number, maxLines: number): string[] {
  const text = asciiText(raw);
  if (text === "") return ["(no title)"];
  const words = text.split(" ");
  const lines: string[] = [];
  let current = "";
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (current === "") {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      if (lines.length === maxLines) {
        const last = lines[maxLines - 1];
        lines[maxLines - 1] =
          last.length > maxChars - 3 ? `${last.slice(0, maxChars - 3)}...` : `${last}...`;
        return lines;
      }
      current = word;
    }
  }
  if (current !== "") {
    if (current.length > maxChars) current = `${current.slice(0, maxChars - 3)}...`;
    lines.push(current);
  }
  return lines.slice(0, maxLines);
}

export function syncAgo(updated: number, now: number): string {
  if (updated <= 0) return "";
  const mins = Math.max(0, Math.round((now - updated) / MIN));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  return `${Math.round(mins / 60)}h ago`;
}

export interface ToastBanner {
  readonly kind: "info" | "done" | "error";
  readonly title: string;
  readonly subtitle: string;
}

export type ConfirmAction = "start" | "done" | "pause" | "cancel";

export interface ConfirmOption {
  readonly action: ConfirmAction;
  readonly label: string;
  readonly detail: string;
}

export interface PendingConfirm {
  readonly issue: Issue;
  readonly options: readonly ConfirmOption[];
  readonly selectedIndex: number;
}

export interface AppScreenState {
  readonly now: number;
  readonly configured: boolean;
  readonly authError: boolean;
  readonly loaded: boolean;
  readonly loadingMore: boolean;
  readonly busyAction: string;
  readonly error: string;
  readonly updated: number;
  readonly issues: readonly Issue[];
  readonly active: Issue | null;
  readonly browsing: boolean;
  readonly selectedIndex: number;
  readonly hasMore: boolean;
  readonly confirm: PendingConfirm | null;
  readonly toast: ToastBanner | null;
  readonly addresses: readonly WebAddress[];
}

function progressBar(index: number, total: number, color: string): Element[] {
  if (total <= 1) return [];
  const segW = Math.max(6, Math.round(FRONT_W / total));
  const maxX = FRONT_W - segW;
  const x = Math.round((index / (total - 1)) * maxX);
  return [
    fRect("f_track", 0, 15, FRONT_W, 1, TRACK_BG, 1),
    fRect("f_thumb", x, 15, segW, 1, color, 2),
  ];
}

export function frontFrame(s: AppScreenState): { elements: Element[]; led: string | null } {
  if (s.toast !== null) {
    const bg = s.toast.kind === "done" ? DONE_BG : s.toast.kind === "error" ? BUSY_BG : "#161B2EFF";
    const accent =
      s.toast.kind === "done" ? DONE_GREEN : s.toast.kind === "error" ? BUSY_RED : LINEAR_INDIGO;
    const elements: Element[] = [fRect("f_bg", 0, 0, FRONT_W, 16, bg, 0)];
    if (s.toast.kind === "done") {
      elements.push(fXpm("f_ico", CHECK_MARK_XPM, 2, 2, 2));
      elements.push(fText("f_l1", s.toast.title, 10, 0, accent, { width: 61, ...SCROLL }));
    } else {
      elements.push(fText("f_l1", s.toast.title, 2, 0, accent, { width: 68, ...SCROLL }));
    }
    if (s.toast.subtitle !== "") {
      elements.push(fText("f_l2", s.toast.subtitle, 2, 7, WHITE, { width: 68, ...SCROLL }));
    }
    return { elements, led: s.toast.kind === "done" ? DONE_GREEN : null };
  }

  if (!s.configured) {
    return {
      elements: [
        fText("f_l1", "ADD LINEAR KEY", FRONT_W / 2, 0, WHITE, { align: "top_mid" }),
        fText("f_l2", "SEE BACK SCREEN", FRONT_W / 2, 7, GREY, { align: "top_mid" }),
      ],
      led: null,
    };
  }

  if (s.authError) {
    return {
      elements: [
        fText("f_l1", "CHECK API KEY", FRONT_W / 2, 0, BUSY_RED, { align: "top_mid" }),
        fText("f_l2", "SEE BACK SCREEN", FRONT_W / 2, 7, GREY, { align: "top_mid" }),
      ],
      led: null,
    };
  }

  if (s.busyAction !== "") {
    return {
      elements: [
        fXpm("f_ico", LINEAR_MARK_XPM, 2, 2, 2),
        fText("f_l1", s.busyAction, 10, 0, WHITE, { width: 60 }),
        fText("f_l2", "Syncing Linear...", 2, 7, GREY, { width: 68 }),
      ],
      led: null,
    };
  }

  if (s.confirm !== null) {
    const idx = Math.min(Math.max(s.confirm.selectedIndex, 0), s.confirm.options.length - 1);
    const opt = s.confirm.options[idx];
    const bg =
      opt.action === "done"
        ? DONE_BG
        : opt.action === "pause"
          ? PAUSE_BG
          : opt.action === "start"
            ? START_BG
            : CANCEL_BG;
    const accent =
      opt.action === "done"
        ? DONE_GREEN
        : opt.action === "pause"
          ? PAUSE_AMBER
          : opt.action === "start"
            ? START_INDIGO
            : LIGHT;
    const step = `${idx + 1}/${s.confirm.options.length}`;
    return {
      elements: [
        fRect("f_bg", 0, 0, FRONT_W, 16, bg, 0),
        fText("f_l1", s.confirm.issue.identifier, 2, 0, WHITE, { width: 50 }),
        fText("f_step", step, FRONT_W - 2, 0, GREY, { align: "top_right" }),
        fText("f_opt", `< ${opt.label} >`, FRONT_W / 2, 7, accent, { align: "top_mid" }),
      ],
      led: null,
    };
  }

  if (!s.loaded && s.issues.length === 0) {
    return {
      elements: [
        fXpm("f_ico", LINEAR_MARK_XPM, 2, 2, 2),
        fText("f_l1", "Linear", 10, 0, WHITE),
        fText("f_l2", "Loading...", 2, 7, GREY),
      ],
      led: null,
    };
  }

  if (s.issues.length === 0) {
    if (s.error !== "") {
      return {
        elements: [
          fText("f_l1", "Offline", 2, 0, BUSY_RED),
          fText("f_l2", s.error, 2, 7, GREY, { width: 68, ...SCROLL }),
        ],
        led: null,
      };
    }
    return {
      elements: [
        fXpm("f_ico", CHECK_MARK_XPM, 2, 2, 2),
        fText("f_l1", "All clear", 10, 0, DONE_GREEN),
        fText("f_l2", "No open issues", 2, 7, GREY),
      ],
      led: null,
    };
  }

  // Active "ON IT" view: prominent red ON IT pill + acquired Linear issue code + scrolling title.
  if (s.active !== null && !s.browsing) {
    const issue = s.active;
    return {
      elements: [
        fRect("f_bg", 0, 0, FRONT_W, 16, BUSY_BG, 0),
        fXpm("f_pill", ON_IT_PILL_XPM, 1, 1, 2),
        fText("f_code", issue.identifier, 24, 0, WHITE, { width: FRONT_W - 25, ...SCROLL }),
        fText("f_title", issue.title, 2, 8, BUSY_SUB, { width: FRONT_W - 4, ...SCROLL }),
      ],
      led: null,
    };
  }

  // Browsing My Issues one-by-one from most urgent to least urgent.
  const idx = Math.min(Math.max(s.selectedIndex, 0), s.issues.length - 1);
  const issue = s.issues[idx];
  const isCurrent = s.active !== null && s.active.id === issue.id;
  const isStarted = issue.stateType === "started";
  const countLabel = isCurrent
    ? "ON IT"
    : `${idx + 1}/${s.issues.length}${s.hasMore ? "+" : ""}`;
  const countColor = isCurrent ? BUSY_RED : GREY;

  const elements: Element[] = [
    // Always keep f_bg present (black when non-active) so scrolling between active/inactive issues needs no DELETE round-trip.
    fRect("f_bg", 0, 0, FRONT_W, 15, isCurrent ? BUSY_BG : "#000000FF", 0),
    fXpm("f_pri", priorityXpm(issue.priority), 1, 2, 2),
    fText("f_code", issue.identifier, 8, 0, WHITE, { width: 40 }),
    fText("f_pos", countLabel, FRONT_W - 1, 0, countColor, { align: "top_right" }),
    fText("f_title", issue.title, 1, 7, isStarted ? BUSY_SUB : LIGHT, {
      width: FRONT_W - 2,
      ...SCROLL,
    }),
    ...progressBar(idx, s.issues.length, isCurrent ? BUSY_RED : LINEAR_INDIGO),
  ];
  return { elements, led: null };
}

function issueMetaLine(issue: Issue): string {
  const parts: string[] = [];
  if (issue.stateName !== "") parts.push(issue.stateName);
  if (issue.projectName !== "") parts.push(issue.projectName);
  if (issue.labelName !== "") parts.push(issue.labelName);
  return parts.join(" | ");
}

export function backFrame(s: AppScreenState): Element[] {
  if (!s.configured || s.authError) {
    return helpElements(s.addresses, s.authError ? "auth" : "none") as unknown as Element[];
  }

  if (s.toast !== null) {
    return [
      bText("b_head", "LINEAR", 0, 0, "bold", BACK_WHITE),
      bRect("b_div", 0, 11, BACK_W, 1, BACK_DIM),
      bText("b_t1", s.toast.title, 0, 20, "bold", BACK_WHITE),
      ...(s.toast.subtitle !== ""
        ? [bText("b_t2", s.toast.subtitle, 0, 36, "normal", BACK_LIGHT, { width: BACK_W, ...SCROLL })]
        : []),
    ];
  }

  if (s.busyAction !== "") {
    return [
      bText("b_head", "LINEAR", 0, 0, "bold", BACK_WHITE),
      bRect("b_div", 0, 11, BACK_W, 1, BACK_DIM),
      bText("b_t1", s.busyAction, 0, 22, "bold", BACK_WHITE),
      bText("b_t2", "Updating issue in Linear...", 0, 38, "normal", BACK_GREY),
    ];
  }

  if (s.confirm !== null) {
    const issue = s.confirm.issue;
    const idx = Math.min(Math.max(s.confirm.selectedIndex, 0), s.confirm.options.length - 1);
    const elements: Element[] = [
      bText("b_head", issue.identifier, 0, 0, "bold", BACK_WHITE),
      bText("b_right", priorityLabel(issue.priority), BACK_W - 2, 1, "small", BACK_GREY, {
        align: "top_right",
      }),
      bRect("b_div", 0, 11, BACK_W, 1, BACK_DIM),
      bText("b_l1", issue.title === "" ? "(no title)" : issue.title, 0, 14, "normal", BACK_LIGHT, {
        width: BACK_W,
        ...SCROLL,
      }),
    ];
    for (let i = 0; i < s.confirm.options.length; i += 1) {
      const opt = s.confirm.options[i];
      const y = 28 + i * 12;
      const selected = i === idx;
      if (selected) elements.push(bRect(`b_sel_${i}`, 0, y + 2, 2, 7, BACK_WHITE));
      elements.push(
        bText(`b_opt_${i}`, opt.label, 5, y, selected ? "bold" : "normal", selected ? BACK_WHITE : BACK_GREY),
      );
      if (opt.detail !== "") {
        elements.push(
          bText(
            `b_det_${i}`,
            opt.detail,
            BACK_W - 2,
            y + 1,
            "small",
            selected ? BACK_LIGHT : BACK_DIM,
            { align: "top_right" },
          ),
        );
      }
    }
    elements.push(bText("b_hint", "OK Confirm | WHEEL Pick", 0, 68, "small", BACK_LIGHT));
    return elements;
  }

  if (!s.loaded && s.issues.length === 0) {
    return [
      bText("b_head", "LINEAR", 0, 0, "bold", BACK_WHITE),
      bRect("b_div", 0, 11, BACK_W, 1, BACK_DIM),
      bText("b_t1", "Loading My Issues...", 0, 22, "normal", BACK_LIGHT),
      bText("b_t2", "Sorted Urgent to Low", 0, 38, "small", BACK_GREY),
    ];
  }

  if (s.issues.length === 0) {
    return [
      bText("b_head", "LINEAR", 0, 0, "bold", BACK_WHITE),
      bRect("b_div", 0, 11, BACK_W, 1, BACK_DIM),
      bText(
        "b_t1",
        s.error !== "" ? "Could not reach Linear" : "All caught up",
        0,
        20,
        "bold",
        BACK_WHITE,
      ),
      bText(
        "b_t2",
        s.error !== "" ? s.error : "No open assigned issues",
        0,
        36,
        "normal",
        BACK_GREY,
        { width: BACK_W, ...SCROLL },
      ),
      bText("b_hint", "HOLD OK Refresh", 0, 68, "small", BACK_LIGHT),
    ];
  }

  const activeView = s.active !== null && !s.browsing;
  const idx = Math.min(Math.max(s.selectedIndex, 0), s.issues.length - 1);
  const issue = activeView ? s.active! : s.issues[idx];
  const isCurrent = s.active !== null && s.active.id === issue.id;

  const elements: Element[] = [];

  if (activeView) {
    elements.push(bText("b_head", "ON IT", 0, 0, "bold", BACK_WHITE));
    const ago = syncAgo(s.updated, s.now);
    if (ago !== "") {
      elements.push(bText("b_right", ago, BACK_W - 2, 1, "small", BACK_GREY, { align: "top_right" }));
    }
  } else {
    const pos = `${idx + 1}/${s.issues.length}${s.hasMore ? "+" : ""}`;
    elements.push(bText("b_head", `ISSUES ${pos}`, 0, 0, "bold", BACK_WHITE));
    const rightText = s.active !== null ? `ON IT ${s.active.identifier}` : syncAgo(s.updated, s.now);
    if (rightText !== "") {
      elements.push(
        bText("b_right", rightText, BACK_W - 2, 1, "small", s.active !== null ? BACK_LIGHT : BACK_GREY, {
          align: "top_right",
        }),
      );
    }
  }

  elements.push(bRect("b_div", 0, 11, BACK_W, 1, BACK_DIM));

  // Issue identifier + priority tier
  elements.push(
    bText("b_code", issue.identifier, 0, 14, "bold", BACK_WHITE),
    bText("b_pri", priorityLabel(issue.priority), BACK_W - 2, 14, "normal", BACK_LIGHT, {
      align: "top_right",
    }),
  );

  // Two-line wrapped title (always emit b_l2 so scrolling between 1- and 2-line titles never triggers DELETE)
  const lines = wrapLines(issue.title, 24, 2);
  elements.push(
    bText("b_l1", lines[0], 0, 27, "normal", BACK_WHITE),
    bText("b_l2", lines.length > 1 ? lines[1] : " ", 0, 39, "normal", BACK_LIGHT),
  );

  // Minimal metadata / status line (always emit b_meta for stable element IDs)
  const meta =
    s.loadingMore
      ? "Loading more issues..."
      : s.error !== ""
        ? `Sync error: ${s.error}`
        : issueMetaLine(issue);
  elements.push(bText("b_meta", meta === "" ? " " : meta, 0, 53, "small", BACK_GREY, { width: BACK_W, ...SCROLL }));

  // Action hint so controls are always clear
  const hint =
    activeView || isCurrent || issue.stateType === "started"
      ? "OK Open | START Menu"
      : "OK Open | START Start";
  elements.push(bText("b_hint", hint, 0, 68, "small", BACK_LIGHT));

  return elements;
}

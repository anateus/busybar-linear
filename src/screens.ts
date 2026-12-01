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
const BUSY_SUB = "#FFE0DCFF";
export const DONE_GREEN = "#3FC069FF";
const DONE_TEXT = "#58EA8EFF";
const PAUSE_AMBER = "#F7B93EFF";
const START_INDIGO = "#A5B4FCFF";
const LINEAR_INDIGO = "#6366F1FF";
const WHITE = "#FFFFFFFF";
const LIGHT = "#DDE2ECFF";
const GREY = "#98A0B2FF";
const TRACK_BG = "#161A28FF";

const BACK_WHITE = "#FFFFFFFF";
const BACK_LIGHT = "#D0D0D0FF";
const BACK_GREY = "#888888FF";
const BACK_DIM = "#484848FF";
const BACK_ROW_HI = "#242424FF";

const SCROLL = { scroll_rate: 1200, scroll_start_delay: 1200, scroll_repeat_delay: 2000 };

function xpm(rows: readonly string[], colors: Record<string, string>): string {
  const keys = Object.keys(colors);
  const header = ["! XPM2", `${rows[0].length} ${rows.length} ${keys.length + 1} 1`, ". c none"];
  for (let i = 0; i < keys.length; i += 1) {
    header.push(`${keys[i]} c ${colors[keys[i]].slice(0, 7)}`);
  }
  return header.concat(rows).join("\n");
}

interface PanelPalette {
  /** Overhead center specular highlight on the top rim. */
  readonly spec: string;
  /** Lit top bevel rim. */
  readonly top: string;
  /** Upper side bevel rim. */
  readonly sideHi: string;
  /** Lower side bevel rim. */
  readonly sideLo: string;
  /** Anti-aliased rounded corner shoulder. */
  readonly corner: string;
  /** Shaded bottom bevel rim. */
  readonly bot: string;
  /** 4-band top-to-bottom interior lighting gradient. */
  readonly g0: string;
  readonly g1: string;
  readonly g2: string;
  readonly g3: string;
}

/**
 * Generates a 72x16 3D beveled hardware capsule XPM2 matching BUSY Bar's
 * built-in status graphics (rounded corners, overhead specular rim, tapered
 * side bevels, and a 4-band vertical lighting gradient).
 */
export function bevelPanelXpm(p: PanelPalette, w = FRONT_W, h = 16): string {
  const rows: string[] = [];
  const specStart = Math.max(6, Math.floor(w * 0.2));
  const specEnd = w - specStart;
  const shoulder = 4;
  for (let y = 0; y < h; y += 1) {
    let line = "";
    const fillKey = y <= 3 ? "0" : y <= 7 ? "1" : y <= 11 ? "2" : "3";
    for (let x = 0; x < w; x += 1) {
      const edgeL = x === 0;
      const edgeR = x === w - 1;
      const nearL = x === 1;
      const nearR = x === w - 2;
      const edgeT = y === 0;
      const edgeB = y === h - 1;
      const nearT = y === 1;
      const nearB = y === h - 2;

      if ((edgeL || edgeR) && (edgeT || edgeB)) {
        line += "k";
      } else if ((edgeT && (nearL || nearR)) || (edgeB && (nearL || nearR)) || ((edgeL || edgeR) && (nearT || nearB))) {
        line += "c";
      } else if (edgeT) {
        if (x >= specStart && x < specEnd) line += "S";
        else if (x >= specStart - shoulder && x < specEnd + shoulder) line += "T";
        else line += "H";
      } else if (edgeB) {
        line += "B";
      } else if (edgeL || edgeR) {
        line += y < Math.floor(h / 2) ? "H" : "L";
      } else if (nearT && (nearL || nearR)) {
        line += "H";
      } else if (nearB && (nearL || nearR)) {
        line += "L";
      } else {
        line += fillKey;
      }
    }
    rows.push(line);
  }
  return xpm(rows, {
    k: "#000000",
    c: p.corner,
    S: p.spec,
    T: p.top,
    H: p.sideHi,
    L: p.sideLo,
    B: p.bot,
    "0": p.g0,
    "1": p.g1,
    "2": p.g2,
    "3": p.g3,
  });
}

const BUSY_PANEL_XPM = bevelPanelXpm({
  spec: "#FF6B70",
  top: "#CC2B33",
  sideHi: "#8F1A20",
  sideLo: "#560D11",
  corner: "#3B080B",
  bot: "#470A0E",
  g0: "#3D0A0E",
  g1: "#2D070A",
  g2: "#200507",
  g3: "#160304",
});

const BROWSE_PANEL_XPM = bevelPanelXpm({
  spec: "#647AD1",
  top: "#3D4F91",
  sideHi: "#2A386B",
  sideLo: "#1C254A",
  corner: "#141B36",
  bot: "#161E3B",
  g0: "#141A30",
  g1: "#0E1222",
  g2: "#090C17",
  g3: "#060810",
});

const DONE_PANEL_XPM = bevelPanelXpm({
  spec: "#7CF2AA",
  top: "#34BD68",
  sideHi: "#1F7E44",
  sideLo: "#124E2A",
  corner: "#0C361C",
  bot: "#104223",
  g0: "#114023",
  g1: "#0B2E19",
  g2: "#082112",
  g3: "#05170C",
});

const DONE_FLASH_PANEL_XPM = bevelPanelXpm({
  spec: "#C4FAD8",
  top: "#5CE892",
  sideHi: "#34BA67",
  sideLo: "#1F7E44",
  corner: "#14522C",
  bot: "#196335",
  g0: "#1D6338",
  g1: "#154C2B",
  g2: "#0F3820",
  g3: "#0A2917",
});

const PAUSE_PANEL_XPM = bevelPanelXpm({
  spec: "#FDD972",
  top: "#DC9120",
  sideHi: "#965E10",
  sideLo: "#5E3908",
  corner: "#3E2505",
  bot: "#4D2F06",
  g0: "#422A08",
  g1: "#331F05",
  g2: "#241604",
  g3: "#1A1002",
});

const START_PANEL_XPM = bevelPanelXpm({
  spec: "#B4C2FF",
  top: "#686CF5",
  sideHi: "#463CD1",
  sideLo: "#2F288C",
  corner: "#211C63",
  bot: "#262075",
  g0: "#222552",
  g1: "#181B3E",
  g2: "#11132E",
  g3: "#0B0D20",
});

const CANCEL_PANEL_XPM = bevelPanelXpm({
  spec: "#A3AABF",
  top: "#5F677A",
  sideHi: "#404656",
  sideLo: "#2B303B",
  corner: "#1F232C",
  bot: "#242833",
  g0: "#242834",
  g1: "#1B1F29",
  g2: "#141720",
  g3: "#0E1017",
});

/** 21x8 glossy 3D beveled red "ON IT" pill with top specular rim, gradient face, and drop shadow. */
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
    const bgKey = r <= 1 ? "r" : r === 2 ? "m" : "d";
    const fgKey = r <= 2 ? "w" : "p";
    const edgeKey = r <= 1 ? "h" : r === 2 ? "r" : "s";
    let line = `${edgeKey}${bgKey}`;
    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i];
      if (i > 0 && ch !== " " && chars[i - 1] !== " ") line += bgKey;
      const g = glyphs[ch][r];
      for (let c = 0; c < g.length; c += 1) line += g.charAt(c) === "w" ? fgKey : bgKey;
    }
    line += `${bgKey}${r <= 2 ? "d" : "s"}`;
    bodyRows.push(line);
  }
  const w = bodyRows[0].length;
  const topCap = `.h${"H".repeat(w - 4)}h.`;
  const botCap = `.c${"s".repeat(w - 4)}c.`;
  const shadow = `..${"k".repeat(w - 4)}..`;
  return xpm([topCap, ...bodyRows, botCap, shadow], {
    H: "#FF948F",
    h: "#FF6863",
    r: "#F23832",
    m: "#D92226",
    d: "#B5141A",
    s: "#7D0B10",
    c: "#4F0609",
    k: "#140203",
    w: "#FFFFFF",
    p: "#FFE2E0",
  });
}

const ON_IT_PILL_XPM = makeOnItPillXpm();

/** 7x7 3D shaded Linear orb emblem (matching icon_front_8x8 lighting). */
const LINEAR_MARK_XPM = xpm(
  [
    "..hHH..",
    ".hbbHH.",
    "s.bbbHb",
    "b..bbbb",
    "sb..bbd",
    ".ds..d.",
    "..dsd..",
  ],
  {
    H: "#C7D2FE",
    h: "#9BA8FC",
    b: "#6366F1",
    d: "#4338CA",
    s: "#2E268A",
  },
);

/** 7x7 glossy 3D emerald checkmark badge for All Clear / Done states. */
const CHECK_MARK_XPM = xpm(
  [
    "..hHH..",
    ".hgggH.",
    "hggggwg",
    "ggwggwd",
    "ggwwgdd",
    ".dgwdd.",
    "..ddd..",
  ],
  {
    H: "#9BF7BE",
    h: "#60E692",
    g: "#34BD68",
    d: "#19753B",
    w: "#FFFFFF",
  },
);

/** 13x13 shaded 3D greyscale checkmark medallion for the back OLED celebration screen. */
const BACK_CHECK_XPM = xpm(
  [
    "....HHHHH....",
    "..HHhhhhhll..",
    ".Hhhllllllld.",
    ".hllllllllld.",
    "HlllllllWWldd",
    "hllllllWWWldd",
    "llWWllWWWlldd",
    "llWWWWWWllldd",
    ".llWWWWllldd.",
    ".dllWWlllddd.",
    "..ddllllddd..",
    "....ddddd....",
    ".............",
  ],
  {
    H: "#FFFFFF",
    h: "#E0E0E0",
    l: "#9A9A9A",
    d: "#484848",
    W: "#FFFFFF",
  },
);

/** Total frames in the Task Done front-screen celebration (0..5 animated, 6 settle/hold). */
export const CELEBRATION_FRAMES = 7;

const CONFETTI_COLORS: Record<string, string> = {
  H: "#A6F9C6",
  h: "#60E692",
  g: "#34BD68",
  d: "#1B7A3E",
  s: "#0D4220",
  w: "#FFFFFF",
  W: "#DCFCE7",
  y: "#FDE047",
  Y: "#A16207",
  i: "#A5B4FC",
  I: "#4338CA",
  r: "#FF7873",
  R: "#991B1B",
  c: "#7DD3FC",
  C: "#0369A1",
};

/** 12x12 glossy 3D emerald medallion background on the left of the Task Done celebration. */
const MEDALLION_ROWS: readonly string[] = [
  "....hHHH....",
  "..hHhhhhhH..",
  ".Hhhggggghg.",
  ".hggggggggd.",
  "hggggggggggd",
  "gggggggggggd",
  "ggggggggggdd",
  "gggggggggddd",
  ".gggggggddd.",
  ".dgggggdddd.",
  "..ddggdddd..",
  "....ssss....",
];

/** [x0, y0, vx, vy, coreColor, trailColor] 2-tone glowing confetti particles. */
const CONFETTI_PARTICLES: ReadonlyArray<readonly [number, number, number, number, string, string]> = [
  [12, 7, -1.4, -2.2, "y", "Y"],
  [14, 6, 1.5, -2.6, "c", "C"],
  [18, 8, 2.7, -1.8, "i", "I"],
  [24, 6, -1.2, -2.4, "r", "R"],
  [29, 7, 1.8, -2.5, "y", "Y"],
  [35, 8, -2.0, -2.0, "h", "d"],
  [37, 5, 0.5, -2.8, "w", "c"],
  [41, 7, 2.3, -2.2, "c", "C"],
  [46, 8, -1.5, -2.1, "i", "I"],
  [50, 6, 1.9, -2.5, "y", "Y"],
  [56, 7, 2.4, -1.9, "r", "R"],
  [60, 6, -1.8, -2.3, "h", "d"],
  [64, 8, 1.4, -2.0, "c", "C"],
  [19, 10, -2.2, -1.4, "w", "i"],
  [33, 10, 2.4, -1.5, "y", "Y"],
  [48, 10, -2.1, -1.6, "r", "R"],
  [58, 10, 2.0, -1.3, "i", "I"],
  [65, 5, -1.3, -2.1, "w", "y"],
];

/** Progressive white embossed checkmark pixels inside the 12x12 medallion (x=1..12, y=2..13). */
const CHECK_STAGE_PIXELS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  // Stage 0: left downward stroke
  [
    [3, 8],
    [4, 8],
    [4, 9],
    [5, 9],
    [5, 10],
  ],
  // Stage 1: vertex and lower upward stroke
  [
    [6, 10],
    [6, 9],
    [7, 9],
    [7, 8],
    [8, 8],
  ],
  // Stage 2: upper tip
  [
    [8, 7],
    [9, 7],
    [9, 6],
    [10, 6],
    [10, 5],
  ],
];

/**
 * Generates a 72x16 XPM2 overlay for the Task Done celebration:
 * 3D glossy emerald medallion with progressive embossed checkmark + 2-tone glowing pixel confetti.
 */
export function celebrationXpm(frame: number): string {
  const f = Math.max(0, Math.min(frame, CELEBRATION_FRAMES - 1));
  const grid: string[][] = [];
  for (let y = 0; y < 16; y += 1) {
    const row: string[] = [];
    for (let x = 0; x < FRONT_W; x += 1) row.push(".");
    grid.push(row);
  }

  const put = (x: number, y: number, ch: string) => {
    if (x >= 0 && x < FRONT_W && y >= 0 && y < 16) grid[y][x] = ch;
  };

  // 2-tone shaded confetti burst on animated frames 0..5 (clear on settle frame 6)
  if (f < CELEBRATION_FRAMES - 1) {
    for (let i = 0; i < CONFETTI_PARTICLES.length; i += 1) {
      const p = CONFETTI_PARTICLES[i];
      if (f === 5 && i % 2 === 0) continue;
      const t = f + 0.5;
      const px = Math.round(p[0] + p[2] * t);
      const py = Math.round(p[1] + p[3] * t + 0.48 * t * t);
      // Soft tinted trailing pixel behind the glowing core (like built-in finished_confetti).
      if (f <= 3) {
        const tx = Math.round(p[0] + p[2] * (t - 0.55));
        const ty = Math.round(p[1] + p[3] * (t - 0.55) + 0.48 * (t - 0.55) * (t - 0.55));
        put(tx, ty, p[5]);
      }
      put(px, py, p[4]);
    }
  }

  // Glossy 3D emerald medallion on the left (x=1..12, y=2..13)
  for (let my = 0; my < MEDALLION_ROWS.length; my += 1) {
    const row = MEDALLION_ROWS[my];
    for (let mx = 0; mx < row.length; mx += 1) {
      const ch = row.charAt(mx);
      if (ch !== ".") put(1 + mx, 2 + my, ch);
    }
  }

  // Embossed shadow + crisp white progressive checkmark inside medallion
  const maxStage = Math.min(f, CHECK_STAGE_PIXELS.length - 1);
  for (let s = 0; s <= maxStage; s += 1) {
    const pts = CHECK_STAGE_PIXELS[s];
    for (let i = 0; i < pts.length; i += 1) {
      put(pts[i][0], pts[i][1] + 1, "s");
    }
  }
  for (let s = 0; s <= maxStage; s += 1) {
    const pts = CHECK_STAGE_PIXELS[s];
    for (let i = 0; i < pts.length; i += 1) {
      put(pts[i][0], pts[i][1], "w");
    }
  }

  // Specular sparkle around medallion rim on frames 0 and 2
  if (f === 2) {
    put(11, 3, "w");
    put(12, 4, "W");
    put(2, 3, "w");
  } else if (f === 0) {
    put(1, 5, "w");
    put(6, 13, "W");
  }

  const rows: string[] = [];
  for (let y = 0; y < 16; y += 1) rows.push(grid[y].join(""));
  return xpm(rows, CONFETTI_COLORS);
}

/** 6x6 3D shaded priority sprite with distinct silhouette + top-lit bevel shading. */
export function priorityXpm(priority: Priority): string {
  switch (priority) {
    case 1:
      return xpm(
        [
          ".hHHh.",
          "hrrwrr",
          "rrrwrr",
          "ddrrdd",
          "dsdwds",
          ".ssss.",
        ],
        {
          H: "#FF9B96",
          h: "#FF6863",
          r: "#F23530",
          d: "#B8141A",
          s: "#73090D",
          w: "#FFFFFF",
        },
      );
    case 2:
      return xpm(
        [
          "....HH",
          "....oo",
          "..H.oo",
          "..o.dd",
          "H.o.dd",
          "d.d.ss",
        ],
        {
          H: "#FDE68A",
          o: "#F59E0B",
          d: "#B45309",
          s: "#78350F",
        },
      );
    case 3:
      return xpm(
        [
          "....t.",
          "....m.",
          "..H.m.",
          "..y.b.",
          "H.y.b.",
          "d.d.b.",
        ],
        {
          H: "#FEF08A",
          y: "#EAB308",
          d: "#854D0E",
          t: "#464F69",
          m: "#2B3145",
          b: "#1A1E2B",
        },
      );
    case 4:
      return xpm(
        [
          "....t.",
          "....m.",
          "..t.m.",
          "..m.b.",
          "H.b.b.",
          "d.b.b.",
        ],
        {
          H: "#BAE6FD",
          d: "#3B82F6",
          t: "#464F69",
          m: "#2B3145",
          b: "#1A1E2B",
        },
      );
    default:
      return xpm(
        [
          "......",
          "......",
          ".hhhh.",
          ".mmmm.",
          ".ssss.",
          "......",
        ],
        {
          h: "#8E96A8",
          m: "#565E70",
          s: "#2B303D",
        },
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

export interface DoneCelebration {
  readonly identifier: string;
  readonly title: string;
  readonly extraCount: number;
  readonly frame: number;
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
  readonly celebration?: DoneCelebration | null;
  readonly addresses: readonly WebAddress[];
}

function progressBar(index: number, total: number, color: string): Element[] {
  if (total <= 1) return [];
  const trackW = FRONT_W - 4;
  const segW = Math.max(6, Math.round(trackW / total));
  const maxX = trackW - segW;
  const x = 2 + Math.round((index / (total - 1)) * maxX);
  return [
    fRect("f_track", 2, 15, trackW, 1, TRACK_BG, 1),
    fRect("f_thumb", x, 15, segW, 1, color, 2),
  ];
}

export function frontFrame(s: AppScreenState): { elements: Element[]; led: string | null } {
  const celeb = s.celebration ?? null;
  if (celeb !== null) {
    const f = Math.max(0, Math.min(celeb.frame, CELEBRATION_FRAMES - 1));
    const panel = f === 0 ? DONE_FLASH_PANEL_XPM : DONE_PANEL_XPM;
    const headline =
      f === 0
        ? "DONE!"
        : celeb.extraCount > 0
          ? `${celeb.extraCount + 1} Done!`
          : `Done ${celeb.identifier}`;
    const headlineColor = f === 0 ? WHITE : DONE_TEXT;
    const subline =
      f === 0
        ? " "
        : celeb.extraCount > 0
          ? `${celeb.identifier} +${celeb.extraCount} ${celeb.title}`
          : celeb.title;
    return {
      elements: [
        fXpm("f_bg", panel, 0, 0, 0),
        fText("f_l1", headline, 15, 0, headlineColor, { width: FRONT_W - 17, ...SCROLL }),
        fText("f_l2", subline, 15, 8, WHITE, { width: FRONT_W - 17, ...SCROLL }),
        fXpm("f_anim", celebrationXpm(f), 0, 0, 3),
      ],
      led: f === 0 ? DONE_GREEN : null,
    };
  }

  if (s.toast !== null) {
    const panel =
      s.toast.kind === "done"
        ? DONE_PANEL_XPM
        : s.toast.kind === "error"
          ? BUSY_PANEL_XPM
          : START_PANEL_XPM;
    const accent =
      s.toast.kind === "done" ? DONE_TEXT : s.toast.kind === "error" ? BUSY_RED : START_INDIGO;
    const elements: Element[] = [fXpm("f_bg", panel, 0, 0, 0)];
    if (s.toast.kind === "done") {
      elements.push(fXpm("f_ico", CHECK_MARK_XPM, 3, 2, 2));
      elements.push(fText("f_l1", s.toast.title, 12, 0, accent, { width: 58, ...SCROLL }));
    } else {
      elements.push(fText("f_l1", s.toast.title, 3, 0, accent, { width: 66, ...SCROLL }));
    }
    if (s.toast.subtitle !== "") {
      elements.push(fText("f_l2", s.toast.subtitle, 3, 7, WHITE, { width: 66, ...SCROLL }));
    }
    return { elements, led: s.toast.kind === "done" ? DONE_GREEN : null };
  }

  if (!s.configured) {
    return {
      elements: [
        fXpm("f_bg", START_PANEL_XPM, 0, 0, 0),
        fText("f_l1", "ADD LINEAR KEY", FRONT_W / 2, 0, WHITE, { align: "top_mid" }),
        fText("f_l2", "SEE BACK SCREEN", FRONT_W / 2, 7, START_INDIGO, { align: "top_mid" }),
      ],
      led: null,
    };
  }

  if (s.authError) {
    return {
      elements: [
        fXpm("f_bg", BUSY_PANEL_XPM, 0, 0, 0),
        fText("f_l1", "CHECK API KEY", FRONT_W / 2, 0, BUSY_RED, { align: "top_mid" }),
        fText("f_l2", "SEE BACK SCREEN", FRONT_W / 2, 7, BUSY_SUB, { align: "top_mid" }),
      ],
      led: null,
    };
  }

  if (s.busyAction !== "") {
    return {
      elements: [
        fXpm("f_bg", START_PANEL_XPM, 0, 0, 0),
        fXpm("f_ico", LINEAR_MARK_XPM, 3, 2, 2),
        fText("f_l1", s.busyAction, 12, 0, WHITE, { width: 57 }),
        fText("f_l2", "Syncing Linear...", 3, 7, START_INDIGO, { width: 66 }),
      ],
      led: null,
    };
  }

  if (s.confirm !== null) {
    const idx = Math.min(Math.max(s.confirm.selectedIndex, 0), s.confirm.options.length - 1);
    const opt = s.confirm.options[idx];
    const panel =
      opt.action === "done"
        ? DONE_PANEL_XPM
        : opt.action === "pause"
          ? PAUSE_PANEL_XPM
          : opt.action === "start"
            ? START_PANEL_XPM
            : CANCEL_PANEL_XPM;
    const accent =
      opt.action === "done"
        ? DONE_TEXT
        : opt.action === "pause"
          ? PAUSE_AMBER
          : opt.action === "start"
            ? START_INDIGO
            : LIGHT;
    const step = `${idx + 1}/${s.confirm.options.length}`;
    return {
      elements: [
        fXpm("f_bg", panel, 0, 0, 0),
        fText("f_l1", s.confirm.issue.identifier, 3, 0, WHITE, { width: 48 }),
        fText("f_step", step, FRONT_W - 3, 0, GREY, { align: "top_right" }),
        fText("f_opt", `< ${opt.label} >`, FRONT_W / 2, 7, accent, { align: "top_mid" }),
      ],
      led: null,
    };
  }

  if (!s.loaded && s.issues.length === 0) {
    return {
      elements: [
        fXpm("f_bg", BROWSE_PANEL_XPM, 0, 0, 0),
        fXpm("f_ico", LINEAR_MARK_XPM, 3, 2, 2),
        fText("f_l1", "Linear", 12, 0, WHITE),
        fText("f_l2", "Loading...", 3, 7, GREY),
      ],
      led: null,
    };
  }

  if (s.issues.length === 0) {
    if (s.error !== "") {
      return {
        elements: [
          fXpm("f_bg", BUSY_PANEL_XPM, 0, 0, 0),
          fText("f_l1", "Offline", 3, 0, BUSY_RED),
          fText("f_l2", s.error, 3, 7, BUSY_SUB, { width: 66, ...SCROLL }),
        ],
        led: null,
      };
    }
    return {
      elements: [
        fXpm("f_bg", DONE_PANEL_XPM, 0, 0, 0),
        fXpm("f_ico", CHECK_MARK_XPM, 3, 2, 2),
        fText("f_l1", "All clear", 12, 0, DONE_TEXT),
        fText("f_l2", "No open issues", 3, 7, LIGHT),
      ],
      led: null,
    };
  }

  // Active "ON IT" view: 3D beveled crimson plaque + glossy ON IT pill + issue code + scrolling title.
  if (s.active !== null && !s.browsing) {
    const issue = s.active;
    return {
      elements: [
        fXpm("f_bg", BUSY_PANEL_XPM, 0, 0, 0),
        fXpm("f_pill", ON_IT_PILL_XPM, 2, 1, 2),
        fText("f_code", issue.identifier, 25, 0, WHITE, { width: FRONT_W - 27, ...SCROLL }),
        fText("f_title", issue.title, 3, 8, BUSY_SUB, { width: FRONT_W - 6, ...SCROLL }),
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
    // Always keep f_bg as a precomputed 3D beveled xpmbitmap so scrolling needs zero DELETE round-trips.
    fXpm("f_bg", isCurrent ? BUSY_PANEL_XPM : BROWSE_PANEL_XPM, 0, 0, 0),
    fXpm("f_pri", priorityXpm(issue.priority), 2, 2, 2),
    fText("f_code", issue.identifier, 9, 0, WHITE, { width: 39 }),
    fText("f_pos", countLabel, FRONT_W - 2, 0, countColor, { align: "top_right" }),
    fText("f_title", issue.title, 2, 7, isStarted ? BUSY_SUB : LIGHT, {
      width: FRONT_W - 4,
      ...SCROLL,
    }),
    ...progressBar(idx, s.issues.length, isCurrent ? BUSY_RED : LINEAR_INDIGO),
  ];
  return { elements, led: null };
}

function issueMetaLine(issue: Issue): string {
  const parts: string[] = [];
  if (issue.stateName !== "") parts.push(issue.stateName);
  if (issue.cycleName && issue.cycleName !== "") parts.push(issue.cycleName);
  if (issue.projectName !== "") parts.push(issue.projectName);
  if (issue.labelName !== "") parts.push(issue.labelName);
  return parts.join(" | ");
}

export function backFrame(s: AppScreenState): Element[] {
  if (!s.configured || s.authError) {
    return helpElements(s.addresses, s.authError ? "auth" : "none") as unknown as Element[];
  }

  const celeb = s.celebration ?? null;
  if (celeb !== null) {
    const lines = wrapLines(celeb.title, 24, 2);
    const right = celeb.extraCount > 0 ? `+${celeb.extraCount} more` : "Nice!";
    return [
      bText("b_head", "TASK DONE", 0, 0, "bold", BACK_WHITE),
      bText("b_right", right, BACK_W - 2, 1, "small", BACK_LIGHT, { align: "top_right" }),
      bRect("b_div", 0, 11, BACK_W, 1, BACK_DIM),
      {
        id: "b_ico",
        type: "xpmbitmap",
        display: "back",
        align: "top_left",
        x: 0,
        y: 14,
        data: BACK_CHECK_XPM,
        z_index: 2,
      } as Element,
      bText("b_code", celeb.identifier, 16, 16, "bold", BACK_WHITE),
      bText("b_l1", lines[0], 0, 30, "normal", BACK_WHITE),
      bText("b_l2", lines.length > 1 ? lines[1] : " ", 0, 42, "normal", BACK_LIGHT),
      bText("b_hint", "Press any key", 0, 68, "small", BACK_GREY),
    ];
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
      if (selected) {
        elements.push(bRect(`b_row_${i}`, 0, y - 1, BACK_W, 11, BACK_ROW_HI));
        elements.push(bRect(`b_sel_${i}`, 0, y + 1, 2, 7, BACK_WHITE));
      }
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

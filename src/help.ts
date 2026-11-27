/**
 * Back-screen setup instructions when no Linear API key is configured yet
 * or the saved key was rejected by Linear.
 *
 * Follows the exact 148 px back-display help layout of busybar-ical-calendar.
 */

export interface WebAddress {
  readonly how: "Wi-Fi" | "USB";
  readonly address: string;
}

interface Base {
  id: string;
  display: "back";
  x: number;
  y: number;
  z_index: number;
}

export type HelpElement =
  | (Base & {
      type: "text";
      align: "top_left";
      text: string;
      font: "bold" | "normal" | "extra_large";
      color: string;
    })
  | (Base & {
      type: "rectangle";
      align: "top_left";
      width: number;
      height: number;
      radius: number;
      fill: "solid";
      fill_colors: string[];
      border_width: number;
    })
  | (Base & { type: "xpmbitmap"; align: "top_left"; data: string });

export const USB_ADDRESS = "10.0.4.20";

const BACK_W = 148;
const WHITE = "#FFFFFFFF";
const GREY = "#909090FF";
const BLACK = "#000000FF";

const LINE = 12;
const TAG_H = 14;
const TAG_STEP = TAG_H + 2;

const NAME_W = { "Wi-Fi": 25, USB: 17 } as const;
const THEN_ADVANCE = 25;
const APPS_W = 24;
const SPACE = 5;
const ARROW_W = 6;

function addressWidth(address: string): number {
  let w = address.length - 1;
  for (let i = 0; i < address.length; i += 1) {
    const c = address[i];
    w += c === "1" ? 4 : c === "." ? 2 : 7;
  }
  return w;
}

const WIFI = [
  ".######.",
  "#......#",
  "..####..",
  ".#....#.",
  "........",
  "...##...",
  "...##...",
];

const USB_UPRIGHT = [
  "...#....",
  "..###...",
  ".#####..",
  "...#....",
  "...#.###",
  "##.#..#.",
  "##.#.#..",
  ".#.##...",
  "..##....",
  "...#....",
  "..###...",
  "..###...",
];

const USB = USB_UPRIGHT[0]
  .split("")
  .map((_, x) =>
    USB_UPRIGHT.map((row) => row[x])
      .reverse()
      .join(""),
  );

const ARROW = ["...#..", "....#.", "######", "....#.", "...#.."];

function xpm(rows: readonly string[], color: string): string {
  return [
    "! XPM2",
    `${rows[0].length} ${rows.length} 2 1`,
    ". c none",
    `# c ${color.slice(0, 7)}`,
    ...rows,
  ].join("\n");
}

export function helpElements(
  addresses: readonly WebAddress[],
  problem: "none" | "auth" = "none",
): HelpElement[] {
  const out: HelpElement[] = [];
  let y = 0;

  const text = (
    key: string,
    x: number,
    at: number,
    value: string,
    font: "bold" | "normal" | "extra_large",
    color: string,
  ) =>
    out.push({
      id: `help_${key}`,
      type: "text",
      display: "back",
      align: "top_left",
      x,
      y: at,
      text: value,
      font,
      color,
      z_index: 2,
    });

  const picture = (key: string, x: number, at: number, rows: readonly string[], color: string) =>
    out.push({
      id: `help_${key}`,
      type: "xpmbitmap",
      display: "back",
      align: "top_left",
      x,
      y: at,
      data: xpm(rows, color),
      z_index: 2,
    });

  const line = (key: string, value: string, font: "bold" | "normal" = "normal", color = GREY) => {
    text(key, 0, y, value, font, color);
    y += LINE;
  };

  const tag = (n: number, a: WebAddress) => {
    const top = y + 1;
    const icon = a.how === "Wi-Fi" ? WIFI : USB;
    const iconW = icon[0].length;
    const addressW = addressWidth(a.address);
    const full = 3 + iconW + 3 + NAME_W[a.how] + 5 + addressW + 4;
    const named = full <= BACK_W;
    const addressX = named ? full - 4 - addressW : 3 + iconW + 5;
    out.push({
      id: `help_tag${n}`,
      type: "rectangle",
      display: "back",
      align: "top_left",
      x: 0,
      y: top,
      width: addressX + addressW + 4,
      height: TAG_H,
      radius: 3,
      fill: "solid",
      fill_colors: [WHITE],
      border_width: 0,
      z_index: 1,
    });
    picture(`tag${n}_icon`, 3, top + Math.floor((TAG_H - icon.length) / 2), icon, BLACK);
    if (named) text(`tag${n}_name`, 3 + iconW + 3, top + 1, a.how, "normal", BLACK);
    text(`tag${n}_address`, addressX, top, a.address, "extra_large", BLACK);
    y += TAG_STEP;
  };

  line("title", problem === "auth" ? "Linear key rejected" : "Connect Linear", "bold", WHITE);
  line("open", addresses.length > 0 ? "Open in a browser:" : "Plug in by USB, open:");
  const list: readonly WebAddress[] =
    addresses.length > 0 ? addresses : [{ how: "USB", address: USB_ADDRESS }];
  list.slice(0, 2).forEach((a, n) => tag(n, a));
  const arrowX = THEN_ADVANCE + APPS_W + SPACE;
  text("then", 0, y, "then", "normal", GREY);
  text("apps", THEN_ADVANCE, y, "Apps", "bold", WHITE);
  picture("arrow", arrowX, y + 3, ARROW, WHITE);
  text("app", arrowX + ARROW_W + SPACE, y, "Linear", "bold", WHITE);
  y += LINE;
  line("follow", problem === "auth" ? "and paste a valid API key" : "and paste your API key");

  return out;
}

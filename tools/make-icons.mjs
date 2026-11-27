/**
 * Generates src/appmeta/icon_front_8x8.png (8x8 RGBA) and
 * src/appmeta/icon_back_11x11.png (11x11 RGBA single-tone #888888)
 * using zero external dependencies (Node built-in zlib).
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const src = (y * width + x) * 4;
      const dst = rowStart + 1 + x * 4;
      raw[dst] = rgba[src];
      raw[dst + 1] = rgba[src + 1];
      raw[dst + 2] = rgba[src + 2];
      raw[dst + 3] = rgba[src + 3];
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

function fromGrid(rows, palette) {
  const height = rows.length;
  const width = rows[0].length;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const ch = rows[y][x];
      const color = palette[ch] || [0, 0, 0, 0];
      const i = (y * width + x) * 4;
      rgba[i] = color[0];
      rgba[i + 1] = color[1];
      rgba[i + 2] = color[2];
      rgba[i + 3] = color[3];
    }
  }
  return encodePng(width, height, rgba);
}

// 8x8 volumetric Linear mark: midpoint circle with diagonal stripes, top-right highlight
const frontGrid = [
  "..BBHH..",
  ".BBBHHH.",
  "S.BBBBHH",
  ".S.BBBBH",
  "S.S.BBBB",
  ".S.S.BBB",
  "..S.S.B.",
  "...S.S..",
];

const frontPalette = {
  ".": [0, 0, 0, 0],
  H: [0xa5, 0xb4, 0xfc, 255], // bright highlight (top-right)
  B: [0x63, 0x66, 0xf1, 255], // Linear indigo base
  S: [0x37, 0x30, 0xa3, 255], // deep shadow (bottom-left)
};

// 11x11 monochrome #888888 Linear mark for the back OLED menu
const backGrid = [
  "...#####...",
  ".#########.",
  ".#.#######.",
  "##..#######",
  ".##..######",
  "#.##..#####",
  ".#.##..####",
  "..#.##..###",
  ".#.#.##..#.",
  "..#.#.##...",
  "....#.#....",
];

const backPalette = {
  ".": [0, 0, 0, 0],
  "#": [0x88, 0x88, 0x88, 255],
};

const outDir = path.resolve(import.meta.dirname, "../src/appmeta");
fs.writeFileSync(path.join(outDir, "icon_front_8x8.png"), fromGrid(frontGrid, frontPalette));
fs.writeFileSync(path.join(outDir, "icon_back_11x11.png"), fromGrid(backGrid, backPalette));
console.log("Generated icon_front_8x8.png and icon_back_11x11.png");

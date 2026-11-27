/**
 * Sanitizes strings for the BUSY Bar's bitmap fonts (`small`, `normal`, `bold`).
 *
 * Strips emoji/control characters and folds Latin diacritics to ASCII base
 * letters so issue titles never render missing-glyph boxes or fail ASCII checks.
 */

export function cleanText(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      i += 1;
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    if (code === 0xfe0f || code === 0x200d) continue;
    out += code < 32 ? " " : input.charAt(i);
  }
  const clean = out.replace(/\s+/g, " ").trim();
  return clean === "" && input.trim() !== "" ? "?" : clean;
}

const LATIN1 = "AAAAAA#CEEEEIIIIDNOOOOOxOUUUUY##aaaaaa#ceeeeiiiidnooooo/ouuuuy#y";
const LATIN_A =
  "AaAaAaCcCcCcCcDdDdEeEeEeEeEeGgGgGgGgHhHhIiIiIiIiIi##JjKkkLlLlLlLlLlNnNnNnnNnOoOoOo##RrRrRrSsSsSsSsTtTtTtUuUuUuUuUuUuWwYyYZzZzZzs";
const MULTI: Record<string, string> = {
  "\u00c6": "AE",
  "\u00e6": "ae",
  "\u00de": "TH",
  "\u00fe": "th",
  "\u00df": "ss",
  "\u0132": "IJ",
  "\u0133": "ij",
  "\u0152": "OE",
  "\u0153": "oe",
  "\u0218": "S",
  "\u0219": "s",
  "\u021a": "T",
  "\u021b": "t",
};
const PUNCT: Record<string, string> = {
  "\u00a0": " ",
  "\u2010": "-",
  "\u2011": "-",
  "\u2012": "-",
  "\u2013": "-",
  "\u2014": "-",
  "\u2015": "-",
  "\u2018": "'",
  "\u2019": "'",
  "\u201c": "\"",
  "\u201d": "\"",
  "\u2022": "*",
  "\u2026": "...",
  "\u2192": "->",
};

function isPrintableAscii(code: number): boolean {
  return code >= 0x20 && code <= 0x7e;
}

function plainChar(c: string): string {
  const punct = PUNCT[c];
  if (punct !== undefined) return punct;
  const multi = MULTI[c];
  if (multi !== undefined) return multi;
  const code = c.charCodeAt(0);
  const base =
    code >= 0xc0 && code < 0x100
      ? LATIN1.charAt(code - 0xc0)
      : code >= 0x100 && code < 0x180
        ? LATIN_A.charAt(code - 0x100)
        : "";
  if (base !== "" && base !== "#") return base;
  try {
    const d = c.normalize("NFD").charAt(0);
    if (d.length > 0 && isPrintableAscii(d.charCodeAt(0))) return d;
  } catch {
    // JerryScript may not ship String.prototype.normalize.
  }
  return "?";
}

/** Converts arbitrary Unicode issue text into safe printable ASCII for BUSY Bar text elements. */
export function asciiText(input: string): string {
  const cleaned = cleanText(input);
  let out = "";
  for (let i = 0; i < cleaned.length; i += 1) {
    const code = cleaned.charCodeAt(i);
    if (isPrintableAscii(code)) {
      out += cleaned.charAt(i);
    } else {
      out += plainChar(cleaned.charAt(i));
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

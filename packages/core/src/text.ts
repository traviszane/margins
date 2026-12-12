// Text helpers shared by the parser, redaction and stats.

/**
 * Normalise text for matching and keep a map back to the original offsets.
 * - Unicode NFC per character, curly quotes → straight, dashes kept.
 * - Every run of whitespace (incl. NBSP, tabs, newlines) → one space.
 * map[i] is the original index of normalised char i; map[norm.length] === original.length.
 */
export function normalizeWithMap(text: string): { norm: string; map: number[] } {
  let norm = "";
  const map: number[] = [];
  let inSpace = false;
  for (let i = 0; i < text.length; i++) {
    let ch = text[i]!;
    if (/\s| | | |​/.test(ch)) {
      if (inSpace) continue;
      inSpace = true;
      norm += " ";
      map.push(i);
      continue;
    }
    inSpace = false;
    ch = foldChar(ch);
    norm += ch;
    map.push(i);
  }
  map.push(text.length);
  return { norm, map };
}

function foldChar(ch: string): string {
  switch (ch) {
    case "‘":
    case "’":
    case "‛":
    case "′":
      return "'";
    case "“":
    case "”":
    case "‟":
    case "″":
      return '"';
    default:
      return ch.normalize("NFC");
  }
}

export function normalize(text: string): string {
  return normalizeWithMap(text).norm.trim();
}

/** Every index where `needle` occurs in `hay` (non-overlapping). */
export function findAll(hay: string, needle: string): number[] {
  const out: number[] = [];
  if (!needle) return out;
  let i = hay.indexOf(needle);
  while (i !== -1) {
    out.push(i);
    i = hay.indexOf(needle, i + needle.length);
  }
  return out;
}

const WORD = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;

export function countWords(text: string): number {
  return text.match(WORD)?.length ?? 0;
}

// Emails, and Google Docs' "+name@domain" / "@name@domain" mentions.
const EMAIL = /[+@]?[\p{L}\p{N}._%+\-]+@[\p{L}\p{N}.\-]+\.[\p{L}]{2,}/gu;

export function looksLikeEmail(text: string): boolean {
  EMAIL.lastIndex = 0;
  return EMAIL.test(text);
}

/** Ranges [start, end) of email addresses in `text`. */
export function emailRanges(text: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of text.matchAll(EMAIL)) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return parts
    .slice(0, 3)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

/** Remove [start,end) ranges from text, then tidy whitespace at the joins. No markers. */
export function removeRanges(text: string, ranges: [number, number][]): string {
  if (ranges.length === 0) return text;
  const merged = mergeRanges(ranges);
  let out = "";
  let pos = 0;
  for (const [s, e] of merged) {
    out += text.slice(pos, s);
    pos = e;
  }
  out += text.slice(pos);
  return tidy(out);
}

export function mergeRanges(ranges: [number, number][]): [number, number][] {
  const sorted = ranges.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** Collapse doubled spaces and spaces before punctuation left behind by a cut. */
export function tidy(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.;:!?)\]])/g, "$1")
    .replace(/([(\[]) +/g, "$1")
    .replace(/[,;:]+(?=[.!?])/g, "") // "reading,." → "reading."
    .replace(/([,;:])[,;:]+/g, "$1") // ",," → ","
    .replace(/\(\s*\)|\[\s*\]/g, "") // empty brackets
    .replace(/^[\s,;:]+/, "")
    .replace(/[\s,;:]+$/, "");
}

/** YYYY-MM-DD from an ISO-ish date string, or undefined. */
export function toDay(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  return m?.[1];
}

export function daysBetween(a: string, b: string): number {
  const ms = Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z");
  return Math.max(0, Math.round(ms / 86_400_000));
}

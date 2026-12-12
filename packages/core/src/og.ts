// 1200×630 social image (and badge) as SVG, built only from a Bundle's title and stats.
// Rendered to PNG by the viewer build (resvg) — step 3.

import type { Bundle } from "./types.js";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = one + "s") => `${fmt(n)} ${n === 1 ? one : many}`;

export function statsLine(b: Pick<Bundle, "stats">): string {
  const s = b.stats;
  const parts = [plural(s.drafts, "draft")];
  if (s.days > 0) parts.push(plural(s.days, "day"));
  if (s.wordsCut > 0) parts.push(`${fmt(s.wordsCut)} words cut`);
  return parts.join(" · ");
}

function wrap(text: string, max: number, lines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > max && line) {
      out.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  if (out.length > lines) {
    out.length = lines;
    out[lines - 1] = out[lines - 1]!.replace(/\s*\S*$/, "") + "…";
  }
  return out;
}

export function socialImageSvg(b: Pick<Bundle, "essay" | "stats">): string {
  const title = wrap(b.essay.title, 30, 3);
  const titleSvg = title
    .map((l, i) => `<tspan x="96" dy="${i === 0 ? 0 : 76}">${esc(l)}</tspan>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#f7f3ea"/>
  <rect x="1040" y="0" width="160" height="630" fill="#efe8d8"/>
  <line x1="1040" y1="0" x2="1040" y2="630" stroke="#d9cfb8" stroke-width="2"/>
  <circle cx="1120" cy="210" r="7" fill="#b4532a"/>
  <circle cx="1120" cy="330" r="7" fill="#b4532a" opacity="0.6"/>
  <circle cx="1120" cy="450" r="7" fill="#b4532a" opacity="0.35"/>
  <text x="96" y="120" font-family="Inter" font-size="28" letter-spacing="3" fill="#8a7f6a">THE PROCESS BEHIND</text>
  <text x="96" y="230" font-family="Newsreader" font-size="68" font-weight="500" fill="#1f1b16">${titleSvg}</text>
  <text x="96" y="540" font-family="Inter" font-size="34" fill="#b4532a">${esc(statsLine(b))}</text>
  <text x="96" y="590" font-family="Inter" font-size="22" fill="#8a7f6a">Margins</text>
</svg>`;
}

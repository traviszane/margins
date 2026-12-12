// "See the process" badge for the end of a Substack post (a plain linked image).
import type { Bundle } from "../../../packages/core/src/types.js";
import { statsLine } from "../../../packages/core/src/og.js";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function badgeSvg(b: Pick<Bundle, "stats">): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="120" viewBox="0 0 600 120">
  <rect x="1" y="1" width="598" height="118" rx="14" fill="#f7f3ea" stroke="#dfd6c4" stroke-width="2"/>
  <circle cx="44" cy="60" r="8" fill="#a34a24"/>
  <text x="70" y="52" font-family="Newsreader" font-size="30" font-weight="500" fill="#1f1b16">See the process</text>
  <text x="70" y="84" font-family="Inter" font-size="17" fill="#8a7f6c">${esc(statsLine(b))}</text>
  <text x="560" y="68" font-family="Inter" font-size="26" fill="#a34a24" text-anchor="end">→</text>
</svg>`;
}

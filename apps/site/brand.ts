// Favicon (a page with a red margin line and lines of text) and the home page's social preview.

export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="13" fill="#f7f3ea"/>
  <line x1="17" y1="9" x2="17" y2="55" stroke="#b4532a" stroke-width="4.5" stroke-linecap="round"/>
  <g stroke="#1f1b16" stroke-width="5.5" stroke-linecap="round">
    <line x1="27" y1="18" x2="52" y2="18"/><line x1="27" y1="30" x2="52" y2="30"/><line x1="27" y1="42" x2="42" y2="42"/>
  </g>
</svg>`;

export const SITE_OG_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#f7f3ea"/>
  <rect x="0" y="0" width="150" height="630" fill="#efe8d8"/>
  <line x1="150" y1="0" x2="150" y2="630" stroke="#b4532a" stroke-width="3"/>
  <path d="M50 214 c 14 -26 28 26 44 0 s 28 -22 34 6" fill="none" stroke="#b4532a" stroke-width="4" stroke-linecap="round"/>
  <circle cx="75" cy="345" r="8" fill="#b4532a" opacity="0.6"/>
  <path d="M52 470 l 46 0 M52 486 l 30 0" stroke="#b4532a" stroke-width="4" stroke-linecap="round" opacity="0.4"/>
  <text x="220" y="130" font-family="Inter" font-size="28" font-weight="600" letter-spacing="4" fill="#8a7f6a">MARGINS</text>
  <text x="220" y="262" font-family="Newsreader" font-size="86" font-weight="500" fill="#1f1b16">Share the <tspan fill="#b4532a">process</tspan></text>
  <text x="220" y="360" font-family="Newsreader" font-size="86" font-weight="500" fill="#1f1b16">behind your writing.</text>
  <text x="220" y="450" font-family="Inter" font-size="30" fill="#5b5346">The drafts, the edits, the sources, and all of</text>
  <text x="220" y="492" font-family="Inter" font-size="30" fill="#5b5346">the notes in the margins, on one page.</text>
  <text x="220" y="570" font-family="Inter" font-size="24" fill="#8a7f6a">margins.traviszane.com</text>
</svg>`;

/** Wraps a PNG in an .ico container (supported by every browser). */
export function pngToIco(png: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(22 + png.length);
  const dv = new DataView(out.buffer);
  dv.setUint16(2, 1, true);
  dv.setUint16(4, 1, true);
  out[6] = size >= 256 ? 0 : size;
  out[7] = size >= 256 ? 0 : size;
  dv.setUint16(10, 1, true);
  dv.setUint16(12, 32, true);
  dv.setUint32(14, png.length, true);
  dv.setUint32(18, 22, true);
  out.set(png, 22);
  return out;
}

export const ICON_LINKS = `<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png">`;

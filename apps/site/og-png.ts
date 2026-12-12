// Render social images (1200×630) and badges from SVG to PNG at build time, with bundled fonts.
// resvg reads TrueType/OpenType only, so the WOFF fonts from @fontsource are unpacked to sfnt.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { unzlibSync } from "fflate";
import { Resvg } from "@resvg/resvg-js";

/** WOFF 1.0 → TrueType/OpenType bytes. */
export function woffToSfnt(woff: Uint8Array): Uint8Array {
  const dv = new DataView(woff.buffer, woff.byteOffset, woff.byteLength);
  if (dv.getUint32(0) !== 0x774f4646) throw new Error("not a WOFF file");
  const flavor = dv.getUint32(4);
  const numTables = dv.getUint16(12);
  const tables: { tag: number; checksum: number; data: Uint8Array }[] = [];
  for (let i = 0; i < numTables; i++) {
    const o = 44 + i * 20;
    const tag = dv.getUint32(o);
    const offset = dv.getUint32(o + 4);
    const compLength = dv.getUint32(o + 8);
    const origLength = dv.getUint32(o + 12);
    const checksum = dv.getUint32(o + 16);
    const raw = woff.subarray(offset, offset + compLength);
    tables.push({ tag, checksum, data: compLength < origLength ? unzlibSync(raw) : raw });
  }
  let entrySelector = 0;
  while (1 << (entrySelector + 1) <= numTables) entrySelector++;
  const searchRange = (1 << entrySelector) * 16;
  const headerLen = 12 + numTables * 16;
  const total = headerLen + tables.reduce((n, t) => n + ((t.data.length + 3) & ~3), 0);
  const out = new Uint8Array(total);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, flavor);
  ov.setUint16(4, numTables);
  ov.setUint16(6, searchRange);
  ov.setUint16(8, entrySelector);
  ov.setUint16(10, numTables * 16 - searchRange);
  let offset = headerLen;
  tables.forEach((t, i) => {
    const rec = 12 + i * 16;
    ov.setUint32(rec, t.tag);
    ov.setUint32(rec + 4, t.checksum);
    ov.setUint32(rec + 8, offset);
    ov.setUint32(rec + 12, t.data.length);
    out.set(t.data, offset);
    offset += (t.data.length + 3) & ~3;
  });
  return out;
}

const FONT_SOURCES = [
  "@fontsource/newsreader/files/newsreader-latin-400-normal.woff",
  "@fontsource/newsreader/files/newsreader-latin-500-normal.woff",
  "@fontsource/newsreader/files/newsreader-latin-400-italic.woff",
  "@fontsource/inter/files/inter-latin-400-normal.woff",
  "@fontsource/inter/files/inter-latin-500-normal.woff",
  "@fontsource/inter/files/inter-latin-600-normal.woff",
];

let fontFiles: string[] | undefined;

function fonts(root: string): string[] {
  if (fontFiles) return fontFiles;
  const cache = join(root, "node_modules", ".cache", "margins-fonts");
  mkdirSync(cache, { recursive: true });
  fontFiles = FONT_SOURCES.map((rel) => {
    const out = join(cache, rel.split("/").pop()!.replace(/\.woff$/, ".ttf"));
    if (!existsSync(out)) writeFileSync(out, woffToSfnt(readFileSync(join(root, "node_modules", rel))));
    return out;
  });
  return fontFiles;
}

export function svgToPng(svg: string, root: string, width = 1200): Uint8Array {
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    font: { fontFiles: fonts(root), loadSystemFonts: false, defaultFontFamily: "Inter" },
  });
  return resvg.render().asPng();
}

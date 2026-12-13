// Strip metadata (EXIF, XMP, IPTC, comments, text chunks, timestamps) from images, byte-level,
// without re-encoding. Works the same in the browser and Node.

export function stripImageMetadata(bytes: Uint8Array, contentType: string): Uint8Array {
  if (contentType === "image/jpeg") return stripJpeg(bytes);
  if (contentType === "image/png") return stripPng(bytes);
  if (contentType === "image/webp") return stripWebp(bytes);
  if (contentType === "image/gif") return stripGif(bytes);
  // SVG and unknown formats can carry arbitrary text: we don't ship them.
  return new Uint8Array(0);
}

/** Keep only the segments needed to decode: SOI, DQT, SOF, DHT, DRI, SOS + scan data, EOI. APPn (incl. EXIF/XMP) and COM go. */
function stripJpeg(b: Uint8Array): Uint8Array {
  if (b[0] !== 0xff || b[1] !== 0xd8) return new Uint8Array(0);
  const out: Uint8Array[] = [new Uint8Array([0xff, 0xd8])];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return new Uint8Array(0);
    const marker = b[i + 1]!;
    if (marker === 0xd9) break;
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    const seg = b.subarray(i, i + 2 + len);
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const isCom = marker === 0xfe;
    // Keep APP0 (JFIF) only if it's a bare JFIF header without a thumbnail.
    const keepJfif = marker === 0xe0 && len === 16;
    if ((!isApp && !isCom) || keepJfif) out.push(seg);
    i += 2 + len;
    if (marker === 0xda) {
      // Start of scan: copy entropy-coded data through EOI.
      out.push(b.subarray(i));
      return concat(out);
    }
  }
  out.push(new Uint8Array([0xff, 0xd9]));
  return concat(out);
}

const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "pHYs"]);

function stripPng(b: Uint8Array): Uint8Array {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!sig.every((v, k) => b[k] === v)) return new Uint8Array(0);
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
    const type = String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!);
    const end = i + 12 + len;
    // iCCP holds a profile *name* (free text) — drop it too; browsers default to sRGB.
    if (PNG_KEEP.has(type) && type !== "iCCP") parts.push(b.subarray(i, end));
    i = end;
    if (type === "IEND") break;
  }
  return concat(parts);
}

/** WebP: keep VP8/VP8L/VP8X/ALPH/ANIM/ANMF; drop EXIF, XMP, ICCP. Clears VP8X metadata flags. */
function stripWebp(b: Uint8Array): Uint8Array {
  const tag = (o: number) => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);
  if (tag(0) !== "RIFF" || tag(8) !== "WEBP") return new Uint8Array(0);
  const parts: Uint8Array[] = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const type = tag(i);
    const len = b[i + 4]! | (b[i + 5]! << 8) | (b[i + 6]! << 16) | (b[i + 7]! << 24);
    const end = i + 8 + len + (len & 1);
    if (["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF"].includes(type)) {
      const chunk = b.slice(i, end);
      if (type === "VP8X") chunk[8] = chunk[8]! & ~(0x20 | 0x08 | 0x04); // ICC, EXIF, XMP flags
      parts.push(chunk);
    }
    i = end;
  }
  const body = concat(parts);
  const head = new Uint8Array(12);
  head.set([82, 73, 70, 70]);
  const size = body.length + 4;
  head.set([size & 255, (size >> 8) & 255, (size >> 16) & 255, (size >> 24) & 255], 4);
  head.set([87, 69, 66, 80], 8);
  return concat([head, body]);
}

/** GIF: drop comment (0xFE) and application/plain-text extensions except NETSCAPE looping. */
function stripGif(b: Uint8Array): Uint8Array {
  if (String.fromCharCode(b[0]!, b[1]!, b[2]!) !== "GIF") return new Uint8Array(0);
  const out: Uint8Array[] = [];
  const flags = b[10]!;
  let i = 13 + (flags & 0x80 ? 3 * (1 << ((flags & 7) + 1)) : 0);
  out.push(b.subarray(0, i));
  const skipSubBlocks = (j: number) => {
    while (j < b.length && b[j] !== 0) j += b[j]! + 1;
    return j + 1;
  };
  while (i < b.length) {
    const t = b[i]!;
    if (t === 0x3b) {
      out.push(new Uint8Array([0x3b]));
      break;
    }
    if (t === 0x21) {
      const label = b[i + 1]!;
      const end = skipSubBlocks(i + 2);
      const isNetscape = label === 0xff && String.fromCharCode(...b.subarray(i + 3, i + 14)) === "NETSCAPE2.0";
      if (label === 0xf9 || isNetscape) out.push(b.subarray(i, end));
      i = end;
    } else if (t === 0x2c) {
      const lf = b[i + 9]!;
      let j = i + 10 + (lf & 0x80 ? 3 * (1 << ((lf & 7) + 1)) : 0);
      j = skipSubBlocks(j + 1);
      out.push(b.subarray(i, j));
      i = j;
    } else return new Uint8Array(0);
  }
  return concat(out);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

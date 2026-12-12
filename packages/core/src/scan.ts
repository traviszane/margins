// Search output files for secrets (canaries, cut quotes, emails) in every form we can think of:
// raw bytes, case-folded, UTF-16, HTML with tags stripped and entities decoded, JSON escapes,
// percent-encoding, base64 runs (incl. data: URIs), zip entries, gzip, PNG text/EXIF chunks,
// and a "squashed" form with all non-alphanumerics removed (catches a secret split across
// <span>s, lines or hyphens).
//
// Used by the canary tests, `make publish`, and the publish endpoint.

import { gunzipSync, strFromU8, unzipSync, unzlibSync } from "fflate";
import type { OutputFile } from "./types.js";

export interface SecretHit {
  file: string;
  secret: string;
  form: string;
}

const latin1 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};
const utf8 = (b: Uint8Array) => {
  try {
    return strFromU8(b);
  } catch {
    return latin1(b);
  }
};

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp|shy|zwj|zwnj);/g, (_, n) =>
      ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", shy: "", zwj: "", zwnj: "" })[n as string]!,
    );
}

function jsonUnescape(s: string): string {
  return s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(["\\/])/g, "$1");
}

function percentDecode(s: string): string {
  return s.replace(/(%[0-9a-fA-F]{2})+/g, (m) => {
    try {
      return decodeURIComponent(m);
    } catch {
      return m;
    }
  });
}

function base64Runs(s: string): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (const m of s.matchAll(/[A-Za-z0-9+/\-_]{12,}={0,2}/g)) {
    const run = m[0].replace(/-/g, "+").replace(/_/g, "/");
    // Try all alignments: the run may start mid-way through an encoded quantum.
    for (let k = 0; k < 4; k++) {
      const part = run.slice(k).replace(/=+$/, "");
      const trimmed = part.slice(0, part.length - (part.length % 4 === 1 ? 1 : 0));
      try {
        const bin = atob(trimmed + "=".repeat((4 - (trimmed.length % 4)) % 4));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        out.push(bytes);
      } catch {
        /* not base64 */
      }
    }
  }
  return out;
}

function pngTextChunks(b: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
    const type = String.fromCharCode(...b.subarray(i + 4, i + 8));
    const data = b.subarray(i + 8, i + 8 + len);
    if (type !== "IDAT" && type !== "IHDR" && type !== "PLTE" && type !== "IEND") {
      out.push(data);
      // zTXt / compressed iTXt / iCCP: deflate stream after the keyword's NUL (+ flags)
      const nul = data.indexOf(0);
      for (const start of [nul + 2, nul + 3, nul + 5]) {
        try {
          out.push(unzlibSync(data.subarray(start)));
        } catch {
          /* not compressed here */
        }
      }
    }
    i += 12 + len;
  }
  return out;
}

const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function textViews(s: string): { form: string; text: string }[] {
  const noTags = decodeEntities(s.replace(/<[^>]*>/g, ""));
  return [
    { form: "raw", text: s },
    { form: "html-text", text: noTags },
    { form: "html-entities", text: decodeEntities(s) },
    { form: "json-unescaped", text: jsonUnescape(s) },
    { form: "percent-decoded", text: percentDecode(s) },
  ];
}

export function scanForSecrets(files: OutputFile[], secrets: string[]): SecretHit[] {
  const hits: SecretHit[] = [];
  const wanted = secrets.filter(Boolean).map((s) => ({ s, lower: s.toLowerCase(), squashed: squash(s) }));

  const check = (file: string, form: string, text: string) => {
    const lower = text.toLowerCase();
    const sq = squash(text);
    for (const w of wanted) {
      if (lower.includes(w.lower)) hits.push({ file, secret: w.s, form });
      else if (w.squashed.length >= 8 && sq.includes(w.squashed)) hits.push({ file, secret: w.s, form: form + "+squashed" });
    }
  };

  const visit = (file: string, bytes: Uint8Array, depth: number) => {
    if (depth > 3 || bytes.length === 0) return;
    // Containers
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      try {
        const entries = unzipSync(bytes);
        for (const [name, b] of Object.entries(entries)) {
          check(`${file}!${name}`, "zip-entry-name", name);
          visit(`${file}!${name}`, b, depth + 1);
        }
      } catch {
        /* not a zip */
      }
    }
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      try {
        visit(`${file}(gunzip)`, gunzipSync(bytes), depth + 1);
      } catch {
        /* not gzip */
      }
    }
    if (bytes[0] === 0x89 && bytes[1] === 0x50) {
      for (const chunk of pngTextChunks(bytes)) visit(`${file}(png-chunk)`, chunk, depth + 1);
    }

    const asUtf8 = utf8(bytes);
    for (const v of textViews(asUtf8)) check(file, v.form, v.text);
    check(file, "latin1", latin1(bytes));
    if (bytes.length % 2 === 0) {
      let u16 = "";
      for (let i = 0; i + 1 < bytes.length; i += 2) u16 += String.fromCharCode(bytes[i]! | (bytes[i + 1]! << 8));
      check(file, "utf16le", u16);
    }
    if (depth < 2) for (const b of base64Runs(asUtf8)) visit(`${file}(base64)`, b, depth + 1);
  };

  for (const f of files) {
    check(f.path, "path", f.path);
    visit(f.path, f.bytes, 0);
  }
  // One hit per (file, secret) is enough to fail; keep the first form found.
  const seen = new Set<string>();
  return hits.filter((h) => {
    const k = `${h.file.split("!")[0]}|${h.secret}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// Optional sources file: CSV or a Markdown table with columns
//   title, author, url, note, passage
// (header names are case-insensitive; only `title` is required).

import type { Source } from "../types.js";

const COLUMNS = ["title", "author", "url", "note", "passage"] as const;

export function parseSourcesFile(text: string, filename = ""): Source[] {
  const isMd = /\.(md|markdown)$/i.test(filename) || /^\s*\|/.test(text);
  const rows = isMd ? markdownRows(text) : csvRows(text);
  if (rows.length === 0) return [];
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const idx = Object.fromEntries(COLUMNS.map((c) => [c, header.indexOf(c)])) as Record<(typeof COLUMNS)[number], number>;
  if (idx.title === -1) throw new Error('The sources file needs a "title" column.');
  const out: Source[] = [];
  for (const row of rows.slice(1)) {
    const get = (c: (typeof COLUMNS)[number]) => (idx[c] >= 0 ? (row[idx[c]] ?? "").trim() : "");
    const title = get("title");
    if (!title) continue;
    const s: Source = { id: `file-src-${out.length + 1}`, kind: "file", title };
    for (const c of ["author", "url", "note", "passage"] as const) {
      const v = get(c);
      if (v) s[c] = v;
    }
    out.push(s);
  }
  return out;
}

/** RFC 4180-ish: quoted fields, doubled quotes, CRLF or LF. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

function markdownRows(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|"))
    .filter((l) => !/^\|\s*:?-{2,}/.test(l))
    .map((l) =>
      l
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split(/(?<!\\)\|/)
        .map((c) => c.replace(/\\\|/g, "|").trim()),
    );
}

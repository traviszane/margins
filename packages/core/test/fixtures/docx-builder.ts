// Build .docx files in code so fixtures are reproducible and reviewable.
// Mirrors what Google Docs' "Download → Microsoft Word" produces: document.xml with w:ins/w:del
// for suggestions, comments.xml (+ commentsExtended.xml for threads), footnotes.xml, hyperlinks
// in relationships, media, and the metadata parts we must never read (core.xml, people.xml, app.xml).

import { zipSync, strToU8 } from "fflate";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const NSALL = `${W} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"`;

const x = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const r = (text: string, o: { b?: boolean; i?: boolean } = {}) =>
  `<w:r>${o.b || o.i ? `<w:rPr>${o.b ? "<w:b/>" : ""}${o.i ? "<w:i/>" : ""}</w:rPr>` : ""}<w:t xml:space="preserve">${x(text)}</w:t></w:r>`;
export const ins = (author: string, ...runs: string[]) =>
  `<w:ins w:id="${Math.floor(Math.random() * 1e6)}" w:author="${x(author)}" w:date="2026-10-02T10:11:12Z">${runs.join("")}</w:ins>`;
export const del = (author: string, text: string) =>
  `<w:del w:id="${Math.floor(Math.random() * 1e6)}" w:author="${x(author)}" w:date="2026-10-03T10:11:12Z"><w:r><w:delText xml:space="preserve">${x(text)}</w:delText></w:r></w:del>`;
export const link = (rid: string, ...runs: string[]) => `<w:hyperlink r:id="${rid}">${runs.join("")}</w:hyperlink>`;
export const cStart = (id: number) => `<w:commentRangeStart w:id="${id}"/>`;
export const cEnd = (id: number) => `<w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r>`;
export const fnRef = (id: number) => `<w:r><w:footnoteReference w:id="${id}"/></w:r>`;
export const img = (rid: string, alt: string) =>
  `<w:r><w:drawing><wp:inline><wp:docPr id="1" name="Picture 1" descr="${x(alt)}"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${rid}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
export const p = (inner: string, style?: string) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${inner}</w:p>`;

export interface CommentSpec {
  id: number;
  author: string;
  date?: string;
  text: string;
  paraId?: string;
}

export interface DocxSpec {
  body: string[];
  comments?: CommentSpec[];
  /** Word-style threading. Omit to get Google-style (replies share the parent's range). */
  threads?: { paraId: string; parent?: string; done?: boolean }[];
  footnotes?: { id: number; text: string; rid?: string }[];
  links?: Record<string, string>;
  footnoteLinks?: Record<string, string>;
  media?: Record<string, { rid: string; bytes: Uint8Array }>;
  core?: { title?: string; creator?: string; lastModifiedBy?: string; description?: string; modified?: string };
  /** people.xml: Word stores commenters' emails here. */
  people?: { author: string; email: string }[];
  appCompany?: string;
  /** Mimic Google Docs' export: no docProps at all, footnotes start at id 0 with no separators. */
  googleStyle?: boolean;
}

export function buildDocx(spec: DocxSpec): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const add = (name: string, text: string) => (files[name] = strToU8(text));

  add(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  );
  add(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  );
  add("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document ${NSALL}><w:body>${spec.body.join("")}<w:sectPr/></w:body></w:document>`);

  const rels = Object.entries(spec.links ?? {}).map(
    ([id, url]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${x(url)}" TargetMode="External"/>`,
  );
  for (const [name, m] of Object.entries(spec.media ?? {})) {
    rels.push(`<Relationship Id="${m.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`);
    files[`word/media/${name}`] = m.bytes;
  }
  add("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`);

  if (spec.comments) {
    add(
      "word/comments.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:comments ${NSALL}>${spec.comments
        .map(
          (c) =>
            `<w:comment w:id="${c.id}" w:author="${x(c.author)}" w:date="${c.date ?? "2026-10-04T09:00:00Z"}" w:initials="${x(c.author.slice(0, 2))}"><w:p${c.paraId ? ` w14:paraId="${c.paraId}"` : ""}>${r(c.text)}</w:p></w:comment>`,
        )
        .join("")}</w:comments>`,
    );
  }
  if (spec.threads) {
    add(
      "word/commentsExtended.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w15:commentsEx ${NSALL}>${spec.threads
        .map((t) => `<w15:commentEx w15:paraId="${t.paraId}"${t.parent ? ` w15:paraIdParent="${t.parent}"` : ""} w15:done="${t.done ? 1 : 0}"/>`)
        .join("")}</w15:commentsEx>`,
    );
  }
  if (spec.footnotes) {
    add(
      "word/footnotes.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:footnotes ${NSALL}>${spec.googleStyle ? "" : `<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>`}${spec.footnotes
        .map((f) => `<w:footnote w:id="${f.id}"><w:p>${f.rid ? link(f.rid, r(f.text)) : r(f.text)}</w:p></w:footnote>`)
        .join("")}</w:footnotes>`,
    );
    const frels = Object.entries(spec.footnoteLinks ?? {}).map(
      ([id, url]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${x(url)}" TargetMode="External"/>`,
    );
    add("word/_rels/footnotes.xml.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${frels.join("")}</Relationships>`);
  }
  if (spec.people) {
    add(
      "word/people.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w15:people ${NSALL}>${spec.people
        .map((pp) => `<w15:person w15:author="${x(pp.author)}"><w15:presenceInfo w15:providerId="Windows Live" w15:userId="${x(pp.email)}"/></w15:person>`)
        .join("")}</w15:people>`,
    );
  }
  if (spec.googleStyle) return zipSync(files);
  const c = spec.core ?? {};
  add(
    "docProps/core.xml",
    `<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(c.title ?? "")}</dc:title><dc:creator>${x(c.creator ?? "")}</dc:creator><cp:lastModifiedBy>${x(c.lastModifiedBy ?? "")}</cp:lastModifiedBy><dc:description>${x(c.description ?? "")}</dc:description><dcterms:created xsi:type="dcterms:W3CDTF">2026-09-01T08:00:00Z</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${c.modified ?? "2026-10-01T08:00:00Z"}</dcterms:modified></cp:coreProperties>`,
  );
  add("docProps/app.xml", `<?xml version="1.0" encoding="UTF-8"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Company>${x(spec.appCompany ?? "")}</Company></Properties>`);
  add("word/settings.xml", `<?xml version="1.0" encoding="UTF-8"?><w:settings ${W}><w:rsids><w:rsidRoot w:val="00A1B2C3"/></w:rsids></w:settings>`);
  return zipSync(files);
}

// ---- tiny images with metadata, for EXIF-stripping tests ----

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const v of b) c = CRC_TABLE[(c ^ v) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(strToU8(type), 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

const ONE_PX_PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

/** A 1×1 PNG carrying `secret` in tEXt and eXIf chunks. */
export function pngWithMetadata(secret: string): Uint8Array {
  const head = ONE_PX_PNG.subarray(0, 33); // signature + IHDR
  const rest = ONE_PX_PNG.subarray(33);
  const text = chunk("tEXt", strToU8(`Comment\0${secret}`));
  const exif = chunk("eXIf", strToU8(`MM\0*${secret}`));
  const out = new Uint8Array(head.length + text.length + exif.length + rest.length);
  out.set(head, 0);
  out.set(text, head.length);
  out.set(exif, head.length + text.length);
  out.set(rest, head.length + text.length + exif.length);
  return out;
}

/** Minimal JPEG-shaped bytes with an EXIF APP1 and a COM segment carrying `secret`. */
export function jpegWithMetadata(secret: string): Uint8Array {
  const seg = (marker: number, payload: Uint8Array) => {
    const len = payload.length + 2;
    return Uint8Array.from([0xff, marker, len >> 8, len & 255, ...payload]);
  };
  return Uint8Array.from([
    0xff, 0xd8,
    ...seg(0xe1, strToU8(`Exif\0\0${secret}`)),
    ...seg(0xfe, strToU8(secret)),
    ...seg(0xdb, new Uint8Array(65)),
    ...seg(0xda, new Uint8Array(10)),
    0x11, 0x22, 0x33,
    0xff, 0xd9,
  ]);
}

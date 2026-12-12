import { describe, expect, it } from "vitest";
import { unzipSync, zipSync, strToU8 } from "fflate";
import { PeopleRegistry, parseDocx } from "../src/parse/docx.js";
import { parseSourcesFile } from "../src/parse/sources-file.js";
import { stripImageMetadata } from "../src/media.js";
import { scanForSecrets } from "../src/scan.js";
import { buildDocx, cEnd, cStart, del, fnRef, ins, jpegWithMetadata, p, pngWithMetadata, r } from "./fixtures/docx-builder.js";
import { parseSample } from "./pipeline.js";

const parse = (bytes: Uint8Array) => parseDocx(bytes, { id: "d", people: new PeopleRegistry() });

describe("parseDocx", () => {
  it("reads headings, emphasis and tracked changes", () => {
    const { draft, suggestedDate } = parse(
      buildDocx({
        body: [p(r("Title"), "Title"), p(r("Plain ") + r("bold", { b: true }) + del("Ed Ink", " gone") + ins("Ed Ink", r(" new")))],
        core: { modified: "2026-11-30T23:59:00Z" },
      }),
    );
    expect(draft.blocks.map((b) => b.kind)).toEqual(["h1", "p"]);
    const spans = draft.blocks[1]!.spans;
    expect(spans.find((s) => s.strong)?.text).toBe("bold");
    expect(spans.find((s) => s.change?.type === "del")?.text).toBe(" gone");
    expect(spans.find((s) => s.change?.type === "ins")).toMatchObject({ text: " new", change: { date: "2026-10-02" } });
    expect(suggestedDate).toBe("2026-11-30");
  });

  it("threads Word-style replies via commentsExtended and marks resolved", () => {
    const { draft } = parse(
      buildDocx({
        body: [p(cStart(1) + r("Anchor") + cEnd(1)), p(cStart(2) + r("Other") + cEnd(2))],
        comments: [
          { id: 1, author: "A B", text: "Root", paraId: "AAAA0001" },
          { id: 2, author: "C D", text: "Reply", paraId: "AAAA0002" },
        ],
        threads: [{ paraId: "AAAA0001", done: true }, { paraId: "AAAA0002", parent: "AAAA0001" }],
      }),
    );
    expect(draft.notes).toHaveLength(1);
    expect(draft.notes[0]).toMatchObject({ body: "Root", resolved: true, replies: [{ body: "Reply" }] });
  });

  it("threads Google-style replies that share the parent's range", () => {
    const proj = parseSample();
    const d = proj.drafts[0]!;
    const lovely = d.notes.find((n) => n.body.startsWith("Lovely"))!;
    expect(lovely.replies.map((x) => x.body)).toContain("Agreed. +editor.person@example.com can you check the source?");
  });

  it("never keeps an email address as a person's name", () => {
    const proj = parseSample();
    expect(proj.people.map((x) => x.name)).toEqual(["Sam Rivera", "Commenter 1", "Jordan Lee"]);
  });

  it("does not read metadata parts: core.xml, app.xml, people.xml, settings", () => {
    const proj = parseSample();
    const all = JSON.stringify(proj, (_k, v) => (v instanceof Uint8Array ? `[${v.length} bytes]` : v));
    for (const s of ["QZXCOREMETA8734", "secret.writer@example.org", "jordan.lee@example.net", "00A1B2C3", "Travis Zane"]) expect(all).not.toContain(s);
  });

  it("rejects files that aren't .docx", () => {
    expect(() => parse(strToU8("not a zip"))).toThrow(/valid .docx/);
    expect(() => parse(zipSync({ "hello.txt": strToU8("x") }))).toThrow(/document.xml/);
  });

  it("reads a field-code hyperlink as a link source", () => {
    const body = [
      `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK "https://example.com/f" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r("field link")}<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`,
    ];
    const { draft } = parse(buildDocx({ body }));
    expect(draft.sources).toEqual([{ id: "d-src-1", kind: "link", title: "field link", url: "https://example.com/f" }]);
    expect(draft.blocks[0]!.spans.map((s) => s.text).join("")).toBe("field link");
  });
});

describe("Google Docs export shape (from a real export, 2026-12-11)", () => {
  // Observed: suggestions become w:ins/w:del with the author's display name; comments carry
  // author + date only (no initials, no email); commentsExtended has one entry per comment with
  // done="0"; footnotes start at id 0 with no separator entries; there is no docProps/ or
  // people.xml at all; the comment reply was NOT in the file.
  const bytes = buildDocx({
    googleStyle: true,
    body: [
      p(
        cStart(0) + r("Okay") + cEnd(0) + r(" I just wrote a") + ins("Travis", r(" beautiful sentence")) + del("Travis", " sentence and deleted ") +
          r("First sentence here. It and replaced") + fnRef(0) + r(" it with this one"),
      ),
    ],
    comments: [{ id: 0, author: "Travis", text: "cool!", paraId: "00000003" }],
    threads: [{ paraId: "00000003" }],
    footnotes: [{ id: 0, text: " Okay footnote!" }],
  });

  it("parses suggestions, the comment and a footnote with id 0", () => {
    const { draft, suggestedDate } = parse(bytes);
    expect(suggestedDate).toBeUndefined();
    expect(draft.notes).toEqual([expect.objectContaining({ body: "cool!", replies: [] })]);
    expect(draft.sources).toEqual([expect.objectContaining({ kind: "footnote", title: "Okay footnote!" })]);
    const spans = draft.blocks[0]!.spans;
    expect(spans.filter((s) => s.change).map((s) => s.change!.type)).toEqual(["ins", "del"]);
  });

  it("cites the sentence a footnote ends, not the whole run", () => {
    const cited = parse(bytes).draft.blocks[0]!.spans.filter((s) => s.sourceIds);
    expect(cited.map((s) => s.text)).toEqual(["It and replaced"]);
  });
});

describe("image metadata", () => {
  it("strips PNG text and EXIF chunks but keeps a decodable image", () => {
    const clean = stripImageMetadata(pngWithMetadata("QZXPNG1"), "image/png");
    expect(scanForSecrets([{ path: "x.png", bytes: clean }], ["QZXPNG1"])).toEqual([]);
    expect([...clean.subarray(1, 4)].map((c) => String.fromCharCode(c)).join("")).toBe("PNG");
    expect(new TextDecoder("latin1").decode(clean)).toContain("IDAT");
  });

  it("strips JPEG APPn (EXIF/XMP) and COM segments", () => {
    const clean = stripImageMetadata(jpegWithMetadata("QZXJPG1"), "image/jpeg");
    expect(scanForSecrets([{ path: "x.jpg", bytes: clean }], ["QZXJPG1"])).toEqual([]);
    expect([clean[0], clean[1], clean[clean.length - 2], clean[clean.length - 1]]).toEqual([0xff, 0xd8, 0xff, 0xd9]);
  });

  it("does not ship SVG or unknown formats", () => {
    expect(stripImageMetadata(strToU8("<svg><title>secret</title></svg>"), "image/svg+xml").length).toBe(0);
  });

  it("the parsed sample's image no longer carries its metadata canary", () => {
    const media = parseSample().drafts[0]!.media;
    expect(media).toHaveLength(1);
    expect(scanForSecrets([{ path: "i.png", bytes: media[0]!.bytes }], ["QZXIMAGEMETA9845"])).toEqual([]);
    void unzipSync;
  });
});

describe("parseSourcesFile", () => {
  it("reads CSV with quotes and commas", () => {
    const s = parseSourcesFile('Title,Author,URL,Note,Passage\n"A, B",Me,https://x.y,"He said ""hi""",some text\n,,,,\n', "s.csv");
    expect(s).toEqual([{ id: "file-src-1", kind: "file", title: "A, B", author: "Me", url: "https://x.y", note: 'He said "hi"', passage: "some text" }]);
  });

  it("reads a Markdown table", () => {
    const s = parseSourcesFile("| title | url | passage |\n|---|---|---|\n| Book | https://b.c | a line |\n", "s.md");
    expect(s).toEqual([{ id: "file-src-1", kind: "file", title: "Book", url: "https://b.c", passage: "a line" }]);
  });

  it("requires a title column", () => {
    expect(() => parseSourcesFile("name,url\nx,y", "s.csv")).toThrow(/title/);
  });
});

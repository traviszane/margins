// Big documents (a whole newsletter in one Doc: tens of thousands of words, large photos,
// hundreds of comments) must go through the pipeline without crashing.
import { describe, expect, it } from "vitest";
import { PeopleRegistry, parseDocx } from "../src/parse/docx.js";
import { applyRedactions } from "../src/redact.js";
import { buildBundle, bundleOutputFiles } from "../src/bundle.js";
import { stripImageMetadata } from "../src/media.js";
import { renderPage } from "../../../apps/viewer/src/render.js";
import { buildDocx, cEnd, cStart, img, p, r, type CommentSpec } from "./fixtures/docx-builder.js";

function bigJpeg(size: number): Uint8Array {
  const b = new Uint8Array(size);
  b.set([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0, 0, 0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0]);
  for (let i = 22; i < size - 2; i++) b[i] = i % 251 === 0xff ? 0 : i % 251;
  b.set([0xff, 0xd9], size - 2);
  return b;
}

const WORDS = "night house radiator notebook sleep quiet window kettle letter morning street coat".split(" ");
const para = (seed: number, n = 100) => Array.from({ length: n }, (_, i) => WORDS[(seed * 7 + i * 3) % WORDS.length]).join(" ") + ".";

function version(v: number): Uint8Array {
  const body: string[] = [];
  const comments: CommentSpec[] = [];
  for (let i = 0; i < 600; i++) {
    if (i % 150 === 0) body.push(p(r(`Essay ${i / 150 + 1}`), "Heading1"));
    if (i % 150 === 5) body.push(p(img("rIdImg", `Photo ${i}`)));
    const text = para(i + (i % 9 === 0 ? v : 0));
    if (i % 2 === 0 && comments.length < 300) {
      const id = comments.length;
      comments.push({ id, author: `Reader ${id % 12}`, text: `Comment ${id}: ${para(id, 12)}` });
      body.push(p(cStart(id) + r(text) + cEnd(id)));
    } else body.push(p(r(text)));
  }
  return buildDocx({ body, comments, media: { "image1.jpeg": { rid: "rIdImg", bytes: bigJpeg(2_500_000) } } });
}

describe("large documents", () => {
  it("strips metadata from a multi-megabyte JPEG without overflowing the stack", () => {
    const out = stripImageMetadata(bigJpeg(6_000_000), "image/jpeg")!;
    expect(out.length).toBeGreaterThan(5_000_000);
  });

  it("parses, redacts, bundles and renders a 60,000-word, 5-version document", () => {
    const people = new PeopleRegistry();
    const drafts = [1, 2, 3, 4, 5].map((v) => parseDocx(version(v), { id: `v${v}`, label: `Version ${v}`, date: `2026-10-0${v}`, people }).draft);
    const redacted = applyRedactions(
      { drafts, people: people.list(), sources: [], about: "" },
      { version: 1, redactions: [], visibility: {} },
      { slug: "newsletter", title: "Newsletter" },
    );
    const bundle = buildBundle(redacted);
    const files = bundleOutputFiles(bundle);
    const html = renderPage(bundle, { css: { href: "/v.css" }, js: { src: "/v.js" }, assetBase: "", home: "/" });
    expect(bundle.stats.wordsKept).toBeGreaterThan(50_000);
    expect(files.length).toBeGreaterThan(1);
    expect(html.length).toBeGreaterThan(100_000);
  }, 120_000);
});

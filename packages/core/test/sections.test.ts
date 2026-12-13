// A Doc with several essays: choosing one must leave no trace of the others anywhere in the output.
import { describe, expect, it } from "vitest";
import { PeopleRegistry, parseDocx } from "../src/parse/docx.js";
import { applyRedactions } from "../src/redact.js";
import { buildBundle, bundleOutputFiles } from "../src/bundle.js";
import { listSections, selectSection } from "../src/sections.js";
import { buildDocx, cEnd, cStart, img, link, p, pngWithMetadata, r } from "./fixtures/docx-builder.js";

const OTHER = {
  text: "OTHERESSAYCANARY sentence about the lighthouse keeper",
  comment: "OTHERCOMMENTCANARY please fix",
  person: "Quentin Otherperson",
  url: "https://other-essay-canary.example/source",
  alt: "OTHERALTCANARY photo",
};

function version(v: number, renamed = false) {
  return buildDocx({
    body: [
      p(r("Intro line before any essay")),
      p(r(renamed && v > 1 ? "Small Hours (final)" : "Small Hours"), "Heading1"),
      p(r(`Night is when the house talks back. Version ${v} of the radiator paragraph about sleep and the kettle.`)),
      p(cStart(1) + r("The notebook by the window keeps the morning.") + cEnd(1)),
      p(r("The Lighthouse"), "Heading1"),
      p(cStart(2) + r(OTHER.text) + cEnd(2)),
      p(link("rIdOther", r("a source"))),
      p(img("rIdImg", OTHER.alt)),
    ],
    comments: [
      { id: 1, author: "Sam Rivera", text: "Nice line." },
      { id: 2, author: OTHER.person, text: OTHER.comment },
    ],
    links: { rIdOther: OTHER.url },
    media: { "image1.png": { rid: "rIdImg", bytes: pngWithMetadata("x") } },
  });
}

function run(renamed = false) {
  const people = new PeopleRegistry();
  const items = [1, 2, 3].map((v) => ({ key: `k${v}`, draft: parseDocx(version(v, renamed), { id: `v${v}`, label: `V${v}`, date: `2026-10-0${v}`, people }).draft }));
  return { items, people: people.list() };
}

describe("choosing one essay in a multi-essay Doc", () => {
  it("lists the essays by their top-level headings", () => {
    expect(listSections(run().items[2]!.draft).map((s) => s.title)).toEqual(["Small Hours", "The Lighthouse"]);
  });

  it("control: the whole Doc does contain the other essay (so the check below can see a leak)", () => {
    const all = run();
    const bundle = buildBundle(applyRedactions({ drafts: all.items.map((x) => x.draft), people: all.people, sources: [], about: "" }, { version: 1, redactions: [], visibility: {} }, { slug: "x", title: "X" }));
    const out = JSON.stringify(bundle) + bundleOutputFiles(bundle).map((f) => new TextDecoder().decode(f.bytes)).join("");
    for (const secret of [OTHER.text, OTHER.comment, OTHER.url, OTHER.alt]) expect(out).toContain(secret);
  });

  it("leaves no trace of the other essays in any output", () => {
    for (const renamed of [false, true]) {
      const all = run(renamed);
      const sel = selectSection(all.items, all.people, renamed ? "Small Hours (final)" : "Small Hours");
      expect(sel.items).toHaveLength(3);
      const redacted = applyRedactions(
        { drafts: sel.items.map((x) => x.draft), people: sel.people, sources: [], about: "" },
        { version: 1, redactions: [], visibility: {} },
        { slug: "small-hours", title: "Small Hours" },
      );
      const bundle = buildBundle(redacted);
      const out = JSON.stringify(bundle) + bundleOutputFiles(bundle).map((f) => new TextDecoder().decode(f.bytes)).join("");
      expect(out).toContain("Night is when the house talks back");
      expect(out).toContain("Nice line.");
      for (const secret of [...Object.values(OTHER), "Otherperson", "Quentin", "Intro line"]) expect(out).not.toContain(secret);
      expect(bundleOutputFiles(bundle).some((f) => f.path.startsWith("media/"))).toBe(false);
    }
  });
});

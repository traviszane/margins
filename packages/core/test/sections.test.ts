// Sections a writer switches off must leave no trace in any output; cuts set aside for them stay safe.
import { describe, expect, it } from "vitest";
import { PeopleRegistry, parseDocx } from "../src/parse/docx.js";
import { applyRedactions, checkRedactions } from "../src/redact.js";
import { buildBundle, bundleOutputFiles } from "../src/bundle.js";
import { OPENING, cutsForKept, docSections, excludeSections } from "../src/sections.js";
import type { Draft, Person, RedactionFile } from "../src/types.js";
import { buildDocx, cEnd, cStart, img, link, p, pngWithMetadata, r } from "./fixtures/docx-builder.js";

const OFF = {
  text: "OFFSECTIONCANARY sentence about the lighthouse keeper",
  comment: "OFFCOMMENTCANARY please fix",
  person: "Quentin Otherperson",
  url: "https://off-section-canary.example/source",
  alt: "OFFALTCANARY photo",
};

function version(v: number) {
  return buildDocx({
    body: [
      p(r("A short note before the first heading.")),
      p(r(v === 3 ? "Small Hours (final)" : "Small Hours"), "Heading1"),
      p(r(`Night is when the house talks back. Version ${v} of the radiator paragraph about sleep and the kettle.`)),
      p(cStart(1) + r("The notebook by the window keeps the morning.") + cEnd(1)),
      p(r("The Lighthouse"), "Heading1"),
      p(cStart(2) + r(OFF.text) + cEnd(2)),
      p(link("rIdOff", r("a source"))),
      p(img("rIdImg", OFF.alt)),
    ],
    comments: [
      { id: 1, author: "Sam Rivera", text: "Nice line." },
      { id: 2, author: OFF.person, text: OFF.comment },
    ],
    links: { rIdOff: OFF.url },
    media: { "image1.png": { rid: "rIdImg", bytes: pngWithMetadata("x") } },
  });
}

function run() {
  const people = new PeopleRegistry();
  const items = [1, 2, 3].map((v) => ({ key: `k${v}`, draft: parseDocx(version(v), { id: `v${v}`, label: `V${v}`, date: `2026-10-0${v}`, people }).draft }));
  return { items, people: people.list() };
}

const NONE: RedactionFile = { version: 1, redactions: [], visibility: {} };
function output(items: { draft: Draft }[], people: Person[], file = NONE) {
  const bundle = buildBundle(applyRedactions({ drafts: items.map((x) => x.draft), people, sources: [], about: "" }, file, { slug: "x", title: "X" }));
  return JSON.stringify(bundle) + bundleOutputFiles(bundle).map((f) => new TextDecoder().decode(f.bytes)).join("");
}

describe("switching sections of a Doc on and off", () => {
  it("lists the opening and each top-level heading, following renamed headings across versions", () => {
    const { list, perDraft } = docSections(run().items.map((x) => x.draft));
    expect(list.map((s) => [s.key, s.title])).toEqual([
      [OPENING, ""],
      ["small hours (final)", "Small Hours (final)"],
      ["the lighthouse", "The Lighthouse"],
    ]);
    expect(perDraft.map((d) => d.map((s) => s.key))).toEqual(Array(3).fill([OPENING, "small hours (final)", "the lighthouse"]));
  });

  it("control: with every section on, the output has the other section (so the check below can see a leak)", () => {
    const all = run();
    const text = output(all.items, all.people);
    for (const secret of [OFF.text, OFF.comment, OFF.url, OFF.alt, '"QO"']) expect(text).toContain(secret);
  });

  it("leaves no trace of switched-off sections in any output", () => {
    const all = run();
    const sel = excludeSections(all.items, all.people, ["the lighthouse", OPENING]);
    expect(sel.items).toHaveLength(3);
    const text = output(sel.items, sel.people);
    expect(text).toContain("Night is when the house talks back");
    expect(text).toContain("Nice line.");
    for (const secret of [...Object.values(OFF), "Otherperson", "Quentin", '"QO"', "before the first heading"]) expect(text).not.toContain(secret);
    expect(sel.people.map((x) => x.name)).toEqual(["Sam Rivera"]);
  });

  it("sets aside cuts whose text is only in switched-off sections, but still blocks cuts that went stale", () => {
    const all = run();
    const sel = excludeSections(all.items, all.people, ["the lighthouse"]);
    const cut = (exact: string) => ({ id: exact, scope: "everywhere" as const, quote: { exact, prefix: "", suffix: "" } });
    const file: RedactionFile = { ...NONE, redactions: [cut("lighthouse keeper"), cut("radiator paragraph"), cut("words that were edited away")] };
    const kept = cutsForKept(file, all.items.map((x) => x.draft), sel.items.map((x) => x.draft));
    expect(kept.redactions.map((x) => x.id)).toEqual(["radiator paragraph", "words that were edited away"]);
    const project = { drafts: sel.items.map((x) => x.draft), people: sel.people, sources: [], about: "" };
    expect(checkRedactions(project, kept, { slug: "x", title: "X" }).length).toBeGreaterThan(0); // the stale cut still blocks
    const ok = { ...kept, redactions: kept.redactions.filter((x) => x.id !== "words that were edited away") };
    const text = output(sel.items, sel.people, ok);
    expect(text).not.toContain("radiator paragraph");
    expect(text).not.toContain("lighthouse keeper");
  });
});

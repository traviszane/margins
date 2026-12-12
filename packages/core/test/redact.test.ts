import { describe, expect, it } from "vitest";
import { PeopleRegistry, parseDocx } from "../src/parse/docx.js";
import { RedactionError, applyRedactions, checkRedactions } from "../src/redact.js";
import { buildBundle } from "../src/bundle.js";
import type { ParsedProject, RedactionFile } from "../src/types.js";
import { buildDocx, cEnd, cStart, del, fnRef, ins, link, p, r } from "./fixtures/docx-builder.js";
import { CANARY, CUT_PARAGRAPH, META, sampleRedactions } from "./fixtures/sample-essay.js";
import { exportSample, parseSample } from "./pipeline.js";

function project(...bodies: string[][]): ParsedProject {
  const people = new PeopleRegistry();
  const drafts = bodies.map(
    (body, i) =>
      parseDocx(
        buildDocx({
          body,
          links: { rL: "https://example.com/only-in-cut", rK: "https://example.com/kept" },
          comments: [
            { id: 1, author: "Ana Pérez", text: "On the cut text." },
            { id: 2, author: "Ana Pérez", text: "On kept text." },
          ],
          footnotes: [{ id: 1, text: "Footnote only in cut." }],
        }),
        { id: `d${i}`, label: `D${i}`, date: `2026-11-0${i + 1}`, people },
      ).draft,
  );
  return { drafts, people: people.list(), sources: [], about: "" };
}

const cut = (exact: string, extra: Partial<RedactionFile> = {}): RedactionFile => ({
  version: 1,
  redactions: [{ id: "x", scope: "everywhere", quote: { exact, prefix: "", suffix: "" } }],
  visibility: {},
  ...extra,
});

const meta = { slug: "t", title: "T" };

describe("stale anchors block export", () => {
  it("throws RedactionError when a cut no longer matches, and nothing is returned", () => {
    const proj = project([p(r("The text changed completely."))]);
    expect(() => applyRedactions(proj, cut("a secret sentence"), meta)).toThrow(RedactionError);
    expect(checkRedactions(proj, cut("a secret sentence"), meta)).toEqual([expect.objectContaining({ kind: "no-match", redactionId: "x" })]);
  });

  it("blocks an ambiguous scoped cut and accepts it once context picks one", () => {
    const proj = project([p(r("The cat sat. The cat ran."))]);
    const scoped = (prefix: string, suffix: string): RedactionFile => ({
      version: 1,
      redactions: [{ id: "s", scope: { draftLabel: "D0" }, quote: { exact: "cat", prefix, suffix } }],
      visibility: {},
    });
    expect(checkRedactions(proj, scoped("", ""), meta)[0]?.kind).toBe("ambiguous");
    const out = buildBundle(applyRedactions(proj, scoped("The ", " ran"), meta));
    expect(out.drafts[0]!.blocks[0]!.spans.map((s) => s.text).join("")).toBe("The cat sat. The ran.");
  });

  it("blocks a scoped cut whose draft is missing", () => {
    const proj = project([p(r("Hello."))]);
    const file: RedactionFile = { version: 1, redactions: [{ id: "s", scope: { draftLabel: "Gone" }, quote: { exact: "Hello", prefix: "", suffix: "" } }], visibility: {} };
    expect(checkRedactions(proj, file, meta)[0]?.kind).toBe("unknown-draft");
  });

  it("blocks a slug that contains cut text", () => {
    const proj = project([p(r("Project Nightjar is secret."))]);
    expect(checkRedactions(proj, cut("Project Nightjar"), { slug: "project-nightjar", title: "x" })[0]?.kind).toBe("slug");
  });
});

describe("re-importing a newer draft keeps redactions", () => {
  it("still finds the cut after surrounding text, quotes and spacing change", () => {
    const file = cut("my brother’s  diagnosis");
    const before = project([p(r("I wrote about my brother's diagnosis and then deleted it."))]);
    const after = project([p(r("Later, I wrote about my brother’s diagnosis, then deleted it entirely."))]);
    for (const proj of [before, after]) {
      const text = JSON.stringify(buildBundle(applyRedactions(proj, file, meta)));
      expect(text).not.toMatch(/diagnosis/);
    }
  });

  it("matches a selection made in the accepted view across a tracked deletion", () => {
    // Accepted view reads "I met Alice"; full view reads "I met old Alice".
    const proj = project([p(r("I met ") + del("Ed", "old ") + r("Alice yesterday."))]);
    const out = JSON.stringify(buildBundle(applyRedactions(proj, cut("met Alice"), meta)));
    expect(out).not.toMatch(/Alice|old/);
  });
});

describe("cut cascades", () => {
  const body = [
    p(cStart(1) + r("Secret ") + link("rL", r("thing")) + fnRef(1) + r(" here.") + cEnd(1)),
    p(cStart(2) + link("rK", r("Kept")) + r(" sentence.") + cEnd(2)),
  ];

  it("removes comments anchored in the cut and sources only cited there; keeps the rest", () => {
    const b = buildBundle(applyRedactions(project(body), cut("Secret thing here."), meta));
    const json = JSON.stringify(b);
    expect(json).not.toContain("On the cut text");
    expect(json).not.toContain("only-in-cut");
    expect(json).not.toContain("Footnote only in cut");
    expect(json).toContain("On kept text");
    expect(b.sources.map((s) => s.url)).toEqual(["https://example.com/kept"]);
    expect(b.drafts[0]!.blocks).toHaveLength(1); // emptied paragraph removed, no gap
  });

  it("drops a comment whose anchor only partly overlaps the cut", () => {
    const b = buildBundle(applyRedactions(project(body), cut("Secret"), meta));
    expect(JSON.stringify(b)).not.toContain("On the cut text");
    expect(b.drafts[0]!.blocks[0]!.spans.map((s) => s.text).join("")).toBe("thing here.");
  });

  it("cuts across paragraph boundaries without merging them", () => {
    const b = buildBundle(applyRedactions(project([p(r("Keep this. Lose this")), p(r("and this. Keep that."))]), cut("Lose this and this."), meta));
    expect(b.drafts[0]!.blocks.map((x) => x.spans.map((s) => s.text).join(""))).toEqual(["Keep this.", "Keep that."]);
  });
});

describe("visibility", () => {
  const body = [p(r("Opening ") + del("Ana Pérez", "deleted words ") + ins("Ana Pérez", r("inserted ")) + cStart(2) + r("text.") + cEnd(2))];

  it("hideAllNotes removes every note", () => {
    const b = buildBundle(applyRedactions(project(body), { version: 1, redactions: [], visibility: { hideAllNotes: true } }, meta));
    expect(b.drafts[0]!.notes).toEqual([]);
    expect(JSON.stringify(b)).not.toContain("noteIds");
    expect(b.stats.notes).toBe(0);
  });

  it("hideDeletedText removes tracked deletions and the floor", () => {
    const b = buildBundle(
      applyRedactions(project(body), { version: 1, redactions: [], visibility: { hideDeletedText: true, floor: ["deleted words"] } }, meta),
    );
    expect(JSON.stringify(b)).not.toContain("deleted words");
    expect(b.floor).toEqual([]);
  });

  it("hiding a person removes their notes and unattributes their edits", () => {
    const b = buildBundle(
      applyRedactions(project(body), { version: 1, redactions: [], visibility: { people: { "Ana Pérez": { hidden: true } } } }, meta),
    );
    expect(b.drafts[0]!.notes).toEqual([]);
    expect(b.people).toEqual([]);
    const changes = b.drafts[0]!.blocks[0]!.spans.filter((s) => s.change);
    expect(changes.length).toBe(2);
    expect(changes.every((s) => !s.change!.personId)).toBe(true);
  });

  it("uses a writer-chosen display name, else initials", () => {
    const named = buildBundle(applyRedactions(project(body), { version: 1, redactions: [], visibility: { people: { "Ana Pérez": { displayName: "My editor" } } } }, meta));
    expect(named.people.map((x) => x.name)).toEqual(["My editor"]);
    const initials = buildBundle(applyRedactions(project(body), { version: 1, redactions: [], visibility: {} }, meta));
    expect(initials.people.map((x) => x.name)).toEqual(["AP"]);
  });

  it("hidden drafts don't count in stats and leave no numbering gap", () => {
    const proj = project([p(r("One two."))], [p(r("Hidden draft text."))], [p(r("One two three."))]);
    const b = buildBundle(applyRedactions(proj, { version: 1, redactions: [], visibility: { hiddenDraftIds: ["d1"] } }, meta));
    expect(b.drafts.map((d) => [d.id, d.label])).toEqual([["d1", "D0"], ["d2", "D2"]]);
    expect(b.stats.drafts).toBe(2);
    expect(JSON.stringify(b)).not.toContain("Hidden draft");
  });
});

describe("emails", () => {
  it("strips email addresses from body text, notes and sources by default", () => {
    const proj = project([p(r("Write to me at someone@example.com or not."))]);
    const b = buildBundle(applyRedactions(proj, { version: 1, redactions: [], visibility: {} }, meta));
    expect(JSON.stringify(b)).not.toContain("@example.com");
    expect(b.drafts[0]!.blocks[0]!.spans[0]!.text).toBe("Write to me at or not.");
  });
});

describe("the sample essay", () => {
  it("drops the file source whose passage was cut, keeps the other", () => {
    const { bundle } = exportSample(sampleRedactions());
    expect(bundle.sources.filter((s) => s.kind === "file").map((s) => s.title)).toEqual(["The Night House"]);
    expect(bundle.sources.find((s) => s.kind === "file")!.note).toBe("Background reading");
  });

  it("computes stats after redaction", () => {
    const { bundle } = exportSample(sampleRedactions());
    expect(bundle.stats).toMatchObject({ drafts: 3, days: 19, notes: 3, sources: 3 });
    expect(bundle.stats.wordsCut).toBe(bundle.stats.wordsWritten - bundle.stats.wordsKept);
    // The cut paragraph's words are not in "words written".
    const unredacted = exportSample({ version: 1, redactions: [], visibility: sampleRedactions().visibility });
    expect(bundle.stats.wordsWritten).toBeLessThan(unredacted.bundle.stats.wordsWritten);
  });

  it("stores identical images once", () => {
    const { files } = exportSample(sampleRedactions());
    expect(files.filter((f) => f.path.startsWith("media/"))).toHaveLength(1);
  });

  it("parses the cut paragraph exactly as the studio will show it", () => {
    const proj = parseSample();
    const text = proj.drafts[0]!.blocks.map((b) => b.spans.map((s) => s.text).join("")).join("\n");
    expect(text).toContain(CUT_PARAGRAPH);
    expect(text).toContain(CANARY.cutBody);
    void META;
  });
});

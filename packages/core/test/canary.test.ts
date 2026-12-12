// REQUIRED: cut content, hidden content and personal data must not appear in any output file,
// in any encoding. See docs/plan.md §5.
import { describe, expect, it } from "vitest";
import { zipSync } from "fflate";
import { scanForSecrets } from "../src/scan.js";
import { CANARY, EMAILS, NAMES, sampleDrafts, sampleRedactions } from "./fixtures/sample-essay.js";
import { NO_REDACTIONS, exportSample } from "./pipeline.js";
import type { OutputFile } from "../src/types.js";

const ALL_CANARIES = Object.values(CANARY);
const SECRETS = [...ALL_CANARIES, ...EMAILS, ...NAMES];

/** Every output shape we ship: loose files, a zip of them. (Step 3 adds HTML, PNG and single-file HTML.) */
function allOutputs(files: OutputFile[]): OutputFile[] {
  const zip = zipSync(Object.fromEntries(files.map((f) => [f.path, f.bytes])));
  return [...files, { path: "bundle.zip", bytes: zip }];
}

describe("canary: redacted export", () => {
  const { files, bundle } = exportSample(sampleRedactions());
  const outputs = allOutputs(files);

  it("contains no canary, email or hidden/full name in any file or encoding", () => {
    const hits = scanForSecrets(outputs, SECRETS);
    expect(hits, JSON.stringify(hits, null, 2)).toEqual([]);
  });

  it("still contains the content that should be public", () => {
    const json = JSON.stringify(bundle);
    expect(json).toContain("noise a house makes");
    expect(json).toContain("Joan Didion");
    expect(json).toContain("the long tick of the radiator");
    expect(bundle.floor.map((f) => f.text)).toContain("the old opening line was too loud");
    expect(bundle.essay.title).toBe("Small Hours");
    expect(bundle.people.map((p) => p.name).sort()).toEqual(["Commenter 1", "SR"]); // email-named commenter is anonymised
  });

  it("leaves no gaps: ids are contiguous and no draft label reveals a hidden draft", () => {
    expect(bundle.drafts.map((d) => d.id)).toEqual(["d1", "d2", "d3"]);
    expect(bundle.drafts.map((d) => d.label)).toEqual(["First draft", "Second draft", "Final"]);
    const noteIds = bundle.drafts.flatMap((d) => d.notes.flatMap((n) => [n.id, ...n.replies.map((r) => r.id)]));
    expect(noteIds).toEqual(noteIds.map((_, i) => `n${i + 1}`));
    expect(bundle.sources.map((s) => s.id)).toEqual(bundle.sources.map((_, i) => `s${i + 1}`));
    for (const d of bundle.drafts) expect(d.blocks.map((b) => b.id)).toEqual(d.blocks.map((_, i) => `${d.id}b${i + 1}`));
    const json = JSON.stringify(bundle);
    expect(json).not.toMatch(/\[redacted\]|█|redact/i);
  });
});

describe("canary: control (proves the scanner works)", () => {
  it("finds every in-document canary when nothing is redacted", () => {
    const { files } = exportSample(NO_REDACTIONS);
    const found = new Set(scanForSecrets(allOutputs(files), SECRETS).map((h) => h.secret));
    // Metadata canaries are never parsed, and full names are always shown as initials, so even an
    // unredacted export can't contain them.
    const neverParsed = [CANARY.coreMeta, CANARY.imageMeta, EMAILS[1]!, ...NAMES];
    for (const c of SECRETS.filter((s) => !neverParsed.includes(s))) expect(found, c).toContain(c);
  });

  it("finds the metadata canaries in the source .docx files", () => {
    const docx = sampleDrafts().map((d) => ({ path: d.name, bytes: d.bytes }));
    const found = new Set(scanForSecrets(docx, [CANARY.coreMeta, CANARY.imageMeta, ...EMAILS]).map((h) => h.secret));
    expect([...found].sort()).toEqual([CANARY.coreMeta, CANARY.imageMeta, ...EMAILS].sort());
  });

  it("catches a secret split across tags, entity-encoded, base64, percent-encoded or zipped", () => {
    const enc = new TextEncoder();
    const s = "QZXSPLITTEST1234";
    const forms: OutputFile[] = [
      { path: "a.html", bytes: enc.encode(`<p>QZX<span class="x">SPLIT</span>TEST1234</p>`) },
      { path: "b.html", bytes: enc.encode(`&#81;ZXSPLITTEST&#x31;234`) },
      { path: "c.txt", bytes: enc.encode(`data:text/plain;base64,${btoa("xx" + s + "yy")}`) },
      { path: "d.txt", bytes: enc.encode(encodeURIComponent("a " + s.split("").join(" "))) },
      { path: "e.zip", bytes: zipSync({ "x.json": enc.encode(JSON.stringify({ t: s })) }) },
      { path: "f.json", bytes: enc.encode(`"\\u0051ZXSPLITTEST1234"`) },
    ];
    const hits = scanForSecrets(forms, [s]);
    expect(hits.map((h) => h.file.split("(")[0]!.split("!")[0]).sort()).toEqual(["a.html", "b.html", "c.txt", "d.txt", "e.zip", "f.json"]);
  });
});

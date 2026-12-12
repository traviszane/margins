// Comment replies come from the Drive comments API (Word exports drop them). They must merge
// onto the right comment, anonymise email-named authors, and be cut like everything else.
import { describe, expect, it } from "vitest";
import { PeopleRegistry, parseDocx } from "../src/parse/docx.js";
import { mergeDriveReplies, type DriveComment } from "../src/parse/drive-comments.js";
import { applyRedactions } from "../src/redact.js";
import { buildBundle, bundleOutputFiles } from "../src/bundle.js";
import { scanForSecrets } from "../src/scan.js";
import { buildDocx, cEnd, cStart, p, r } from "./fixtures/docx-builder.js";

const SECRET = "ZEBRA-REPLY-CANARY-7731";

function setup(comments: DriveComment[]) {
  const bytes = buildDocx({
    googleStyle: true,
    body: [p(cStart(0) + r("The radiator knocks all night.") + cEnd(0) + r(" I can’t sleep."))],
    comments: [{ id: 0, author: "Sam Rivera", text: "Great line.", paraId: "00000003" }],
    threads: [{ paraId: "00000003" }],
  });
  const people = new PeopleRegistry();
  const draft = parseDocx(bytes, { id: "v1", label: "Draft", date: "2026-10-01", people }).draft;
  const names = new Map(people.list().map((x) => [x.id, x.name]));
  const drafts = mergeDriveReplies([draft], comments, people, names);
  return { drafts, people };
}

describe("Drive comment replies", () => {
  const comments: DriveComment[] = [
    { content: "Something else entirely", author: { displayName: "Sam Rivera" }, replies: [{ content: "wrong thread" }] },
    {
      content: "Great line.",
      author: { displayName: "Sam Rivera" },
      resolved: true,
      replies: [
        { content: "Thanks! Keeping it.", author: { displayName: "Alex Moreno" }, createdTime: "2026-10-02T09:00:00Z" },
        { content: `Private aside ${SECRET}`, author: { displayName: "friend@example.com" } },
        { content: "deleted one", deleted: true },
        { content: "" },
      ],
    },
  ];

  it("attaches replies to the matching comment, in order, with day-precision dates", () => {
    const { drafts } = setup(comments);
    const note = drafts[0]!.notes[0]!;
    expect(note.resolved).toBe(true);
    expect(note.replies.map((x) => x.body)).toEqual(["Thanks! Keeping it.", `Private aside ${SECRET}`]);
    expect(note.replies[0]!.date).toBe("2026-10-02");
  });

  it("never keeps an email address as a name", () => {
    const { people } = setup(comments);
    expect(people.list().map((x) => x.name)).toEqual(["Sam Rivera", "Alex Moreno", "Commenter 1"]);
  });

  it("cuts apply to replies: a cut reply leaves no trace in any output", () => {
    const { drafts, people } = setup(comments);
    const redacted = applyRedactions(
      { drafts, people: people.list(), sources: [], about: "" },
      { version: 1, redactions: [{ id: "x", scope: "everywhere", quote: { exact: `Private aside ${SECRET}`, prefix: "", suffix: "" } }], visibility: {} },
      { slug: "t", title: "T" },
    );
    const files = bundleOutputFiles(buildBundle(redacted));
    expect(scanForSecrets(files, [SECRET, "friend@example.com"])).toEqual([]);
    expect(new TextDecoder().decode(files.find((f) => f.path === "process.json")!.bytes)).toContain("Thanks! Keeping it.");
  });

  it("leaves comments alone when Drive has no match", () => {
    const { drafts } = setup([]);
    expect(drafts[0]!.notes[0]!.replies).toEqual([]);
  });
});

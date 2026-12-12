// "Small Hours": a sample essay in four .docx snapshots, seeded with canaries.
// Every canary sits somewhere that redaction (or the parser) must remove.

import { buildDocx, cEnd, cStart, del, fnRef, img, ins, link, p, pngWithMetadata, r } from "./docx-builder.js";
import type { RedactionFile } from "../../src/types.js";

export const CANARY = {
  cutBody: "QZXCUTBODY4471",
  cutDel: "QZXCUTDEL5512",
  cutIns: "QZXCUTINS6623",
  commentOnCut: "QZXCOMMENTONCUT7734",
  replyOnCut: "QZXREPLYONCUT8845",
  commentBody: "QZXCOMMENTBODY9956",
  linkOnlyInCut: "qzxlinkonlyincut1067",
  linkTextInCut: "QZXLINKTEXT1178",
  footnoteOnlyInCut: "QZXFOOTNOTE2178",
  altText: "QZXALTTEXT3289",
  hiddenDraft: "QZXHIDDENDRAFT4390",
  hiddenPerson: "QZXHIDDENPERSON5401",
  fileSourceNote: "QZXFILESOURCE6512",
  fileSourcePassage: "QZXFILEPASSAGE7623",
  coreMeta: "QZXCOREMETA8734",
  imageMeta: "QZXIMAGEMETA9845",
  scoped: "QZXSCOPED1956",
  about: "QZXABOUT2067",
  title: "QZXTITLE3178",
} as const;

export const EMAILS = ["editor.person@example.com", "secret.writer@example.org"];
/** Personal names that must not appear: a hidden person, and full names shown as initials. */
export const NAMES = ["Jordan Lee", "Sam Rivera", "Editor Person"];

const LINKS = {
  rId1: "https://example.com/houses",
  rId9: `https://example.org/${CANARY.linkOnlyInCut}`,
};

/** The paragraph that gets cut, as it reads with deletions shown (the studio's full view). */
export const CUT_PARAGRAPH =
  `I almost wrote about ${CANARY.cutBody} and the summer at ${CANARY.cutDel} near ${CANARY.cutIns} the ${CANARY.linkTextInCut} lake.`;

const cutParagraph = () =>
  p(
    cStart(0) +
      cStart(5) +
      r(`I almost wrote about ${CANARY.cutBody} and the summer `) +
      del("Sam Rivera", `at ${CANARY.cutDel} `) +
      ins("Sam Rivera", r(`near ${CANARY.cutIns} `)) +
      r("the ") +
      link("rId9", r(`${CANARY.linkTextInCut} lake`)) +
      fnRef(1) +
      r(".") +
      cEnd(0) +
      cEnd(5),
  );

const opening = () => p(r("Small Hours"), "Title") + p(r("Most essays begin as a list of things I am not ready to say."));

const houseParagraph = () =>
  p(
    r("Instead I wrote about the ") +
      cStart(1) +
      cStart(2) +
      cStart(4) +
      link("rId1", r("noise a house makes")) +
      cEnd(1) +
      cEnd(2) +
      cEnd(4) +
      r(" at night, ") +
      cStart(3) +
      r("the long tick of the radiator") +
      cEnd(3) +
      r("."),
  );

const comments = () => [
  { id: 0, author: "Sam Rivera", text: `${CANARY.commentOnCut} is too much to share.` },
  { id: 1, author: "Sam Rivera", text: "Lovely line. Keep it." },
  // Google-style reply: same range as comment 1. Author is an email address, body has a +mention.
  { id: 2, author: EMAILS[0]!, text: `Agreed. +${EMAILS[0]} can you check the source?` },
  { id: 3, author: "Jordan Lee", text: `${CANARY.hiddenPerson} — private aside.` },
  { id: 4, author: "Sam Rivera", text: `Mention ${CANARY.commentBody} here?` },
  { id: 5, author: "Jordan Lee", text: `${CANARY.replyOnCut} agreed.` },
];

const footnotes = () => [
  { id: 1, text: `${CANARY.footnoteOnlyInCut}, a private letter.` },
  { id: 2, text: "Joan Didion, On Keeping a Notebook (1966).", rid: "fn1" },
];

const common = (extraBody: string[], date: string) => ({
  comments: comments(),
  footnotes: footnotes(),
  footnoteLinks: { fn1: "https://example.com/didion" },
  links: LINKS,
  media: { "image1.png": { rid: "rIdImg", bytes: pngWithMetadata(CANARY.imageMeta) } },
  core: {
    title: CANARY.coreMeta,
    creator: EMAILS[1]!,
    lastModifiedBy: "Travis Zane",
    description: CANARY.coreMeta,
    modified: `${date}T08:00:00Z`,
  },
  people: [
    { author: "Sam Rivera", email: EMAILS[0]! },
    { author: "Jordan Lee", email: "jordan.lee@example.net" },
  ],
  appCompany: CANARY.coreMeta,
  body: extraBody,
});

export function sampleDrafts(): { name: string; label: string; date: string; id: string; bytes: Uint8Array }[] {
  const d1 = buildDocx(
    common(
      [
        opening(),
        cutParagraph(),
        houseParagraph(),
        p(img("rIdImg", `Photo of ${CANARY.altText} at dusk`)),
        p(r("Everything I keep, I keep for the same reason") + fnRef(2) + r(".")),
      ],
      "2026-10-01",
    ),
  );
  const d2 = buildDocx(
    common(
      [
        opening(),
        p(del("Sam Rivera", "the old opening line was too loud ") + r("Night is when the house talks back.")),
        cutParagraph(),
        houseParagraph(),
        p(img("rIdImg", `Photo of ${CANARY.altText} at dusk`)),
        p(r("Everything I keep, I keep for the same reason") + fnRef(2) + r(", and I keep it badly.")),
      ],
      "2026-10-09",
    ),
  );
  const scraps = buildDocx({
    body: [p(r(`Scraps: ${CANARY.hiddenDraft} and other things I won't use.`))],
    core: { title: CANARY.coreMeta, modified: "2026-10-12T08:00:00Z" },
  });
  const d3 = buildDocx(
    common(
      [
        opening(),
        p(r("Night is when the house talks back.")),
        houseParagraph(),
        p(r(`The ${CANARY.scoped} dog next door barked twice and stopped.`)),
        p(r("Everything I keep, I keep for the same reason") + fnRef(2) + r(", and I keep it badly.")),
      ],
      "2026-10-20",
    ),
  );
  return [
    { name: "Small Hours - draft 1.docx", id: "draft-a", label: "First draft", date: "2026-10-01", bytes: d1 },
    { name: "Small Hours - draft 2.docx", id: "draft-b", label: "Second draft", date: "2026-10-09", bytes: d2 },
    { name: "Small Hours - scraps.docx", id: "scraps", label: "Scraps", date: "2026-10-12", bytes: scraps },
    { name: "Small Hours - final.docx", id: "draft-c", label: "Final", date: "2026-10-20", bytes: d3 },
  ];
}

export const SOURCES_CSV = `title,author,url,note,passage
The Night House,A. Writer,https://example.com/night,"Background reading, ${CANARY.fileSourceNote}",noise a house makes
"${CANARY.fileSourcePassage} memo",,https://example.com/memo,,I almost wrote about ${CANARY.cutBody}
`;

export const ABOUT = `I wrote this over three weeks, mostly after midnight. ${CANARY.about} helped.`;

export const META = { slug: "small-hours", title: `Small Hours ${CANARY.title}`, url: "https://sleepover.life/p/small-hours" };

export function sampleRedactions(): RedactionFile {
  return {
    version: 1,
    redactions: [
      { id: "r1", scope: "everywhere", quote: { exact: CUT_PARAGRAPH, prefix: "", suffix: "" } },
      { id: "r2", scope: "everywhere", quote: { exact: CANARY.commentBody, prefix: "Mention ", suffix: " here?" } },
      { id: "r3", scope: "everywhere", quote: { exact: CANARY.altText, prefix: "Photo of ", suffix: " at dusk" } },
      { id: "r4", scope: "everywhere", quote: { exact: CANARY.fileSourceNote, prefix: "", suffix: "" } },
      { id: "r5", scope: "everywhere", quote: { exact: `${CANARY.about} helped.`, prefix: "", suffix: "" } },
      { id: "r6", scope: { draftLabel: "Final" }, quote: { exact: CANARY.scoped, prefix: "The ", suffix: " dog" } },
      { id: "r7", scope: "everywhere", quote: { exact: CANARY.title, prefix: "Small Hours ", suffix: "" } },
    ],
    visibility: {
      hiddenDraftIds: ["scraps"],
      people: { "Jordan Lee": { hidden: true } },
      floor: ["the old opening line was too loud"],
    },
  };
}

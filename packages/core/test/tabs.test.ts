// A Doc with several tabs: choosing one tab must keep that tab's whole history (even wording that
// was later deleted) and leave no trace of the other tabs anywhere in the output.
import { describe, expect, it } from "vitest";
import { PeopleRegistry, parseDocx } from "../src/parse/docx.js";
import { applyRedactions } from "../src/redact.js";
import { buildBundle, bundleOutputFiles } from "../src/bundle.js";
import { selectTab, selectTabs, splitByTabs, tabsFromDocsApi, type DocTab } from "../src/tabs.js";
import { buildDocx, cEnd, cStart, img, link, p, pngWithMetadata, r } from "./fixtures/docx-builder.js";

const BEFORE = {
  text: "BEFORETABCANARY the old issue about winter markets and the price of oranges",
  comment: "BEFORECOMMENTCANARY tighten this",
  person: "Quentin Otherperson",
};
const AFTER = {
  text: "AFTERTABCANARY private planning notes for the spring tour dates",
  more: "AFTERMORECANARY call the venue about the deposit before Friday",
  url: "https://after-tab-canary.example/source",
  alt: "AFTERALTCANARY photo",
};

const ESSAY_FINAL = [
  "Night is when the house talks back, and I have learned to listen to the radiator.",
  "The notebook by the window keeps the morning for me until I am ready to read it.",
  "In the end the kettle is the only clock I trust before sunrise.",
];

/** Version v of a Doc with three tabs: an old issue, the essay ("Small Hours"), and a notes tab inside it. */
function version(v: number, withTitles: boolean) {
  const title = (t: string) => (withTitles ? [p(r(t), "Title")] : []);
  const essay =
    v === 1
      ? [] // the essay's tab doesn't exist yet
      : v === 2
        ? [
            p(r("Small Hours"), "Heading1"),
            p(r("Night is when the house talks back.")),
            p(r("A paragraph about my grandmother's clock that I later cut completely from the essay.")),
          ]
        : [p(r("Small Hours"), "Heading1"), p(cStart(1) + r(ESSAY_FINAL[0]!) + cEnd(1)), p(r(ESSAY_FINAL[1]!)), p(img("rIdMine", "my window")), p(r(ESSAY_FINAL[2]!))];
  return buildDocx({
    body: [
      ...title("Issue 1"),
      p(r("Winter Markets"), "Heading1"),
      p(cStart(2) + r(BEFORE.text) + cEnd(2)),
      p(r("Thanks for reading. See you next week.")),
      ...(v >= 2 ? [...title("Small Hours"), ...essay] : []),
      ...title("Tour notes"),
      p(r(AFTER.text)),
      p(link("rIdAfter", r(v >= 3 ? AFTER.more : "call the venue"))),
      p(img("rIdAfterImg", AFTER.alt)),
    ],
    comments: [
      { id: 1, author: "Sam Rivera", text: "Nice line." },
      { id: 2, author: BEFORE.person, text: BEFORE.comment },
    ],
    links: { rIdAfter: AFTER.url },
    media: {
      "image1.png": { rid: "rIdAfterImg", bytes: pngWithMetadata("x") },
      "image2.png": { rid: "rIdMine", bytes: pngWithMetadata("y") },
    },
  });
}

/** What Google's Docs API says today (the latest version). */
const TABS: DocTab[] = tabsFromDocsApi({
  tabs: [
    { tabProperties: { tabId: "t.0", title: "Issue 1", index: 0 }, documentTab: { body: { content: [{ paragraph: { elements: [{ textRun: { content: "Winter Markets\n" } }] } }, { paragraph: { elements: [{ textRun: { content: BEFORE.text + "\n" } }] } }, { paragraph: { elements: [{ textRun: { content: "Thanks for reading. See you next week.\n" } }] } }] } } },
    {
      tabProperties: { tabId: "t.essay", title: "Small Hours", index: 1 },
      documentTab: { body: { content: ["Small Hours", ...ESSAY_FINAL].map((t) => ({ paragraph: { elements: [{ textRun: { content: `${t}\n` } }] } })) } },
      childTabs: [
        {
          tabProperties: { tabId: "t.notes", title: "Tour notes", index: 0, nestingLevel: 1 },
          documentTab: { body: { content: [AFTER.text, AFTER.more].map((t) => ({ paragraph: { elements: [{ textRun: { content: `${t}\n` } }] } })) } },
        },
      ],
    },
  ],
});

function run(withTitles: boolean) {
  const people = new PeopleRegistry();
  const items = [1, 2, 3].map((v) => ({ key: `k${v}`, draft: parseDocx(version(v, withTitles), { id: `v${v}`, label: `V${v}`, date: `2026-10-0${v}`, people }).draft }));
  return { items, people: people.list() };
}

const output = (items: { draft: import("../src/types.js").Draft }[], people: import("../src/types.js").Person[]) => {
  const bundle = buildBundle(applyRedactions({ drafts: items.map((x) => x.draft), people, sources: [], about: "" }, { version: 1, redactions: [], visibility: {} }, { slug: "small-hours", title: "Small Hours" }));
  return { bundle, text: JSON.stringify(bundle) + bundleOutputFiles(bundle).map((f) => new TextDecoder().decode(f.bytes)).join("") };
};

describe("choosing one tab of a multi-tab Doc", () => {
  it("lists tabs and tabs inside tabs in Google's order, with their depth", () => {
    expect(TABS.map((t) => [t.title, t.depth])).toEqual([
      ["Issue 1", 0],
      ["Small Hours", 0],
      ["Tour notes", 1],
    ]);
    expect(TABS[1]!.paragraphs).toEqual(["Small Hours", ...ESSAY_FINAL]);
  });

  it("control: the whole Doc does contain the other tabs (so the check below can see a leak)", () => {
    const all = run(false);
    const { text } = output(all.items, all.people);
    for (const secret of [BEFORE.text, BEFORE.comment, AFTER.text, AFTER.more, AFTER.url, AFTER.alt]) expect(text).toContain(secret);
  });

  for (const withTitles of [false, true]) {
    it(`keeps only the chosen tab, its full history, and no trace of other tabs (${withTitles ? "export with" : "export without"} tab titles)`, () => {
      const all = run(withTitles);
      const sel = selectTab(all.items, all.people, TABS, "t.essay");
      // Version 1 predates the tab, so it's skipped.
      expect(sel.items.map((x) => x.key)).toEqual(["k2", "k3"]);
      const { bundle, text } = output(sel.items, sel.people);
      for (const line of ESSAY_FINAL) expect(text).toContain(line);
      expect(text).toContain("grandmother's clock"); // wording deleted before today still counts
      expect(text).toContain("Nice line.");
      expect(bundleOutputFiles(bundle).filter((f) => f.path.startsWith("media/"))).toHaveLength(1);
      for (const secret of [...Object.values(BEFORE), ...Object.values(AFTER), "Otherperson", "Quentin", "Winter Markets", "Thanks for reading", "call the venue"]) expect(text).not.toContain(secret);
      expect(sel.people.map((x) => x.name)).toEqual(["Sam Rivera"]);
    });
  }

  it("can choose a tab inside a tab, or the first tab", () => {
    const all = run(false);
    const notes = selectTab(all.items, all.people, TABS, "t.notes");
    expect(notes.items).toHaveLength(3);
    const n = output(notes.items, notes.people).text;
    expect(n).toContain(AFTER.more);
    expect(n).not.toContain("kettle");
    expect(n).not.toContain("grandmother's clock"); // another tab's deleted wording stays out
    expect(n).not.toContain(BEFORE.text);

    const first = selectTab(all.items, all.people, TABS, "t.0");
    const f = output(first.items, first.people).text;
    expect(f).toContain(BEFORE.text);
    expect(f).not.toContain("kettle");
    expect(f).not.toContain(AFTER.text);
  });

  it("combines several tabs into one project, in tab order, leaving out the rest", () => {
    for (const withTitles of [false, true]) {
      const all = run(withTitles);
      const sel = selectTabs(all.items, all.people, TABS, ["t.notes", "t.0"]);
      expect(sel.items).toHaveLength(3);
      const { text } = output(sel.items, sel.people);
      expect(text).toContain(BEFORE.text);
      expect(text).toContain(AFTER.more);
      expect(text.indexOf(BEFORE.text)).toBeLessThan(text.indexOf(AFTER.text));
      for (const line of ESSAY_FINAL) expect(text).not.toContain(line);
      expect(text).not.toContain("grandmother's clock");
      expect(text).not.toContain("Nice line.");
      expect(sel.people.map((x) => x.name)).toEqual([BEFORE.person]);
    }
  });

  it("finds nothing for a tab the versions don't contain", () => {
    const all = run(false);
    expect(selectTab(all.items, all.people, TABS, "t.missing").items).toEqual([]);
  });

  it("splits a long Doc quickly", () => {
    const k = 40;
    const refs = Array.from({ length: k }, (_, t) => Array.from({ length: 150 }, (_, i) => `tab ${t} paragraph ${i} has some words about subject ${t * 1000 + i}`));
    const texts = refs.flat();
    const t0 = performance.now();
    const runs = splitByTabs(texts, [], refs, 17);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(runs[17]).toMatchObject({ start: 17 * 150, end: 18 * 150 });
  });
});

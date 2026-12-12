// A demo process page, built the same way a writer's would be: four .docx snapshots (made in
// code) → parse → redact → bundle. The private paragraph about the narrator's father is cut
// everywhere, so it — and the editor's comment on it — never reach the page.

import { PeopleRegistry, parseDocx } from "../packages/core/src/parse/docx.js";
import { parseSourcesFile } from "../packages/core/src/parse/sources-file.js";
import { applyRedactions } from "../packages/core/src/redact.js";
import { buildBundle, bundleOutputFiles } from "../packages/core/src/bundle.js";
import type { Bundle, OutputFile, RedactionFile } from "../packages/core/src/types.js";
import { buildDocx, cEnd, cStart, del, fnRef, ins, link, p, r } from "../packages/core/test/fixtures/docx-builder.js";

const EDITOR = "Sam Rivera";
const FRIEND = "Maya Chen";
const WRITER = "Alex Moreno";

const PRIVATE =
  "I also want to write about my father, who worked nights at the hospital for thirty years, and how I never once asked him what the building sounded like at four in the morning.";

const title = () => p(r("Small Hours"), "Title");
const links = { rPipes: "https://en.wikipedia.org/wiki/Radiator_(heating)" };
const footnotes = [{ id: 1, text: "Joan Didion, “On Keeping a Notebook,” in Slouching Towards Bethlehem (1968).", rid: "fnD" }];
const common = { links, footnotes, footnoteLinks: { fnD: "https://en.wikipedia.org/wiki/Slouching_Towards_Bethlehem" } };

function draft1() {
  return buildDocx({
    ...common,
    body: [
      title(),
      p(r("I want to write about not sleeping.")),
      p(r("Our building is old and the heat comes up through iron pipes that bang all night. For years I slept through it. Then my daughter was born and suddenly I could hear everything.")),
      p(r("The fridge. The floorboard by the bathroom. A door closing downstairs, very quietly.")),
      p(r(PRIVATE)),
      p(r("I keep a notebook by the bed now. It reads like a building inspector’s report.")),
    ],
  });
}

function draft2() {
  return buildDocx({
    ...common,
    body: [
      title(),
      p(r("Most essays begin as a list of things I’m not ready to say. This one began with the radiator.")),
      p(
        r("Our building was put up in 1926, and the heat still comes up through ") +
          link("rPipes", r("iron pipes")) +
          r(" that ") +
          del(EDITOR, "bang all night") +
          ins(EDITOR, r("knock like someone who has lost their keys")) +
          r(". For years I slept through it. Then, the winter my daughter was born, I started hearing everything."),
      ),
      p(r("The fridge hums a single low note. The floorboard by the bathroom answers whoever steps on it. ") + cStart(3) + r("A door closes downstairs, very quietly.") + cEnd(3)),
      p(cStart(4) + r(PRIVATE) + cEnd(4)),
      p(r("I keep a notebook by the bed now. Didion said we keep notebooks to remember how it felt to be ourselves.") + fnRef(1) + r(" Mine reads like a building inspector’s report.")),
    ],
    comments: [
      { id: 3, author: FRIEND, text: "I love the door closing quietly. Who is it? Do you ever find out?" },
      { id: 4, author: EDITOR, text: "This feels like a different essay. A good one, but a different one." },
    ],
  });
}

function draft3() {
  return buildDocx({
    ...common,
    body: [
      title(),
      p(r("Most essays begin as a list of things I’m not ready to say. This one began at 3 a.m., with the radiator.")),
      p(
        r("Our building was put up in 1926, and the heat still comes up through ") +
          link("rPipes", r("iron pipes")) +
          r(" that ") +
          cStart(1) +
          cStart(2) +
          r("knock like someone who has lost their keys") +
          cEnd(1) +
          cEnd(2) +
          r(". For years I slept through it. Then, the winter my daughter was born, I started hearing everything."),
      ),
      p(r("Night is when the house talks back. The fridge hums a single low note. The floorboard by the bathroom answers whoever steps on it. Somewhere below us a door closes so gently that it must belong to someone who also doesn’t want to wake anyone.")),
      p(r("I keep a notebook by the bed now, not to write in exactly, but to have somewhere to put the sounds. Joan Didion said we keep notebooks to remember how it felt to be ourselves.") + fnRef(1) + r(" Mine reads like a building inspector’s report written by an insomniac.")),
      p(cStart(5) + r("The small hours aren’t empty after all. ") + cEnd(5) + del(WRITER, "I think I’m a better listener now, which is a nice way of saying I’m tired.")),
    ],
    comments: [
      { id: 1, author: EDITOR, text: "This is the line. Build the whole piece around this sound." },
      { id: 2, author: WRITER, text: "Agreed. Moving the radiator up to the first paragraph." },
      { id: 5, author: EDITOR, text: "Ending is close. What did the nights teach you? Say it plainly." },
    ],
  });
}

function draft4() {
  return buildDocx({
    ...common,
    body: [
      title(),
      p(r("Most essays begin as a list of things I’m not ready to say. This one began at 3 a.m., with the radiator.")),
      p(
        r("Our building was put up in 1926, and the heat still comes up through ") +
          link("rPipes", r("iron pipes")) +
          r(" that knock like someone who has lost their keys. For years I slept through it. Then, the winter my daughter was born, I started hearing everything."),
      ),
      p(r("Night is when the house talks back. The fridge hums a single low note. The floorboard by the bathroom answers whoever steps on it. Somewhere below us a door closes so gently that it must belong to someone who also doesn’t want to wake anyone.")),
      p(r("I began keeping a notebook by the bed, not to write in exactly, but to have somewhere to put the sounds. Joan Didion said we keep notebooks to remember how it felt to be ourselves.") + fnRef(1) + r(" Mine reads like a building inspector’s report written by an insomniac.")),
      p(r("What I learned, mostly, is that the small hours aren’t empty. They are full of other people’s lives, kept low out of courtesy. The radiator is just the only one that never learned to whisper.")),
    ],
  });
}

const SOURCES = `title,author,url,note,passage
The Soundscape: Our Sonic Environment and the Tuning of the World,R. Murray Schafer,https://en.wikipedia.org/wiki/R._Murray_Schafer,Where I got the idea of listening to a place as if it were a piece of music.,Night is when the house talks back.
`;

export const DEMO_REDACTIONS: RedactionFile = {
  version: 1,
  redactions: [{ id: "father", scope: "everywhere", quote: { exact: PRIVATE, prefix: "", suffix: "" } }],
  visibility: {
    people: { [WRITER]: { displayName: "Alex (the writer)" }, [EDITOR]: { displayName: "Sam, editor" } },
    floor: ["I think I’m a better listener now, which is a nice way of saying I’m tired."],
  },
};

export const DEMO_PRIVATE_TEXT = [PRIVATE, "This feels like a different essay"];

export const DEMO_SOURCES_CSV = SOURCES;
export const DEMO_ABOUT =
  "I wrote this over a month of bad sleep. Most of the work was cutting: the first draft tried to be about three things at once, and Sam kept asking which one I meant.";

/** The demo's four snapshots as .docx bytes (also used by the studio's "Try the demo"). */
export function demoSnapshots(): { id: string; label: string; date: string; bytes: Uint8Array }[] {
  return [
    { id: "v1", label: "First draft", date: "2026-10-03", bytes: draft1() },
    { id: "v2", label: "With Sam’s edits", date: "2026-10-11", bytes: draft2() },
    { id: "v3", label: "Restructured", date: "2026-10-19", bytes: draft3() },
    { id: "v4", label: "Published", date: "2026-11-02", bytes: draft4() },
  ];
}

export function demoBundle(): { bundle: Bundle; files: OutputFile[] } {
  const people = new PeopleRegistry();
  const snaps = demoSnapshots();
  const drafts = snaps.map((s) => parseDocx(s.bytes, { id: s.id, label: s.label, date: s.date, people }).draft);
  const project = { drafts, people: people.list(), sources: parseSourcesFile(SOURCES, "sources.csv"), about: DEMO_ABOUT };
  const redacted = applyRedactions(project, DEMO_REDACTIONS, {
    slug: "demo",
    title: "Small Hours",
    description: "A demo of Margins: four drafts of a short essay, with an editor’s notes, sources and what got cut.",
  });
  const bundle = buildBundle(redacted);
  return { bundle, files: bundleOutputFiles(bundle) };
}

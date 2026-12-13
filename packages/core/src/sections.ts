// Sections: the parts of a Doc (or of the chosen tabs) under its top-level headings. The writer can
// switch any section off; switched-off sections are dropped here, before redaction, so they never
// reach any output: their text, notes, sources, images and the people who only appear there.
// trimDraft() and peopleIn() are also used by tabs.ts for the chosen tabs.

import { blockText, similarity } from "./history.js";
import type { Block, Draft, Note, Person, RedactionFile } from "./types.js";

/** Key of the text before the first top-level heading. */
export const OPENING = "#opening";

export interface DocSection {
  /** Stable across versions: the heading as it reads in the newest version that has it. */
  key: string;
  title: string;
  /** False when only older versions have it (deleted or rewritten beyond recognition since). */
  inLatest: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const accepted = (b: Block) => b.spans.filter((s) => s.change?.type !== "del").map((s) => s.text).join("").trim();

/** Top-level split of one draft: at the highest heading level used at least twice. */
function splitDraft(d: Draft): { title: string; opening: boolean; start: number; end: number }[] {
  for (const kind of ["h1", "h2"] as const) {
    const starts = d.blocks.flatMap((b, i) => (b.kind === kind && accepted(b) ? [i] : []));
    if (starts.length < 2) continue;
    const out = starts.map((start, k) => ({ title: accepted(d.blocks[start]!), opening: false, start, end: starts[k + 1] ?? d.blocks.length }));
    if (starts[0]! > 0 && d.blocks.slice(0, starts[0]).some((b) => b.kind === "image" || blockText(b, "full").trim())) out.unshift({ title: "", opening: true, start: 0, end: starts[0]! });
    return out;
  }
  return [];
}

/**
 * Sections of every draft (oldest first), each tagged with a key that follows it across versions:
 * the same heading, or else the most similar text, in a newer version.
 */
export function docSections(drafts: readonly Draft[]): { list: DocSection[]; perDraft: { key: string; start: number; end: number }[][] } {
  const list: DocSection[] = [];
  const known = new Map<string, string>(); // key -> latest text
  const byTitle = new Map<string, string>(); // norm(title) -> key
  const perDraft: { key: string; start: number; end: number }[][] = drafts.map(() => []);
  for (let i = drafts.length - 1; i >= 0; i--) {
    const d = drafts[i]!;
    const used = new Set<string>();
    for (const sec of splitDraft(d)) {
      const text = d.blocks.slice(sec.start, sec.end).map((b) => blockText(b, "full")).join("\n");
      let key = sec.opening ? OPENING : byTitle.get(norm(sec.title));
      if (key && used.has(key)) key = undefined;
      if (!key) {
        let best = 0;
        for (const [k, t] of known) {
          if (used.has(k) || k === OPENING) continue;
          const score = similarity(text, t);
          if (score >= 0.5 && score > best) [best, key] = [score, k];
        }
      }
      if (!key) {
        key = sec.opening ? OPENING : norm(sec.title) || "#untitled";
        let n = 2;
        while (list.some((x) => x.key === key)) key = `${norm(sec.title)}#${n++}`;
        list.push({ key, title: sec.opening ? "" : sec.title, inLatest: i === drafts.length - 1 });
      }
      if (key === OPENING && !list.some((x) => x.key === OPENING)) list.push({ key, title: "", inLatest: i === drafts.length - 1 });
      used.add(key);
      known.set(key, text);
      if (!sec.opening) byTitle.set(norm(sec.title), key);
      perDraft[i]!.push({ key, start: sec.start, end: sec.end });
    }
  }
  // Reading order: the newest version's order, then sections only older versions have.
  return { list: [...list.filter((x) => x.inLatest), ...list.filter((x) => !x.inLatest)], perDraft };
}

/** Drops the switched-off sections from every draft. Drafts left empty are dropped. */
export function excludeSections<T extends { draft: Draft }>(items: readonly T[], people: readonly Person[], off: readonly string[]): { items: T[]; people: Person[] } {
  if (!off.length) return { items: [...items], people: [...people] };
  const { perDraft } = docSections(items.map((x) => x.draft));
  const offSet = new Set(off);
  const kept: T[] = [];
  items.forEach((item, i) => {
    const secs = perDraft[i]!;
    if (!secs.length) return void kept.push(item);
    const blocks = secs.filter((s) => !offSet.has(s.key)).flatMap((s) => item.draft.blocks.slice(s.start, s.end));
    if (blocks.length) kept.push({ ...item, draft: trimDraft(item.draft, blocks) });
  });
  return { items: kept, people: peopleIn(kept, people) };
}

/** Every piece of writer text in a draft, for checking where a cut's quote still appears. */
function draftStrings(d: Draft): string[] {
  const out: string[] = [];
  const note = (n: Note) => {
    out.push(n.body);
    n.replies.forEach(note);
  };
  for (const b of d.blocks) {
    out.push(blockText(b, "full"));
    if (b.image) out.push(b.image.alt);
  }
  d.notes.forEach(note);
  for (const s of d.sources) out.push(s.title, s.author ?? "", s.url ?? "", s.note ?? "", s.passage ?? "");
  return out;
}

/**
 * Cuts whose text now sits only in switched-off sections or tabs have nothing left to cut, so
 * they're set aside instead of blocking the page as stale. A cut whose text appears nowhere at all
 * (it was edited since) still blocks, as always.
 */
export function cutsForKept(file: RedactionFile, whole: readonly Draft[], kept: readonly Draft[], keptExtra: readonly string[] = []): RedactionFile {
  const keptText = [...kept.flatMap(draftStrings), ...keptExtra].join("\u0000");
  const wholeText = whole.flatMap(draftStrings).join("\u0000");
  const redactions = file.redactions.filter((r) => keptText.includes(r.quote.exact) || !wholeText.includes(r.quote.exact));
  return redactions.length === file.redactions.length ? file : { ...file, redactions };
}

export function peopleIn(kept: readonly { draft: Draft }[], people: readonly Person[]): Person[] {
  const used = new Set<string>();
  const noteWho = (n: Note) => {
    if (n.personId) used.add(n.personId);
    n.replies.forEach(noteWho);
  };
  for (const { draft } of kept) {
    for (const b of draft.blocks) for (const s of b.spans) if (s.change?.personId) used.add(s.change.personId);
    draft.notes.forEach(noteWho);
  }
  return people.filter((p) => used.has(p.id));
}

/** Keeps only `blocks` and the notes, sources and media they use. */
export function trimDraft(d: Draft, blocks: Block[]): Draft {
  const notes = new Set<string>();
  const sources = new Set<string>();
  const media = new Set<string>();
  for (const b of blocks) {
    if (b.image) media.add(b.image.mediaId);
    for (const s of b.spans) {
      s.noteIds?.forEach((x) => notes.add(x));
      s.sourceIds?.forEach((x) => sources.add(x));
    }
  }
  return {
    ...d,
    blocks,
    notes: d.notes.filter((n) => notes.has(n.id)),
    sources: d.sources.filter((s) => sources.has(s.id)),
    media: d.media.filter((m) => media.has(m.id)),
  };
}

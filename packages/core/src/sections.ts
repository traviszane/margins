// One Doc (or one tab), several essays: a newsletter Doc often holds every issue under its own
// top-level heading. The studio finds the essays by their headings and lets the writer pick one.
// Tabs are chosen earlier, by tabs.ts. Everything outside the chosen essay is dropped here,
// before redaction, so it never reaches any output: its text, notes, sources, images and the
// people who only appear there.

import { blockText, similarity } from "./history.js";
import type { Block, Draft, Note, Person } from "./types.js";

export interface Section {
  title: string;
  /** Index of the heading block in draft.blocks. */
  start: number;
  /** One past the last block of the section. */
  end: number;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const accepted = (b: Block) => b.spans.filter((s) => s.change?.type !== "del").map((s) => s.text).join("").trim();

/** Top-level sections: split at the highest heading level used at least twice. */
export function listSections(draft: Draft): Section[] {
  for (const kind of ["h1", "h2"] as const) {
    const starts = draft.blocks.flatMap((b, i) => (b.kind === kind && accepted(b) ? [i] : []));
    if (starts.length < 2) continue;
    return starts.map((start, k) => ({ title: accepted(draft.blocks[start]!), start, end: starts[k + 1] ?? draft.blocks.length }));
  }
  return [];
}

const sectionText = (d: Draft, s: Section) => d.blocks.slice(s.start, s.end).map((b) => blockText(b)).join("\n");

/**
 * Keeps only the section titled `title` in every draft. A draft finds it by the same heading, or
 * else by the most similar section (headings get renamed between drafts). Drafts without it are
 * dropped. People are kept only if they appear in what's left.
 */
export function selectSection<T extends { draft: Draft }>(items: readonly T[], people: readonly Person[], title: string): { items: T[]; people: Person[] } {
  const latest = [...items].reverse().find((x) => listSections(x.draft).some((s) => norm(s.title) === norm(title)));
  if (!latest) return { items: [], people: [] };
  const target = listSections(latest.draft).find((s) => norm(s.title) === norm(title))!;
  const targetText = sectionText(latest.draft, target);

  const kept: T[] = [];
  for (const item of items) {
    const secs = listSections(item.draft);
    let sec = secs.find((s) => norm(s.title) === norm(title));
    if (!sec) {
      let best = 0;
      for (const s of secs) {
        const score = similarity(sectionText(item.draft, s), targetText);
        if (score >= 0.5 && score > best) [best, sec] = [score, s];
      }
    }
    if (!sec) continue;
    kept.push({ ...item, draft: trimDraft(item.draft, item.draft.blocks.slice(sec.start, sec.end)) });
  }

  return { items: kept, people: peopleIn(kept, people) };
}

/** The people who still appear (as an editor or in a note) in what's left. */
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

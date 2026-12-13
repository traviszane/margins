// Helpers for keeping one part of a Doc (tabs.ts uses them for the chosen tab): trimDraft() keeps
// only the notes, sources and images the kept paragraphs use, and peopleIn() keeps only the people
// who appear in what's left. This runs before redaction, so nothing outside reaches any output.

import type { Block, Draft, Note, Person } from "./types.js";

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

// Paragraph history: for each paragraph of a draft, its earlier versions in previous drafts.
// Works on the public Bundle only (already redacted).

import type { Block, Bundle } from "./types.js";

type BundleDraft = Bundle["drafts"][number];

export function blockText(b: Block, view: "accepted" | "full" = "accepted"): string {
  return b.spans
    .filter((s) => view === "full" || s.change?.type !== "del")
    .map((s) => s.text)
    .join("");
}

const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []);

/** Dice similarity of word sets, 0..1. */
export function similarity(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (!A.size && !B.size) return 1;
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return (2 * common) / (A.size + B.size);
}

export interface Version {
  draftId: string;
  blockId: string;
  text: string;
}

/**
 * For every text block of `drafts[target]`, walk backwards through earlier drafts, following the
 * most similar block each time (similarity ≥ threshold). Returns distinct versions, oldest first,
 * ending with the block itself.
 */
export function paragraphHistory(drafts: readonly BundleDraft[], target = drafts.length - 1, threshold = 0.4): Map<string, Version[]> {
  const out = new Map<string, Version[]>();
  const draft = drafts[target];
  if (!draft) return out;

  // Per earlier draft: exact-text lookup and a word → blocks index, so each paragraph is compared
  // only with paragraphs that share words with it (fast on long documents).
  interface Entry { b: Block; text: string; words: Set<string> }
  const index = drafts.map((d) => {
    const entries: Entry[] = d.blocks.filter((b) => b.kind !== "image").map((b) => ({ b, text: blockText(b), words: words(blockText(b)) }));
    const exact = new Map<string, Entry>();
    const byWord = new Map<string, number[]>();
    entries.forEach((e, k) => {
      if (!exact.has(e.text)) exact.set(e.text, e);
      for (const w of e.words) (byWord.get(w) ?? byWord.set(w, []).get(w)!).push(k);
    });
    return { entries, exact, byWord };
  });

  const bestIn = (i: number, text: string): Entry | undefined => {
    const ix = index[i]!;
    const same = ix.exact.get(text);
    if (same) return same;
    const W = words(text);
    const common = new Map<number, number>();
    for (const w of W) for (const k of ix.byWord.get(w) ?? []) common.set(k, (common.get(k) ?? 0) + 1);
    let best: { e: Entry; score: number } | undefined;
    for (const [k, c] of common) {
      const e = ix.entries[k]!;
      const score = (2 * c) / (W.size + e.words.size);
      if (score >= threshold && (!best || score > best.score)) best = { e, score };
    }
    if (!best && !W.size) return ix.entries.find((e) => !e.words.size);
    return best?.e;
  };

  for (const block of draft.blocks) {
    if (block.kind === "image") continue;
    const chain: Version[] = [{ draftId: draft.id, blockId: block.id, text: blockText(block) }];
    let current = chain[0]!.text;
    for (let i = target - 1; i >= 0; i--) {
      const found = bestIn(i, current);
      if (!found) break;
      const v = { draftId: drafts[i]!.id, blockId: found.b.id, text: found.text };
      if (found.text !== chain[0]!.text) chain.unshift(v);
      else chain[0] = v; // same wording, earlier draft: record where it first appeared
      current = found.text;
    }
    out.set(block.id, chain);
  }
  return out;
}

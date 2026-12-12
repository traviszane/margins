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
  for (const block of draft.blocks) {
    if (block.kind === "image") continue;
    const chain: Version[] = [{ draftId: draft.id, blockId: block.id, text: blockText(block) }];
    let current = chain[0]!.text;
    for (let i = target - 1; i >= 0; i--) {
      let best: { b: Block; score: number } | undefined;
      for (const b of drafts[i]!.blocks) {
        if (b.kind === "image") continue;
        const score = similarity(current, blockText(b));
        if (score >= threshold && (!best || score > best.score)) best = { b, score };
      }
      if (!best) break;
      const text = blockText(best.b);
      const v = { draftId: drafts[i]!.id, blockId: best.b.id, text };
      if (text !== chain[0]!.text) chain.unshift(v);
      else chain[0] = v; // same wording, earlier draft: record where it first appeared
      current = text;
    }
    out.set(block.id, chain);
  }
  return out;
}

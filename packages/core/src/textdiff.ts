// Word diff that stays fast on long documents (a whole newsletter in one Doc). A plain word diff
// over the full text gets very slow when there are many small edits spread through it, so:
// 1. diff the paragraphs as units (unchanged paragraphs match instantly), then
// 2. word-diff only the runs of paragraphs that changed.
// Output has the same shape as jsdiff's diffWordsWithSpace.

import { diffArrays, diffWordsWithSpace } from "diff";

export interface Change {
  value: string;
  added?: boolean;
  removed?: boolean;
}

/** Splits text into paragraphs, keeping each paragraph's trailing line breaks with it. */
const paras = (s: string) => s.match(/[^\n]+\n*|\n+/g) ?? [];

/** A word diff of one changed region; gives up gracefully on pathological input. */
function wordsOf(a: string, b: string): Change[] {
  const out = diffWordsWithSpace(a, b, { timeout: 1500 }) as Change[] | undefined;
  if (out) return out;
  return [...(a ? [{ value: a, removed: true }] : []), ...(b ? [{ value: b, added: true }] : [])];
}

export function wordDiffParts(a: string, b: string): Change[] {
  const out: Change[] = [];
  const push = (c: Change) => {
    if (!c.value) return;
    const last = out[out.length - 1];
    if (last && !!last.added === !!c.added && !!last.removed === !!c.removed) last.value += c.value;
    else out.push({ ...c });
  };
  let removed = "";
  let added = "";
  const flush = () => {
    if (removed || added) for (const c of wordsOf(removed, added)) push(c);
    removed = added = "";
  };
  for (const part of diffArrays(paras(a), paras(b))) {
    const text = part.value.join("");
    if (part.removed) removed += text;
    else if (part.added) added += text;
    else {
      flush();
      push({ value: text });
    }
  }
  flush();
  return out;
}

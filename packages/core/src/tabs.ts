// One Doc, several tabs: Google Docs can hold many tabs (and tabs inside tabs), and a newsletter
// Doc often keeps one issue per tab. Google's Docs API lists the tabs with their current text,
// but a past version only comes as one Word export with every tab in it, one after another in
// tab order. So for each version Margins finds where the chosen tab starts and ends, and drops
// everything else here, before redaction, so it never reaches any output.
//
// How a version is split: every paragraph is scored against each tab's text (shared 3-word runs,
// weighted toward runs only one tab has), then the paragraphs are cut into consecutive runs, one
// per tab in order, so that the total score is highest. A paragraph equal to a tab's title counts
// strongly for that tab. Versions are split newest first, and each older version is compared with
// the split of the next newer one as well as with the Doc today, so text that was rewritten or
// deleted along the way still lands in the right tab. A paragraph that matches nothing stays with
// the tab it follows (a tab only starts at its title or its own text), so when in doubt another
// tab's old text is left out rather than let in; the writer still reviews every draft.

import { blockText } from "./history.js";
import { peopleIn, trimDraft } from "./sections.js";
import type { Draft, Person } from "./types.js";

export interface DocTab {
  id: string;
  title: string;
  /** 0 for a top-level tab, 1 for a tab inside it, and so on. */
  depth: number;
  /** The tab's paragraphs as the Doc has them now. */
  paragraphs: string[];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Tabs of a Docs API `documents.get?includeTabsContent=true` response, in the order Google exports them. */
export function tabsFromDocsApi(doc: any): DocTab[] {
  const out: DocTab[] = [];
  const walk = (tabs: any[] | undefined, depth: number) => {
    for (const t of tabs ?? []) {
      const p = t?.tabProperties ?? {};
      out.push({ id: String(p.tabId ?? ""), title: String(p.title ?? "").trim(), depth: typeof p.nestingLevel === "number" ? p.nestingLevel : depth, paragraphs: paragraphsOf(t?.documentTab?.body?.content) });
      walk(t?.childTabs, depth + 1);
    }
  };
  walk(doc?.tabs, 0);
  return out.filter((t) => t.id);
}

function paragraphsOf(content: any[] | undefined): string[] {
  const out: string[] = [];
  for (const el of content ?? []) {
    if (el?.paragraph) {
      const text = (el.paragraph.elements ?? []).map((e: any) => e?.textRun?.content ?? "").join("").replace(/\s+/g, " ").trim();
      if (text) out.push(text);
    }
    for (const row of el?.table?.tableRows ?? []) for (const cell of row?.tableCells ?? []) out.push(...paragraphsOf(cell?.content));
  }
  return out;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const wordList = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];

/** 3-word runs of one paragraph; a paragraph of one or two words is a single run. */
function shingles(text: string): string[] {
  const w = wordList(text);
  if (!w.length) return [];
  if (w.length < 3) return [`~${w.join(" ")}`];
  const out = new Set<string>();
  for (let i = 0; i + 3 <= w.length; i++) out.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
  return [...out];
}

const TITLE_BONUS = 3;

/**
 * Splits `texts` (one version's paragraphs, in order) into one run per tab, in tab order.
 * `refs[t]` holds paragraphs known to belong to tab t. Returns [start, end) of every tab and how
 * well its paragraphs matched (0 when nothing did). Unmatched paragraphs stay with the tab before them.
 */
export function splitByTabs(texts: readonly string[], titles: readonly string[], refs: readonly (readonly string[])[], target: number | readonly number[]): { start: number; end: number; score: number }[] {
  const k = refs.length;
  const n = texts.length;
  const owners = new Map<string, Set<number>>();
  refs.forEach((paras, t) => {
    for (const para of paras) for (const s of shingles(para)) (owners.get(s) ?? owners.set(s, new Set()).get(s)!).add(t);
  });
  const titleOf = new Map<string, number[]>();
  titles.forEach((title, t) => {
    if (norm(title)) (titleOf.get(norm(title)) ?? titleOf.set(norm(title), []).get(norm(title))!).push(t);
  });

  // score[j * k + t]: how much paragraph j looks like tab t.
  const score = new Float64Array(n * k);
  texts.forEach((text, j) => {
    const sh = shingles(text);
    for (const s of sh) {
      const o = owners.get(s);
      if (o) for (const t of o) score[j * k + t] = score[j * k + t]! + 1 / (o.size * sh.length);
    }
    for (const t of titleOf.get(norm(text)) ?? []) score[j * k + t] = score[j * k + t]! + TITLE_BONUS;
  });
  void target; // kept for callers; unmatched paragraphs now always stay with the tab they follow
  const sc = (j: number, t: number) => score[j * k + t]!;

  // f[t][j]: best total with paragraphs 0..j-1 given to tabs 0..t, in order.
  const W = n + 1;
  const f = new Float64Array(k * W);
  const ext = new Uint8Array(k * W); // 1: paragraph j-1 belongs to tab t
  for (let t = 0; t < k; t++) {
    for (let j = 0; j <= n; j++) {
      const stay = j > 0 ? f[t * W + j - 1]! + sc(j - 1, t) : -Infinity;
      const before = t > 0 ? f[(t - 1) * W + j]! : j === 0 ? 0 : -Infinity;
      if (stay > before) {
        f[t * W + j] = stay;
        ext[t * W + j] = 1;
      } else f[t * W + j] = before;
    }
  }
  const runs = Array.from({ length: k }, () => ({ start: 0, end: 0, score: 0 }));
  let t = k - 1;
  let j = n;
  while (t >= 0) {
    const end = j;
    while (j > 0 && ext[t * W + j]) j--;
    runs[t] = { start: j, end, score: 0 };
    for (let i = j; i < end; i++) runs[t]!.score += score[i * k + t]!;
    t--;
  }
  return runs;
}

/** Keeps only the tab `tabId` in every draft. See selectTabs(). */
export function selectTab<T extends { draft: Draft }>(items: readonly T[], people: readonly Person[], tabs: readonly DocTab[], tabId: string): { items: T[]; people: Person[] } {
  return selectTabs(items, people, tabs, [tabId]);
}

/**
 * Keeps only the chosen tabs in every draft (oldest first, as the studio holds them), in tab
 * order, as one essay. Drafts that have none of them yet are dropped. People are kept only if
 * they appear in what's left.
 */
export function selectTabs<T extends { draft: Draft }>(items: readonly T[], people: readonly Person[], tabs: readonly DocTab[], tabIds: readonly string[]): { items: T[]; people: Person[] } {
  const chosen = tabs.flatMap((t, i) => (tabIds.includes(t.id) ? [i] : []));
  if (!chosen.length) return { items: [], people: [] };
  const titles = tabs.map((t) => t.title);
  const kept: T[] = [];
  let refs: string[][] = tabs.map((t) => [...t.paragraphs]);
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    const blocks = item.draft.blocks;
    const texts = blocks.map((b) => (b.kind === "image" ? "" : blockText(b, "full")));
    const runs = splitByTabs(texts, titles, refs, chosen);
    const keep = chosen.flatMap((t) => {
      const { start, end, score } = runs[t]!;
      return end > start && score >= 0.5 ? blocks.slice(start, end) : [];
    });
    if (keep.length) kept.unshift({ ...item, draft: trimDraft(item.draft, keep) });
    // The next older version is compared with this one's split as well as with the Doc today.
    refs = tabs.map((tab, t) => [...tab.paragraphs, ...(runs[t]!.score >= 0.5 ? texts.slice(runs[t]!.start, runs[t]!.end) : [])]);
  }
  return { items: kept, people: peopleIn(kept, people) };
}

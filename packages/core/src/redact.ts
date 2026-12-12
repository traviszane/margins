// applyRedactions(): the first step after parsing, and the only code that reads the original text.
// Everything downstream (diffs, stats, timeline, bundle, images, metadata) takes the
// RedactedProject it returns.
//
// Rules (see docs/plan.md §4):
// - A cut removes characters and re-joins the text. No markers, no gaps.
// - "everywhere" cuts remove every occurrence in every draft, note, reply, source, alt text,
//   person name, label, the about note and the essay's title/description.
// - A note whose anchor overlaps a cut is removed with its replies.
// - A citation (link or footnote) whose text overlaps a cut is dropped; a source left with no
//   citation in any visible draft is removed.
// - Any redaction that no longer matches → RedactionError. Nothing is exported.

import type {
  Block,
  Draft,
  EssayMeta,
  Note,
  ParsedProject,
  Person,
  RedactedProject,
  Redaction,
  RedactionFile,
  Source,
  Span,
} from "./types.js";
import { emailRanges, findAll, initials, mergeRanges, normalize, normalizeWithMap, removeRanges } from "./text.js";

export interface Problem {
  redactionId?: string;
  kind: "no-match" | "ambiguous" | "unknown-draft" | "empty" | "slug";
  message: string;
}

export class RedactionError extends Error {
  constructor(public problems: Problem[]) {
    super(
      "Export blocked: " +
        problems.length +
        " cut(s) need attention.\n" +
        problems.map((p) => "- " + p.message).join("\n"),
    );
    this.name = "RedactionError";
  }
}

type Range = [number, number];

// ---------------------------------------------------------------------------
// Draft text views

interface SpanRef {
  block: number;
  span: number;
  start: number; // offset in the full joined text
  span_: Span;
}

interface DraftText {
  full: string;
  spans: SpanRef[];
}

/** All text blocks joined with "\n"; spans keep their offsets. Image blocks contribute nothing. */
export function draftFullText(draft: Draft): DraftText {
  let full = "";
  const spans: SpanRef[] = [];
  let first = true;
  draft.blocks.forEach((b, bi) => {
    if (b.kind === "image") return;
    if (!first) full += "\n";
    first = false;
    b.spans.forEach((s, si) => {
      spans.push({ block: bi, span: si, start: full.length, span_: s });
      full += s.text;
    });
  });
  return { full, spans };
}

type ViewName = "full" | "accepted" | "original";

/** A view of the draft text plus a map from view index → full index. */
function view(dt: DraftText, name: ViewName): { text: string; map: number[] } {
  if (name === "full") return { text: dt.full, map: [...Array(dt.full.length).keys()] };
  const skip = name === "accepted" ? "del" : "ins";
  const excluded = new Uint8Array(dt.full.length);
  for (const r of dt.spans)
    if (r.span_.change?.type === skip) excluded.fill(1, r.start, r.start + r.span_.text.length);
  let text = "";
  const map: number[] = [];
  for (let i = 0; i < dt.full.length; i++) {
    if (excluded[i]) continue;
    text += dt.full[i];
    map.push(i);
  }
  return { text, map };
}

interface Match {
  start: number; // full-text offsets
  end: number;
  before: string; // normalised context in the view where it was found
  after: string;
}

function matchesIn(dt: DraftText, needle: string): Match[] {
  const out: Match[] = [];
  const seen = new Set<string>();
  for (const name of ["full", "accepted", "original"] as const) {
    const v = view(dt, name);
    const { norm, map: nmap } = normalizeWithMap(v.text);
    for (const i of findAll(norm, needle)) {
      const start = v.map[nmap[i]!]!;
      const end = v.map[nmap[i + needle.length - 1]!]! + 1;
      const key = `${start}:${end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ start, end, before: norm.slice(Math.max(0, i - 200), i), after: norm.slice(i + needle.length, i + needle.length + 200) });
    }
  }
  return out;
}

function plainMatches(text: string, needle: string): Range[] {
  const { norm, map } = normalizeWithMap(text);
  return findAll(norm, needle).map((i) => [map[i]!, map[i + needle.length - 1]! + 1]);
}

// ---------------------------------------------------------------------------

interface Plan {
  /** draft index → full-text ranges to cut */
  draftCuts: Map<number, Range[]>;
  everywhere: { id: string; needle: string }[];
  problems: Problem[];
  hits: Map<string, number>;
}

function plan(project: ParsedProject, file: RedactionFile, meta?: EssayMeta): Plan {
  const problems: Problem[] = [];
  const hits = new Map<string, number>();
  const draftCuts = new Map<number, Range[]>();
  const everywhere: { id: string; needle: string }[] = [];
  const texts = project.drafts.map(draftFullText);
  const addCut = (di: number, r: Range) => draftCuts.set(di, [...(draftCuts.get(di) ?? []), r]);
  const hit = (id: string, n = 1) => hits.set(id, (hits.get(id) ?? 0) + n);

  for (const r of file.redactions) {
    const needle = normalize(r.quote.exact);
    if (!needle) {
      problems.push({ redactionId: r.id, kind: "empty", message: `A cut has no text (${r.id}). Delete it.` });
      continue;
    }
    if (r.scope === "everywhere") {
      everywhere.push({ id: r.id, needle });
      texts.forEach((dt, di) => {
        const ms = matchesIn(dt, needle);
        hit(r.id, ms.length);
        for (const m of ms) addCut(di, [m.start, m.end]);
      });
      continue;
    }
    const label = r.scope.draftLabel;
    const di = project.drafts.findIndex((d) => d.label === label || d.id === label);
    if (di === -1) {
      problems.push({
        redactionId: r.id,
        kind: "unknown-draft",
        message: `A cut belongs to draft "${label}", which isn't in this import. Re-select it or delete it.`,
      });
      continue;
    }
    const ms = matchesIn(texts[di]!, needle);
    let chosen = ms;
    if (ms.length > 1) {
      const pre = normalizeWithMap(r.quote.prefix).norm.trimEnd();
      const suf = normalizeWithMap(r.quote.suffix).norm.trimStart();
      chosen = ms.filter((m) => m.before.trimEnd().endsWith(pre) && m.after.trimStart().startsWith(suf));
      // The same occurrence can be found in two views with different context; collapse overlaps.
      const merged = mergeRanges(chosen.map((m) => [m.start, m.end] as Range));
      if (merged.length === 1) chosen = [chosen[0]!];
    }
    if (chosen.length === 0) {
      problems.push({ redactionId: r.id, kind: "no-match", message: `A cut in "${label}" no longer matches the text. Re-select it or delete it.` });
    } else if (chosen.length > 1) {
      problems.push({ redactionId: r.id, kind: "ambiguous", message: `A cut in "${label}" matches ${chosen.length} places. Re-select it with more context.` });
    } else {
      hit(r.id);
      addCut(di, [chosen[0]!.start, chosen[0]!.end]);
    }
  }

  // Everywhere cuts must match at least once somewhere (drafts or any other text).
  const otherTexts = [
    project.about,
    meta?.title ?? "",
    meta?.description ?? "",
    ...project.people.map((p) => p.name),
    ...project.sources.flatMap(sourceTexts),
    ...project.drafts.flatMap((d) => [
      d.label,
      ...allNotes(d.notes).map((n) => n.body),
      ...d.sources.flatMap(sourceTexts),
      ...d.blocks.map((b) => b.image?.alt ?? ""),
    ]),
  ];
  for (const e of everywhere) {
    if (!hits.get(e.id)) {
      const n = otherTexts.reduce((acc, t) => acc + plainMatches(t, e.needle).length, 0);
      hit(e.id, n);
    }
    if (!hits.get(e.id))
      problems.push({ redactionId: e.id, kind: "no-match", message: `A cut ("${preview(e.needle)}") no longer matches anything. Re-select it or delete it.` });
  }

  if (meta?.slug) {
    for (const e of everywhere)
      if (meta.slug.toLowerCase().includes(e.needle.toLowerCase().replace(/\s+/g, "-")))
        problems.push({ kind: "slug", message: "The page's address (slug) contains cut text. Choose another slug." });
  }

  return { draftCuts, everywhere, problems, hits };
}

function preview(s: string): string {
  return s.length > 24 ? s.slice(0, 12) + "…" + s.slice(-8) : s;
}

function sourceTexts(s: Source): string[] {
  return [s.title, s.author ?? "", s.url ?? "", s.note ?? "", s.passage ?? ""];
}

export function allNotes(notes: readonly Note[]): Note[] {
  return notes.flatMap((n) => [n, ...allNotes(n.replies)]);
}

/** Problems that block export. Empty array = OK. */
export function checkRedactions(project: ParsedProject, file: RedactionFile, meta?: EssayMeta): Problem[] {
  return plan(project, file, meta).problems;
}

// ---------------------------------------------------------------------------

export function applyRedactions(project: ParsedProject, file: RedactionFile, meta?: EssayMeta): RedactedProject {
  const p = plan(project, file, meta);
  if (p.problems.length) throw new RedactionError(p.problems);

  const vis = file.visibility ?? {};
  const stripEmails = vis.stripEmails !== false;

  /** Cut a plain string with every everywhere-cut and (optionally) emails. */
  const cutPlain = (s: string | undefined): { text: string; touched: boolean } => {
    if (!s) return { text: s ?? "", touched: false };
    const ranges: Range[] = p.everywhere.flatMap((e) => plainMatches(s, e.needle));
    if (stripEmails) ranges.push(...emailRanges(s));
    if (ranges.length === 0) return { text: s, touched: false };
    return { text: removeRanges(s, ranges).trim(), touched: true };
  };

  const work = structuredClone(project);

  // ---- people ----
  const touchedPeople = new Set<string>();
  for (const person of work.people) {
    const c = cutPlain(person.name);
    if (c.touched) touchedPeople.add(person.id);
    person.name = c.text;
  }

  // ---- drafts ----
  const removedNotes = new Set<string>();
  const droppedCitations = new Set<string>(); // `${blockId}|${sourceId}`
  work.drafts.forEach((d, di) => {
    const dt = draftFullText(d);
    const ranges: Range[] = [...(p.draftCuts.get(di) ?? [])];
    if (stripEmails) ranges.push(...emailRanges(dt.full));
    if (ranges.length) cutDraft(d, dt, mergeRanges(ranges), removedNotes, droppedCitations);

    d.label = cutPlain(d.label).text;
    for (const b of d.blocks) if (b.image) b.image.alt = cutPlain(b.image.alt).text;

    // Notes: drop those anchored in cuts; cut text inside bodies; drop empty ones.
    const cleanNotes = (ns: Note[]): Note[] =>
      ns
        .filter((n) => !removedNotes.has(n.id))
        .map((n) => ({ ...n, body: cutPlain(n.body).text, replies: cleanNotes(n.replies) }))
        .filter((n) => n.body.length > 0);
    d.notes = cleanNotes(d.notes);

    d.sources = d.sources.flatMap((s) => cleanSource(s, cutPlain));
  });

  let fileSources = work.sources.flatMap((s) => cleanSource(s, cutPlain));
  const about = cutPlain(work.about).text;
  const cleanMeta = meta && {
    ...meta,
    title: cutPlain(meta.title).text,
    ...(meta.description !== undefined ? { description: cutPlain(meta.description).text } : {}),
  };

  // ---- visibility ----
  const hiddenDrafts = new Set(vis.hiddenDraftIds ?? []);
  let drafts = work.drafts.filter((d) => !hiddenDrafts.has(d.id));

  const peopleSettings = vis.people ?? {};
  const hiddenPeople = new Set(
    project.people.filter((pp) => peopleSettings[pp.name]?.hidden).map((pp) => pp.id),
  );
  const hiddenNoteQuotes = (vis.hiddenNoteQuotes ?? []).map(normalize).filter(Boolean);
  const hiddenSources = new Set(vis.hiddenSources ?? []);

  for (const d of drafts) {
    const keepNote = (n: Note) =>
      !vis.hideAllNotes &&
      !(n.personId && hiddenPeople.has(n.personId)) &&
      !hiddenNoteQuotes.some((q) => normalize(project.drafts.flatMap((x) => allNotes(x.notes)).find((o) => o.id === n.id)?.body ?? "").includes(q));
    const filterNotes = (ns: Note[]): Note[] => ns.filter(keepNote).map((n) => ({ ...n, replies: filterNotes(n.replies) }));
    d.notes = filterNotes(d.notes);

    if (vis.hideImages) d.blocks = d.blocks.filter((b) => b.kind !== "image");
    for (const b of d.blocks) {
      if (vis.hideDeletedText) b.spans = b.spans.filter((s) => s.change?.type !== "del");
      for (const s of b.spans) if (s.change?.personId && hiddenPeople.has(s.change.personId)) delete s.change.personId;
    }
    d.sources = d.sources.filter((s) => !hiddenSources.has(s.url ?? "") && !hiddenSources.has(s.title));
  }
  fileSources = fileSources.filter((s) => !hiddenSources.has(s.url ?? "") && !hiddenSources.has(s.title));

  // ---- consistency: drop dangling references, empty blocks, uncited sources, unused media ----
  for (const d of drafts) {
    const noteIds = new Set(d.notes.map((n) => n.id));
    const sourceIds = new Set(d.sources.map((s) => s.id));
    for (const b of d.blocks) {
      for (const s of b.spans) {
        if (s.noteIds) {
          s.noteIds = s.noteIds.filter((id) => noteIds.has(id));
          if (!s.noteIds.length) delete s.noteIds;
        }
        if (s.sourceIds) {
          s.sourceIds = s.sourceIds.filter((id) => sourceIds.has(id) && !droppedCitations.has(`${b.id}|${id}`));
          if (!s.sourceIds.length) delete s.sourceIds;
        }
      }
      b.spans = b.spans.filter((s) => s.text.length > 0);
    }
    d.blocks = d.blocks.filter((b) => (b.kind === "image" ? !!b.image && d.media.some((m) => m.id === b.image!.mediaId) : b.spans.length > 0));
    const cited = new Set(d.blocks.flatMap((b) => b.spans.flatMap((s) => s.sourceIds ?? [])));
    d.sources = d.sources.filter((s) => cited.has(s.id));
    // Notes must still be anchored to visible text.
    const anchored = new Set(d.blocks.flatMap((b) => b.spans.flatMap((s) => s.noteIds ?? [])));
    d.notes = d.notes.filter((n) => anchored.has(n.id));
    // Link titles come from the link text; recompute from what's left.
    for (const s of d.sources) {
      if (s.kind !== "link") continue;
      const b = d.blocks.find((x) => x.spans.some((sp) => sp.sourceIds?.includes(s.id)));
      const t = b?.spans.filter((sp) => sp.sourceIds?.includes(s.id)).map((sp) => sp.text).join("").trim();
      s.title = t || s.url || "Link";
    }
    const usedMedia = new Set(d.blocks.map((b) => b.image?.mediaId).filter(Boolean));
    d.media = d.media.filter((m) => usedMedia.has(m.id));
  }
  drafts = drafts.filter((d) => d.blocks.length > 0);

  // File sources must point at a passage that is still visible (or have no passage).
  const visibleText = drafts.map((d) => normalize(draftFullText(d).full));
  fileSources = fileSources.filter((s) => !s.passage || visibleText.some((t) => t.includes(normalize(s.passage!))));

  // ---- floor ----
  const floor: { text: string; draftId: string }[] = [];
  if (!vis.hideDeletedText) {
    for (const q of vis.floor ?? []) {
      const c = cutPlain(q);
      if (c.touched) continue; // a floor passage containing cut text is not shown
      const needle = normalize(c.text);
      if (!needle) continue;
      const d = drafts.find((x) => normalize(draftFullText(x).full).includes(needle));
      if (d) floor.push({ text: needle, draftId: d.id });
    }
  }

  // ---- people ----
  const referenced = new Set<string>();
  for (const d of drafts) {
    for (const n of allNotes(d.notes)) if (n.personId) referenced.add(n.personId);
    for (const b of d.blocks) for (const s of b.spans) if (s.change?.personId) referenced.add(s.change.personId);
  }
  let anon = 0;
  const people = work.people
    .filter((pp) => referenced.has(pp.id))
    .map((pp: Person) => {
      const original = project.people.find((o) => o.id === pp.id)!;
      const chosen = peopleSettings[original.name]?.displayName?.trim();
      const safeName = !touchedPeople.has(pp.id) && pp.name && !pp.name.startsWith("Commenter ");
      const displayName = chosen ? cutPlain(chosen).text : safeName ? initials(pp.name) : `Commenter ${++anon}`;
      return { id: pp.id, name: "", displayName };
    });

  const result = {
    drafts,
    people,
    sources: fileSources,
    about,
    floor,
    ...(cleanMeta ? { meta: cleanMeta } : {}),
  };
  return result as unknown as RedactedProject;
}

function cleanSource(s: Source, cutPlain: (s: string | undefined) => { text: string; touched: boolean }): Source[] {
  const url = cutPlain(s.url);
  if (url.touched) return []; // a mangled URL is worse than none, and may reveal what was cut
  const out: Source = { ...s, title: cutPlain(s.title).text };
  for (const k of ["author", "note", "passage"] as const) {
    if (s[k] === undefined) continue;
    const c = cutPlain(s[k]);
    if (k === "passage" && c.touched) return []; // its passage was cut
    if (c.text) out[k] = c.text;
    else delete out[k];
  }
  if (!out.title && !out.url) return [];
  return [out];
}

/** Remove full-text ranges from a draft's spans. Records notes/citations the cuts touched. */
function cutDraft(d: Draft, dt: DraftText, ranges: Range[], removedNotes: Set<string>, droppedCitations: Set<string>) {
  const perBlock = new Map<number, { si: number; local: Range[] }[]>();
  for (const ref of dt.spans) {
    const s0 = ref.start;
    const s1 = ref.start + ref.span_.text.length;
    const local: Range[] = [];
    for (const [a, b] of ranges) {
      const lo = Math.max(a, s0);
      const hi = Math.min(b, s1);
      if (hi > lo) local.push([lo - s0, hi - s0]);
    }
    // Also catch zero-width overlap at a footnote/comment point: a cut ending exactly at a
    // span carrying a note or footnote drops that note/citation too (conservative).
    if (!local.length) continue;
    const span = ref.span_;
    for (const id of span.noteIds ?? []) removedNotes.add(id);
    for (const id of span.sourceIds ?? []) droppedCitations.add(`${d.blocks[ref.block]!.id}|${id}`);
    perBlock.set(ref.block, [...(perBlock.get(ref.block) ?? []), { si: ref.span, local }]);
  }

  for (const [bi, edits] of perBlock) {
    const block: Block = d.blocks[bi]!;
    // Cut, remembering where joins happen (in post-cut block offsets) for whitespace tidy.
    const joins: number[] = [];
    let offset = 0;
    block.spans.forEach((span, si) => {
      const e = edits.find((x) => x.si === si);
      if (e) {
        const merged = mergeRanges(e.local);
        let removedBefore = 0;
        let out = "";
        let pos = 0;
        for (const [a, b] of merged) {
          out += span.text.slice(pos, a);
          joins.push(offset + a - removedBefore);
          removedBefore += b - a;
          pos = b;
        }
        out += span.text.slice(pos);
        span.text = out;
      }
      offset += span.text.length;
    });
    tidyAtJoins(block, joins);
  }
}

/** Delete stray whitespace at the seams a cut left behind, across span boundaries. */
function tidyAtJoins(block: Block, joins: number[]) {
  const text = block.spans.map((s) => s.text).join("");
  const del = new Set<number>();
  for (const j of joins) {
    // Collapse a run of spaces that now meets at the join.
    let l = j;
    while (l > 0 && text[l - 1] === " ") l--;
    let r = j;
    while (r < text.length && text[r] === " ") r++;
    if (r - l >= 2) for (let k = l + 1; k < r; k++) del.add(k);
    if (l === 0) for (let k = l; k < r; k++) del.add(k); // leading
    if (r === text.length) for (let k = l; k < r; k++) del.add(k); // trailing
    if (r > l && /[,.;:!?)\]]/.test(text[r] ?? "")) for (let k = l; k < r; k++) del.add(k);
    // A comma/semicolon/colon now dangling at the seam: before the end, or before . ! ?
    const c = l - 1;
    if (c >= 0 && /[,;:]/.test(text[c]!) && (r === text.length || /[.!?,;:]/.test(text[r]!))) del.add(c);
    // Empty brackets left behind: "( )" or "[]".
    if (/[(\[]/.test(text[l - 1] ?? "") && /[)\]]/.test(text[r] ?? "")) {
      del.add(l - 1);
      del.add(r);
    }
  }
  if (!del.size) return;
  let pos = 0;
  for (const s of block.spans) {
    let out = "";
    for (let k = 0; k < s.text.length; k++) if (!del.has(pos + k)) out += s.text[k];
    pos += s.text.length;
    s.text = out;
  }
}

export type { Redaction };

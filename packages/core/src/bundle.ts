// Build the public process bundle from a RedactedProject. Nothing in this file can see the
// original drafts: it only accepts RedactedProject.

import { diffWordsWithSpace } from "diff";
import type { Block, Bundle, Draft, EssayMeta, Note, OutputFile, RedactedProject, Source, Stats, TimelineEntry } from "./types.js";
import { countWords, daysBetween } from "./text.js";
import { allNotes } from "./redact.js";
import { socialImageSvg } from "./og.js";

const enc = new TextEncoder();

export function acceptedText(d: Pick<Draft, "blocks">): string {
  return d.blocks
    .filter((b) => b.kind !== "image")
    .map((b) => b.spans.filter((s) => s.change?.type !== "del").map((s) => s.text).join(""))
    .join("\n\n");
}

export function fullText(d: Pick<Draft, "blocks">): string {
  return d.blocks
    .filter((b) => b.kind !== "image")
    .map((b) => b.spans.map((s) => s.text).join(""))
    .join("\n\n");
}

export function wordDiff(a: string, b: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const part of diffWordsWithSpace(a, b)) {
    if (part.added) added += countWords(part.value);
    else if (part.removed) removed += countWords(part.value);
  }
  return { added, removed };
}

/** Essay title, description and slug come only from project.meta, which applyRedactions() has cut. */
export function buildBundle(project: RedactedProject): Bundle {
  if (!project.meta) throw new Error("Pass the essay's title and slug to applyRedactions() so cuts apply to them.");
  const meta: EssayMeta = project.meta;
  const drafts = project.drafts;

  // ---- fresh ids, in reading order ----
  const draftId = new Map<string, string>();
  drafts.forEach((d, i) => draftId.set(d.id, `d${i + 1}`));
  const personId = new Map<string, string>();
  project.people.forEach((p, i) => personId.set(p.id, `p${i + 1}`));
  const people = project.people.map((p) => ({ id: personId.get(p.id)!, name: p.displayName }));

  // Sources: dedupe across drafts and the sources file by URL, else kind+title.
  const sourceKey = (s: Source) => (s.url ? "u:" + s.url : `${s.kind}:${s.title}`);
  const globalSources: Bundle["sources"] = [];
  const byKey = new Map<string, Bundle["sources"][number]>();
  const localToGlobal = new Map<string, string>();
  const addSource = (s: Source): string => {
    const k = sourceKey(s);
    let g = byKey.get(k);
    if (!g) {
      const { id: _drop, ...rest } = s;
      g = { ...rest, id: `s${globalSources.length + 1}`, citations: [] };
      byKey.set(k, g);
      globalSources.push(g);
    }
    return g.id;
  };

  let noteN = 0;
  let mediaN = 0;
  const files: OutputFile[] = [];
  const mediaPath = new Map<string, string>();

  const outDrafts: Bundle["drafts"] = drafts.map((d, di) => {
    const did = draftId.get(d.id)!;
    for (const s of d.sources) localToGlobal.set(s.id, addSource(s));
    const noteMap = new Map<string, string>();
    const renumber = (ns: readonly Note[]): Note[] =>
      ns.map((n) => {
        const id = `n${++noteN}`;
        noteMap.set(n.id, id);
        const out: Note = { id, body: n.body, resolved: n.resolved, replies: renumber(n.replies) };
        if (n.personId && personId.has(n.personId)) out.personId = personId.get(n.personId)!;
        if (n.date) out.date = n.date;
        return out;
      });
    const notes = renumber(d.notes);
    let blockN = 0;
    const blocks: Block[] = d.blocks.map((b) => {
      const id = `${did}b${++blockN}`;
      const out: Block = { id, kind: b.kind, spans: [] };
      if (b.image) {
        const m = d.media.find((x) => x.id === b.image!.mediaId);
        if (m) {
          let path = mediaPath.get(m.id) ?? files.find((f) => sameBytes(f.bytes, m.bytes))?.path;
          if (path) mediaPath.set(m.id, path);
          if (!path) {
            const ext = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" }[m.contentType] ?? "bin";
            path = `media/i${++mediaN}.${ext}`;
            mediaPath.set(m.id, path);
            files.push({ path, bytes: m.bytes });
          }
          out.image = { mediaId: path, alt: b.image.alt };
        }
      }
      out.spans = b.spans.map((s) => {
        const span = { ...s };
        if (s.change) {
          span.change = { type: s.change.type };
          if (s.change.personId && personId.has(s.change.personId)) span.change.personId = personId.get(s.change.personId)!;
          if (s.change.date) span.change.date = s.change.date;
        }
        if (s.noteIds) span.noteIds = s.noteIds.map((x) => noteMap.get(x)!).filter(Boolean);
        if (s.sourceIds) {
          span.sourceIds = s.sourceIds.map((x) => localToGlobal.get(x)!).filter(Boolean);
          for (const sid of span.sourceIds) {
            const g = globalSources.find((x) => x.id === sid)!;
            if (!g.citations.some((c) => c.blockId === id)) g.citations.push({ draftId: did, blockId: id });
          }
        }
        if (!span.noteIds?.length) delete span.noteIds;
        if (!span.sourceIds?.length) delete span.sourceIds;
        return span;
      });
      return out;
    });
    return { id: did, label: d.label.trim() || `Draft ${di + 1}`, date: d.date, blocks, notes };
  });

  // File sources: cite the blocks whose text contains their passage.
  for (const s of project.sources) {
    const gid = addSource(s);
    const g = globalSources.find((x) => x.id === gid)!;
    if (!s.passage) continue;
    const needle = s.passage.replace(/\s+/g, " ").trim();
    for (const d of outDrafts)
      for (const b of d.blocks) {
        const t = b.spans.map((x) => x.text).join("").replace(/\s+/g, " ");
        if (t.includes(needle) && !g.citations.some((c) => c.blockId === b.id)) g.citations.push({ draftId: d.id, blockId: b.id });
      }
  }

  // ---- timeline + stats ----
  const timeline: TimelineEntry[] = [];
  let wordsWritten = 0;
  outDrafts.forEach((d, i) => {
    const acc = acceptedText(d);
    const prev = i > 0 ? acceptedText(outDrafts[i - 1]!) : "";
    const { added, removed } = i > 0 ? wordDiff(prev, acc) : { added: countWords(acc), removed: 0 };
    timeline.push({ draftId: d.id, label: d.label, date: d.date, words: countWords(acc), added, removed });
    wordsWritten += i > 0 ? wordDiff(fullText(outDrafts[i - 1]!), fullText(d)).added : countWords(fullText(d));
  });
  const last = outDrafts[outDrafts.length - 1];
  const wordsKept = last ? countWords(acceptedText(last)) : 0;
  const published = meta.published || last?.date || "";
  const first = outDrafts.find((d) => d.date)?.date;

  // The same comment often appears in several snapshot copies: count it once.
  const uniqueNotes = new Set(
    outDrafts.flatMap((d) => allNotes(d.notes)).map((n) => `${n.personId ?? ""}|${n.date ?? ""}|${n.body}`),
  );
  const stats: Stats = {
    drafts: outDrafts.length,
    days: first && published ? daysBetween(first, published) : 0,
    wordsWritten,
    wordsKept,
    wordsCut: Math.max(0, wordsWritten - wordsKept),
    notes: uniqueNotes.size,
    sources: globalSources.length,
  };

  const floor = project.floor.map((f) => ({ text: f.text, draftId: draftId.get(f.draftId) ?? "" })).filter((f) => f.draftId);

  const bundle: Bundle = {
    version: 1,
    generator: "margins",
    essay: {
      slug: meta.slug,
      title: meta.title,
      published,
      ...(meta.description ? { description: meta.description } : {}),
      ...(meta.url ? { url: meta.url } : {}),
      ...(meta.pageUrl ? { pageUrl: meta.pageUrl } : {}),
      ...(project.about ? { about: project.about } : {}),
    },
    people,
    drafts: outDrafts,
    sources: globalSources,
    floor,
    stats,
    timeline,
  };
  bundleFiles.set(bundle, files);
  return bundle;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const bundleFiles = new WeakMap<Bundle, OutputFile[]>();

/** Files of a process bundle: process.json, media, social image source. (The viewer adds HTML.) */
export function bundleOutputFiles(bundle: Bundle): OutputFile[] {
  return [
    { path: "process.json", bytes: enc.encode(JSON.stringify(bundle, null, 2)) },
    { path: "og.svg", bytes: enc.encode(socialImageSvg(bundle)) },
    ...(bundleFiles.get(bundle) ?? []),
  ];
}

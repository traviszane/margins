// HTML for a process page, as strings. Used at build time (static HTML) and in the browser
// (scrubber, compare view), so both render identically. Input is always the public Bundle.

import { diffWordsWithSpace } from "diff";
import type { Block, Bundle, Note, Span } from "../../../packages/core/src/types.js";
import { paragraphHistory, blockText, type Version } from "../../../packages/core/src/history.js";

export type BundleDraft = Bundle["drafts"][number];

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function fmtDate(iso: string | undefined, withYear = false): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${MONTHS[m - 1]} ${d}${withYear ? `, ${y}` : ""}`;
}

export const fmtNum = (n: number) => n.toLocaleString("en-US");

export interface Ctx {
  bundle: Bundle;
  people: Map<string, string>;
  sourceIndex: Map<string, number>;
  draftIndex: Map<string, number>;
}

export function makeCtx(bundle: Bundle): Ctx {
  return {
    bundle,
    people: new Map(bundle.people.map((p) => [p.id, p.name])),
    sourceIndex: new Map(bundle.sources.map((s, i) => [s.id, i + 1])),
    draftIndex: new Map(bundle.drafts.map((d, i) => [d.id, i])),
  };
}

// ---------------------------------------------------------------------------
// Essay text

export function spanHtml(s: Span, showChanges: boolean, ctx: Ctx): string {
  if (!showChanges && s.change?.type === "del") return "";
  let inner = esc(s.text);
  if (s.em) inner = `<em>${inner}</em>`;
  if (s.strong) inner = `<strong>${inner}</strong>`;
  const cls: string[] = [];
  const attrs: string[] = [];
  if (s.noteIds?.length) {
    cls.push("anchor");
    attrs.push(`data-notes="${s.noteIds.join(" ")}"`);
  }
  if (s.sourceIds?.length) {
    cls.push("cited");
    attrs.push(`data-sources="${s.sourceIds.join(" ")}"`);
  }
  if (showChanges && s.change) {
    const who = s.change.personId ? ctx.people.get(s.change.personId) : undefined;
    const label = `${s.change.type === "ins" ? "Added" : "Cut"}${who ? ` by ${who}` : ""}${s.change.date ? `, ${fmtDate(s.change.date)}` : ""}`;
    const tag = s.change.type === "ins" ? "ins" : "del";
    return `<${tag} class="t-${s.change.type}${cls.length ? " " + cls.join(" ") : ""}" title="${esc(label)}" ${attrs.join(" ")}>${inner}</${tag}>`;
  }
  if (!cls.length) return inner;
  return `<span class="${cls.join(" ")}" ${attrs.join(" ")}>${inner}</span>`;
}

const TAG: Record<Block["kind"], string> = { p: "p", h1: "h2", h2: "h3", h3: "h4", quote: "blockquote", li: "p", image: "figure" };

function imageHtml(b: Block, assetBase: string): string {
  if (!b.image) return "";
  const alt = b.image.alt;
  return `<figure class="img"><img src="${esc(assetBase + b.image.mediaId)}" alt="${esc(alt)}" loading="lazy" decoding="async">${alt ? `<figcaption>${esc(alt)}</figcaption>` : ""}</figure>`;
}

export interface DraftOptions {
  showChanges: boolean;
  /** Margin markers (notes, sources, history). */
  margins: boolean;
  assetBase: string;
  /** Skip the essay's own title block (it's in the masthead). */
  skipLeadingTitle?: boolean;
}

export function draftHtml(ctx: Ctx, di: number, opt: DraftOptions): string {
  const draft = ctx.bundle.drafts[di]!;
  const history = opt.margins ? paragraphHistory(ctx.bundle.drafts, di) : new Map<string, Version[]>();
  let blocks = draft.blocks;
  if (opt.skipLeadingTitle && blocks[0]?.kind === "h1" && blockText(blocks[0]).trim() === ctx.bundle.essay.title.trim()) blocks = blocks.slice(1);
  const notesById = new Map<string, Note>(draft.notes.map((n) => [n.id, n]));
  return blocks
    .map((b) => {
      if (b.kind === "image") return `<div class="para" data-block="${b.id}">${imageHtml(b, opt.assetBase)}</div>`;
      const tag = TAG[b.kind];
      const cls = b.kind === "li" ? ' class="li"' : "";
      const text = b.spans.map((s) => spanHtml(s, opt.showChanges, ctx)).join("");
      const margin = opt.margins ? marginHtml(ctx, draft, b, notesById, history.get(b.id) ?? []) : "";
      return `<div class="para${margin ? " has-margin" : ""}" data-block="${b.id}"><${tag}${cls}>${text}</${tag}>${margin}</div>`;
    })
    .join("\n");
}

// ---------------------------------------------------------------------------
// Margins: notes, sources, paragraph history

function marginHtml(ctx: Ctx, draft: BundleDraft, b: Block, notesById: Map<string, Note>, history: Version[]): string {
  const items: string[] = [];
  const noteIds = [...new Set(b.spans.flatMap((s) => s.noteIds ?? []))];
  for (const id of noteIds) {
    const n = notesById.get(id);
    if (!n) continue;
    const who = n.personId ? ctx.people.get(n.personId) ?? "" : "";
    const count = 1 + n.replies.length;
    items.push(
      marker(`note-${draft.id}-${id}`, "note", `data-notes="${id}"`, `<span class="m-ico" aria-hidden="true"></span><span class="m-txt">${esc(who || "Note")}${count > 1 ? ` · ${count}` : ""}</span>`, `Note${who ? ` from ${who}` : ""}`, noteCard(ctx, n)),
    );
  }
  const sourceIds = [...new Set(b.spans.flatMap((s) => s.sourceIds ?? []))];
  for (const id of sourceIds) {
    const n = ctx.sourceIndex.get(id);
    const src = ctx.bundle.sources.find((s) => s.id === id);
    if (!n || !src) continue;
    items.push(marker(`src-${draft.id}-${b.id}-${id}`, "source", `data-sources="${id}"`, `<span class="m-num">${n}</span><span class="m-txt">${esc(shortTitle(src.title))}</span>`, `Source ${n}: ${src.title}`, sourceCard(ctx, id)));
  }
  if (history.length > 1) {
    items.push(
      marker(`hist-${draft.id}-${b.id}`, "history", "", `<span class="m-ico" aria-hidden="true"></span><span class="m-txt">${history.length} versions</span>`, `This paragraph went through ${history.length} versions`, historyCard(ctx, history)),
    );
  }
  if (!items.length) return "";
  return `<aside class="margin" aria-label="Margin notes">${items.join("")}</aside>`;
}

function shortTitle(t: string): string {
  const s = t.replace(/\s+/g, " ").trim();
  return s.length > 28 ? s.slice(0, 26).replace(/\s+\S*$/, "") + "…" : s;
}

function marker(id: string, kind: string, data: string, label: string, aria: string, card: string): string {
  return `<button type="button" class="marker m-${kind}" ${data} aria-expanded="false" aria-controls="${id}" aria-label="${esc(aria)}">${label}</button><div class="card-src" id="${id}" hidden>${card}</div>`;
}

function noteCard(ctx: Ctx, n: Note): string {
  const one = (x: Note, reply: boolean) => {
    const who = x.personId ? ctx.people.get(x.personId) : undefined;
    return `<div class="note${reply ? " reply" : ""}"><p class="note-meta">${who ? `<span class="who">${esc(who)}</span>` : ""}${x.date ? `<span class="when">${fmtDate(x.date)}</span>` : ""}</p><p class="note-body">${esc(x.body)}</p></div>`;
  };
  return `<p class="card-kicker">Note${n.resolved ? ' <span class="badge">resolved</span>' : ""}</p>${one(n, false)}${n.replies.map((r) => one(r, true)).join("")}`;
}

export function sourceCard(ctx: Ctx, id: string): string {
  const s = ctx.bundle.sources.find((x) => x.id === id);
  if (!s) return "";
  const n = ctx.sourceIndex.get(id)!;
  const title = s.url ? `<a href="${esc(s.url)}" rel="noopener noreferrer nofollow" target="_blank">${esc(s.title)}</a>` : esc(s.title);
  return `<p class="card-kicker">Source ${n}${s.kind === "footnote" ? " · footnote" : ""}</p><p class="src-title">${title}</p>${s.author ? `<p class="src-author">${esc(s.author)}</p>` : ""}${s.note ? `<p class="src-note">${esc(s.note)}</p>` : ""}${s.url ? `<p class="src-host">${esc(host(s.url))}</p>` : ""}`;
}

function host(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function historyCard(ctx: Ctx, versions: Version[]): string {
  const rows = versions.map((v, i) => {
    const d = ctx.bundle.drafts[ctx.draftIndex.get(v.draftId)!]!;
    const body = i === 0 ? esc(v.text) : inlineDiff(versions[i - 1]!.text, v.text);
    return `<li><p class="hist-meta"><span>${esc(d.label)}</span><span class="when">${fmtDate(d.date)}</span></p><p class="hist-text">${body}</p></li>`;
  });
  return `<p class="card-kicker">${versions.length} versions of this paragraph</p><ol class="hist">${rows.join("")}</ol>`;
}

// ---------------------------------------------------------------------------
// Diffs

export function inlineDiff(a: string, b: string): string {
  return diffWordsWithSpace(a, b)
    .map((p) => (p.added ? `<ins>${esc(p.value)}</ins>` : p.removed ? `<del>${esc(p.value)}</del>` : esc(p.value)))
    .join("");
}

export function draftPlainParas(d: BundleDraft): string[] {
  return d.blocks.filter((b) => b.kind !== "image").map((b) => blockText(b));
}

/** Diff of two drafts, paragraph-aware. mode "inline" | "left" (A with cuts) | "right" (B with additions). */
export function draftDiffHtml(a: BundleDraft, b: BundleDraft, mode: "inline" | "left" | "right" | "transition"): string {
  const A = draftPlainParas(a).join("\n\n");
  const B = draftPlainParas(b).join("\n\n");
  const parts = diffWordsWithSpace(A, B);
  const tagAdd = mode === "transition" ? ['<span class="w-add">', "</span>"] : ["<ins>", "</ins>"];
  const tagDel = mode === "transition" ? ['<span class="w-del">', "</span>"] : ["<del>", "</del>"];
  let html = "";
  for (const p of parts) {
    if (p.added && mode === "left") continue;
    if (p.removed && mode === "right") continue;
    const segs = p.value.split("\n\n");
    const wrap = (t: string) => (!t ? "" : p.added ? tagAdd[0] + esc(t) + tagAdd[1] : p.removed ? tagDel[0] + esc(t) + tagDel[1] : esc(t));
    html += segs.map(wrap).join("\u0000");
  }
  return html
    .split("\u0000")
    .filter((para) => para.replace(/<[^>]+>/g, "").trim())
    .map((para) => `<p>${para}</p>`)
    .join("\n");
}

export function diffCounts(a: BundleDraft, b: BundleDraft): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  const count = (s: string) => s.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  for (const p of diffWordsWithSpace(draftPlainParas(a).join("\n\n"), draftPlainParas(b).join("\n\n"))) {
    if (p.added) added += count(p.value);
    else if (p.removed) removed += count(p.value);
  }
  return { added, removed };
}

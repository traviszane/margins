// Parse a .docx exported from Google Docs (or Word) into a Draft.
//
// Privacy by construction: this reads ONLY the parts it needs (document, comments, comment
// threading, footnotes, relationships, media). It never reads docProps/app.xml, people.xml
// (where Word keeps commenters' emails), customXml, or settings (rsids). docProps/core.xml is
// read for one thing: a suggested draft date. Author names that are email addresses are not kept.

import { unzipSync, strFromU8 } from "fflate";
import type { Block, BlockKind, Draft, Media, Note, Person, Source, Span } from "../types.js";
import { NS, child, children, descendants, is, isOn, parseXml, wAttr, type XElement } from "../xml.js";
import { looksLikeEmail, toDay } from "../text.js";
import { stripImageMetadata } from "../media.js";

/** Shared across all drafts of a project so the same person keeps the same id. */
export class PeopleRegistry {
  private byKey = new Map<string, Person>();
  private anon = 0;

  idFor(author: string | null | undefined): string | undefined {
    const name = (author ?? "").trim();
    if (!name) return undefined;
    // Never keep an email address as a name. Each distinct one becomes "Commenter N".
    const key = looksLikeEmail(name) ? "email:" + name.toLowerCase() : "name:" + name;
    let p = this.byKey.get(key);
    if (!p) {
      const shown = looksLikeEmail(name) ? `Commenter ${++this.anon}` : name;
      p = { id: `person-${this.byKey.size + 1}`, name: shown };
      this.byKey.set(key, p);
    }
    return p.id;
  }

  list(): Person[] {
    return [...this.byKey.values()];
  }
}

export interface ParseOptions {
  id: string;
  label?: string;
  /** YYYY-MM-DD. If absent, the file's modified date is suggested. */
  date?: string;
  people: PeopleRegistry;
}

export interface ParseResult {
  draft: Draft;
  /** From docProps/core.xml (modified, else created). Day precision. */
  suggestedDate?: string;
}

interface Rel {
  target: string;
  external: boolean;
}

interface Ctx {
  change?: Span["change"];
  linkUrl?: string;
  em: boolean;
  strong: boolean;
}

export function parseDocx(bytes: Uint8Array, opts: ParseOptions): ParseResult {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => f.name.startsWith("word/") || f.name === "docProps/core.xml",
    });
  } catch {
    throw new Error("This file isn't a valid .docx (Word) file.");
  }
  const text = (name: string) => (files[name] ? strFromU8(files[name]!) : undefined);

  const docXml = text("word/document.xml");
  if (!docXml) throw new Error("This .docx has no word/document.xml.");

  const rels = parseRels(text("word/_rels/document.xml.rels"));
  const footRels = parseRels(text("word/_rels/footnotes.xml.rels"));
  const people = opts.people;

  // ---- sources (links + footnotes), deduped per draft ----
  const sources: Source[] = [];
  const linkSourceByUrl = new Map<string, Source>();
  const linkSource = (url: string): Source => {
    let s = linkSourceByUrl.get(url);
    if (!s) {
      s = { id: `${opts.id}-src-${sources.length + 1}`, kind: "link", title: "", url };
      linkSourceByUrl.set(url, s);
      sources.push(s);
    }
    return s;
  };
  const footnotes = parseFootnotes(text("word/footnotes.xml"), footRels);
  const footnoteSource = new Map<string, Source>();
  const sourceForFootnote = (fid: string): Source | undefined => {
    const fn = footnotes.get(fid);
    if (!fn) return undefined;
    let s = footnoteSource.get(fid);
    if (!s) {
      s = { id: `${opts.id}-src-${sources.length + 1}`, kind: "footnote", title: fn.text, url: fn.url };
      footnoteSource.set(fid, s);
      sources.push(s);
    }
    return s;
  };

  // ---- media ----
  const media: Media[] = [];
  const mediaByTarget = new Map<string, Media>();
  const mediaFor = (rid: string | null): Media | undefined => {
    if (!rid) return undefined;
    const rel = rels.get(rid);
    if (!rel || rel.external) return undefined;
    const path = resolvePath("word/", rel.target);
    let m = mediaByTarget.get(path);
    if (!m) {
      const raw = files[path];
      if (!raw) return undefined;
      const contentType = contentTypeFor(path);
      const clean = stripImageMetadata(raw, contentType);
      if (clean.length === 0) return undefined; // formats we can't clean (e.g. SVG) are not shipped
      m = { id: `${opts.id}-img-${media.length + 1}`, contentType, bytes: clean };
      mediaByTarget.set(path, m);
      media.push(m);
    }
    return m;
  };

  // ---- body ----
  const body = child(parseXml(docXml), NS.w, "body");
  if (!body) throw new Error("This .docx has no document body.");
  const blocks: Block[] = [];
  const activeComments = new Set<string>();
  const anchoredComments = new Set<string>();
  /** Comments with no range: attach to the text right before their reference. */
  const pointComments: { id: string; block: Block }[] = [];
  let blockN = 0;
  const newBlockId = () => `${opts.id}-b${++blockN}`;

  const paragraphs: XElement[] = [];
  const collect = (el: XElement) => {
    for (const c of children(el)) {
      if (is(c, NS.w, "p")) paragraphs.push(c);
      else if (is(c, NS.w, "tbl") || is(c, NS.w, "tr") || is(c, NS.w, "tc") || is(c, NS.w, "sdt") || is(c, NS.w, "sdtContent"))
        collect(c);
    }
  };
  collect(body);

  for (const p of paragraphs) {
    const block: Block = { id: newBlockId(), kind: paragraphKind(p), spans: [] };
    const images: Block[] = [];
    const fieldStack: { instr: string; url?: string; phase: "instr" | "result" }[] = [];

    const push = (textPart: string, ctx: Ctx) => {
      if (!textPart) return;
      const fieldUrl = [...fieldStack].reverse().find((f) => f.phase === "result" && f.url)?.url;
      const url = ctx.linkUrl ?? fieldUrl;
      const span: Span = { text: textPart };
      if (ctx.change) span.change = { ...ctx.change };
      if (ctx.em) span.em = true;
      if (ctx.strong) span.strong = true;
      if (url) {
        span.sourceIds = [linkSource(url).id];
      }
      if (activeComments.size) {
        span.noteIds = [...activeComments];
        for (const id of activeComments) anchoredComments.add(id);
      }
      block.spans.push(span);
    };

    const walk = (el: XElement, ctx: Ctx) => {
      for (const c of children(el)) {
        if (c.namespaceURI !== NS.w) {
          // e.g. w14/mc wrappers: look inside
          if (c.localName === "AlternateContent") {
            const choice = children(c).find((x) => x.localName === "Fallback") ?? children(c)[0];
            if (choice) walk(choice, ctx);
          }
          continue;
        }
        switch (c.localName) {
          case "r":
            run(c, ctx);
            break;
          case "ins":
          case "moveTo":
            walk(c, { ...ctx, change: changeOf("ins", c) });
            break;
          case "del":
          case "moveFrom":
            walk(c, { ...ctx, change: changeOf("del", c) });
            break;
          case "hyperlink": {
            const rid = c.getAttributeNS(NS.r, "id") ?? c.getAttribute("r:id");
            const rel = rid ? rels.get(rid) : undefined;
            walk(c, rel?.external ? { ...ctx, linkUrl: rel.target } : ctx);
            break;
          }
          case "fldSimple": {
            const m = /HYPERLINK\s+"([^"]+)"/.exec(wAttr(c, "instr") ?? "");
            walk(c, m ? { ...ctx, linkUrl: m[1] } : ctx);
            break;
          }
          case "commentRangeStart": {
            const id = wAttr(c, "id");
            if (id) activeComments.add(id);
            break;
          }
          case "commentRangeEnd": {
            const id = wAttr(c, "id");
            if (id) activeComments.delete(id);
            break;
          }
          case "smartTag":
          case "customXml":
          case "sdt":
          case "sdtContent":
          case "bdo":
          case "dir":
            walk(c, ctx);
            break;
          default:
            break;
        }
      }
    };

    const changeOf = (type: "ins" | "del", el: XElement): Span["change"] => {
      const personId = people.idFor(wAttr(el, "author"));
      const date = toDay(wAttr(el, "date"));
      return { type, ...(personId ? { personId } : {}), ...(date ? { date } : {}) };
    };

    const run = (r: XElement, ctx: Ctx) => {
      const rPr = child(r, NS.w, "rPr");
      const runCtx: Ctx = {
        ...ctx,
        em: ctx.em || isOn(rPr && child(rPr, NS.w, "i")),
        strong: ctx.strong || isOn(rPr && child(rPr, NS.w, "b")),
      };
      for (const c of children(r)) {
        if (is(c, NS.w, "t") || is(c, NS.w, "delText")) {
          if (fieldStack.some((f) => f.phase === "instr")) continue;
          push(c.textContent ?? "", runCtx);
        } else if (is(c, NS.w, "instrText")) {
          const f = fieldStack[fieldStack.length - 1];
          if (f && f.phase === "instr") f.instr += c.textContent ?? "";
        } else if (is(c, NS.w, "fldChar")) {
          const t = wAttr(c, "fldCharType");
          if (t === "begin") fieldStack.push({ instr: "", phase: "instr" });
          else if (t === "separate") {
            const f = fieldStack[fieldStack.length - 1];
            if (f) {
              f.phase = "result";
              const m = /HYPERLINK\s+"([^"]+)"/.exec(f.instr);
              if (m) f.url = m[1];
            }
          } else if (t === "end") fieldStack.pop();
        } else if (is(c, NS.w, "tab")) push(" ", runCtx);
        else if (is(c, NS.w, "br") || is(c, NS.w, "cr")) push(" ", runCtx);
        else if (is(c, NS.w, "noBreakHyphen")) push("-", runCtx);
        else if (is(c, NS.w, "footnoteReference")) {
          const s = sourceForFootnote(wAttr(c, "id") ?? "");
          if (s) citeSentenceBefore(block, s.id);
        } else if (is(c, NS.w, "commentReference")) {
          const id = wAttr(c, "id");
          if (id && !anchoredComments.has(id)) pointComments.push({ id, block });
        } else if (is(c, NS.w, "drawing")) {
          const docPr = descendants(c, NS.wp, "docPr")[0];
          const blip = descendants(c, NS.a, "blip")[0];
          const m = mediaFor(blip ? (blip.getAttributeNS(NS.r, "embed") ?? blip.getAttribute("r:embed")) : null);
          if (m) {
            const alt = (docPr?.getAttribute("descr") || docPr?.getAttribute("title") || "").trim();
            images.push({ id: newBlockId(), kind: "image", spans: [], image: { mediaId: m.id, alt } });
          }
        }
      }
    };

    walk(p, { em: false, strong: false });
    block.spans = mergeSpans(block.spans);
    if (block.spans.length) blocks.push(block);
    blocks.push(...images);
  }

  // Point comments: anchor to the last span of their paragraph.
  for (const { id, block } of pointComments) {
    if (anchoredComments.has(id)) continue;
    const last = block.spans[block.spans.length - 1];
    if (last) {
      last.noteIds = [...new Set([...(last.noteIds ?? []), id])];
      anchoredComments.add(id);
    }
  }

  // Link source titles: the text carrying the link, in the first paragraph where it appears.
  for (const src of sources) {
    if (src.kind !== "link") continue;
    const b = blocks.find((x) => x.spans.some((s) => s.sourceIds?.includes(src.id)));
    const t = b?.spans.filter((s) => s.sourceIds?.includes(src.id)).map((s) => s.text).join("").trim();
    src.title = t || src.url || "Link";
  }

  // ---- comments ----
  const notes = parseComments(text("word/comments.xml"), text("word/commentsExtended.xml"), people, blocks, opts.id);

  // Rename raw comment ids on spans to note ids; drop references to comments we don't have.
  const known = new Map<string, string>();
  const allNotes = (ns: Note[]): Note[] => ns.flatMap((n) => [n, ...allNotes(n.replies)]);
  for (const n of allNotes(notes)) known.set(n.id.replace(`${opts.id}-note-`, ""), n.id);
  const rootOf = new Map<string, string>();
  for (const n of notes) for (const x of allNotes([n])) rootOf.set(x.id, n.id);
  for (const b of blocks)
    for (const s of b.spans) {
      if (!s.noteIds) continue;
      const ids = [...new Set(s.noteIds.map((raw) => known.get(raw)).filter(Boolean).map((id) => rootOf.get(id!)!))];
      if (ids.length) s.noteIds = ids;
      else delete s.noteIds;
    }

  const core = text("docProps/core.xml");
  const suggestedDate = core ? coreDate(core) : undefined;

  return {
    draft: {
      id: opts.id,
      label: opts.label ?? "",
      date: opts.date ?? suggestedDate ?? "",
      blocks,
      notes,
      sources,
      media,
    },
    ...(suggestedDate ? { suggestedDate } : {}),
  };
}

// ---------------------------------------------------------------------------

function paragraphKind(p: XElement): BlockKind {
  const pPr = child(p, NS.w, "pPr");
  const style = (pPr && child(pPr, NS.w, "pStyle") && wAttr(child(pPr, NS.w, "pStyle")!, "val")) || "";
  const s = style.toLowerCase().replace(/\s+/g, "");
  if (s === "title" || s === "heading1") return "h1";
  if (s === "subtitle" || s === "heading2") return "h2";
  if (/^heading[3-9]$/.test(s)) return "h3";
  if (s.includes("quote")) return "quote";
  if ((pPr && child(pPr, NS.w, "numPr")) || s.includes("listparagraph")) return "li";
  return "p";
}

/**
 * A footnote cites the sentence it ends, not the whole run before it (Google often puts a whole
 * paragraph in one run). Split the last span at the previous sentence boundary and mark the tail.
 */
function citeSentenceBefore(block: Block, sourceId: string) {
  const last = block.spans[block.spans.length - 1];
  if (!last) return;
  const text = last.text;
  // Last sentence end before the trailing text (ignore a boundary right at the end).
  const body = text.replace(/[\s.!?"'”’)]+$/, "");
  const m = /.*[.!?]["'”’)]?\s+/s.exec(body);
  const cut = m ? m[0].length : 0;
  if (cut > 0 && cut < text.length) {
    const head: Span = { ...last, text: text.slice(0, cut) };
    if (last.sourceIds) head.sourceIds = [...last.sourceIds];
    else delete head.sourceIds;
    const tail: Span = { ...last, text: text.slice(cut), sourceIds: [...new Set([...(last.sourceIds ?? []), sourceId])] };
    block.spans.splice(block.spans.length - 1, 1, head, tail);
  } else {
    last.sourceIds = [...new Set([...(last.sourceIds ?? []), sourceId])];
  }
}

function mergeSpans(spans: Span[]): Span[] {
  const out: Span[] = [];
  const key = (s: Span) =>
    JSON.stringify([s.change, s.sourceIds, s.noteIds, !!s.em, !!s.strong]);
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last && key(last) === key(s)) last.text += s.text;
    else out.push({ ...s });
  }
  return out;
}

function parseRels(xml: string | undefined): Map<string, Rel> {
  const out = new Map<string, Rel>();
  if (!xml) return out;
  for (const r of children(parseXml(xml))) {
    const id = r.getAttribute("Id");
    const target = r.getAttribute("Target");
    if (id && target) out.set(id, { target, external: r.getAttribute("TargetMode") === "External" });
  }
  return out;
}

function resolvePath(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = (base + target).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p !== ".") out.push(p);
  }
  return out.join("/");
}

function contentTypeFor(path: string): string {
  const ext = path.split(".").pop()!.toLowerCase();
  return (
    { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" }[ext] ??
    "application/octet-stream"
  );
}

function paragraphsText(el: XElement): string {
  return descendants(el, NS.w, "p")
    .map((p) =>
      descendants(p, NS.w, "t")
        .map((t) => t.textContent ?? "")
        .join(""),
    )
    .join("\n")
    .trim();
}

function parseFootnotes(xml: string | undefined, rels: Map<string, Rel>): Map<string, { text: string; url?: string }> {
  const out = new Map<string, { text: string; url?: string }>();
  if (!xml) return out;
  for (const fn of children(parseXml(xml))) {
    if (!is(fn, NS.w, "footnote")) continue;
    const type = wAttr(fn, "type");
    if (type && type !== "normal") continue; // separators
    const id = wAttr(fn, "id");
    if (!id) continue;
    let url: string | undefined;
    for (const h of descendants(fn, NS.w, "hyperlink")) {
      const rid = h.getAttributeNS(NS.r, "id") ?? h.getAttribute("r:id");
      const rel = rid ? rels.get(rid) : undefined;
      if (rel?.external) {
        url = rel.target;
        break;
      }
    }
    const text = paragraphsText(fn);
    url ??= /https?:\/\/[^\s)>\]]+/.exec(text)?.[0];
    out.set(id, { text, ...(url ? { url } : {}) });
  }
  return out;
}

function parseComments(
  xml: string | undefined,
  extXml: string | undefined,
  people: PeopleRegistry,
  blocks: Block[],
  draftId: string,
): Note[] {
  if (!xml) return [];
  const raw: { id: string; note: Note; lastParaId?: string }[] = [];
  for (const c of children(parseXml(xml))) {
    if (!is(c, NS.w, "comment")) continue;
    const id = wAttr(c, "id");
    if (!id) continue;
    const paras = descendants(c, NS.w, "p");
    const lastPara = paras[paras.length - 1];
    const lastParaId = lastPara ? (lastPara.getAttributeNS(NS.w14, "paraId") ?? lastPara.getAttribute("w14:paraId") ?? undefined) : undefined;
    const personId = people.idFor(wAttr(c, "author"));
    const date = toDay(wAttr(c, "date"));
    raw.push({
      id,
      lastParaId,
      note: {
        id: `${draftId}-note-${id}`,
        ...(personId ? { personId } : {}),
        ...(date ? { date } : {}),
        body: paragraphsText(c),
        resolved: false,
        replies: [],
      },
    });
  }

  // Threading: commentsExtended (Word / newer exports), else identical ranges (Google style).
  const parentOf = new Map<string, string>();
  if (extXml) {
    const byPara = new Map(raw.filter((r) => r.lastParaId).map((r) => [r.lastParaId!, r]));
    for (const ex of descendants(parseXml(extXml), NS.w15, "commentEx")) {
      const pid = ex.getAttributeNS(NS.w15, "paraId") ?? ex.getAttribute("w15:paraId");
      const parent = ex.getAttributeNS(NS.w15, "paraIdParent") ?? ex.getAttribute("w15:paraIdParent");
      const done = ex.getAttributeNS(NS.w15, "done") ?? ex.getAttribute("w15:done");
      const me = pid ? byPara.get(pid) : undefined;
      if (!me) continue;
      if (done === "1") me.note.resolved = true;
      const p = parent ? byPara.get(parent) : undefined;
      if (p) parentOf.set(me.id, p.id);
    }
  } else {
    const rangeKey = new Map<string, string>();
    blocks.forEach((b, bi) =>
      b.spans.forEach((s, si) => {
        for (const id of s.noteIds ?? []) rangeKey.set(id, (rangeKey.get(id) ?? "") + `${bi}.${si},`);
      }),
    );
    const firstByRange = new Map<string, string>();
    for (const r of [...raw].sort((a, b) => Number(a.id) - Number(b.id))) {
      const k = rangeKey.get(r.id);
      if (!k) continue;
      const first = firstByRange.get(k);
      if (first) parentOf.set(r.id, first);
      else firstByRange.set(k, r.id);
    }
  }

  const byId = new Map(raw.map((r) => [r.id, r.note]));
  const roots: Note[] = [];
  for (const r of raw) {
    let pid = parentOf.get(r.id);
    while (pid && parentOf.has(pid)) pid = parentOf.get(pid); // flatten to one level
    const parent = pid ? byId.get(pid) : undefined;
    if (parent) parent.replies.push(r.note);
    else roots.push(r.note);
  }
  return roots;
}

function coreDate(xml: string): string | undefined {
  const root = parseXml(xml);
  let modified: string | undefined;
  let created: string | undefined;
  for (const c of children(root)) {
    if (c.localName === "modified") modified = toDay(c.textContent);
    if (c.localName === "created") created = toDay(c.textContent);
  }
  return modified ?? created;
}

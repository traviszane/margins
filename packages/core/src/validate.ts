// Server-side check of a bundle a writer publishes. The server never trusts the upload: it
// rebuilds the bundle field by field (unknown keys are dropped, so nothing can be smuggled in),
// checks types and sizes, and rejects anything that looks like personal data or a draft file.

import type { Block, Bundle, Note, Span } from "./types.js";
import { emailRanges } from "./text.js";

export class BundleError extends Error {}

const fail = (msg: string): never => {
  throw new BundleError(msg);
};

const LIMITS = { drafts: 60, blocks: 3000, spans: 4000, notes: 2000, sources: 500, people: 200, text: 20000, label: 120, json: 1_900_000 };

function str(v: unknown, what: string, max = LIMITS.text, optional = false): string | undefined {
  if (v === undefined || v === null) return optional ? undefined : fail(`${what} is missing`);
  if (typeof v !== "string") return fail(`${what} must be text`);
  if (v.length > max) fail(`${what} is too long`);
  return v;
}
const req = (v: unknown, what: string, max?: number) => str(v, what, max) as string;
const opt = (v: unknown, what: string, max?: number) => str(v, what, max, true);
function num(v: unknown, what: string): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e9 ? v : fail(`${what} must be a number`);
}
function arr<T>(v: unknown, what: string, max: number, f: (x: unknown, i: number) => T): T[] {
  if (!Array.isArray(v)) return fail(`${what} must be a list`);
  if (v.length > max) fail(`${what} has too many items`);
  return v.map(f);
}
function obj(v: unknown, what: string): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : fail(`${what} must be an object`);
}
const ID = /^[a-z0-9-]{1,40}$/i;
const id = (v: unknown, what: string) => (ID.test(String(v)) ? String(v) : fail(`${what} is not a valid id`));
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown, what: string) => (DAY.test(String(v)) ? String(v) : fail(`${what} is not a date`));
const optDay = (v: unknown, what: string) => (v === undefined ? undefined : day(v, what));
const ids = (v: unknown, what: string) => (v === undefined ? undefined : arr(v, what, 50, (x) => id(x, what)));
const url = (v: unknown, what: string) => {
  const s = opt(v, what, 2000);
  if (s === undefined || s === "") return undefined;
  return /^https?:\/\//i.test(s) ? s : fail(`${what} must start with http(s)://`);
};
const KINDS = new Set(["p", "h1", "h2", "h3", "quote", "li", "image"]);
const SOURCE_KINDS = new Set(["link", "footnote", "file"]);
const MEDIA = /^media\/i\d{1,4}\.(png|jpg|webp|gif)$/;

function span(v: unknown): Span {
  const s = obj(v, "span");
  const out: Span = { text: req(s.text, "span text") };
  if (s.change !== undefined) {
    const c = obj(s.change, "change");
    if (c.type !== "ins" && c.type !== "del") fail("change type");
    out.change = { type: c.type as "ins" | "del", personId: c.personId === undefined ? undefined : id(c.personId, "personId"), date: optDay(c.date, "change date") };
  }
  out.sourceIds = ids(s.sourceIds, "sourceIds");
  out.noteIds = ids(s.noteIds, "noteIds");
  if (s.em === true) out.em = true;
  if (s.strong === true) out.strong = true;
  return out;
}

function block(v: unknown): Block {
  const b = obj(v, "block");
  const kind = String(b.kind);
  if (!KINDS.has(kind)) fail("block kind");
  const out: Block = { id: id(b.id, "block id"), kind: kind as Block["kind"], spans: arr(b.spans, "spans", LIMITS.spans, span) };
  if (b.image !== undefined) {
    const im = obj(b.image, "image");
    const mediaId = req(im.mediaId, "image path", 40);
    if (!MEDIA.test(mediaId)) fail("image path");
    out.image = { mediaId, alt: req(im.alt, "alt text", 2000) };
  }
  return out;
}

function note(v: unknown, depth = 0): Note {
  if (depth > 3) fail("notes nested too deeply");
  const n = obj(v, "note");
  return {
    id: id(n.id, "note id"),
    personId: n.personId === undefined ? undefined : id(n.personId, "personId"),
    date: optDay(n.date, "note date"),
    body: req(n.body, "note"),
    resolved: n.resolved === true,
    replies: arr(n.replies ?? [], "replies", 200, (r) => note(r, depth + 1)),
  };
}

export function validateBundle(input: unknown, expectSlug?: string): Bundle {
  const b = obj(input, "bundle");
  if (b.version !== 1 || b.generator !== "margins") fail("This isn’t a Margins bundle.");
  const e = obj(b.essay, "essay");
  const slug = req(e.slug, "slug", 80);
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug)) fail("The page address can only use lowercase letters, numbers and dashes.");
  if (expectSlug && slug !== expectSlug) fail("slug mismatch");
  const st = obj(b.stats, "stats");
  const out: Bundle = {
    version: 1,
    generator: "margins",
    essay: {
      slug,
      title: req(e.title, "title", 300),
      published: day(e.published, "published date"),
      description: opt(e.description, "description", 500),
      url: url(e.url, "essay link"),
      pageUrl: url(e.pageUrl, "page URL"),
      about: opt(e.about, "about note", 5000),
    },
    people: arr(b.people, "people", LIMITS.people, (p) => {
      const o = obj(p, "person");
      return { id: id(o.id, "person id"), name: req(o.name, "name", 120) };
    }),
    drafts: arr(b.drafts, "drafts", LIMITS.drafts, (d) => {
      const o = obj(d, "draft");
      return {
        id: id(o.id, "draft id"),
        label: req(o.label, "draft label", LIMITS.label),
        date: day(o.date, "draft date"),
        blocks: arr(o.blocks, "blocks", LIMITS.blocks, block),
        notes: arr(o.notes, "notes", LIMITS.notes, (n) => note(n)),
      };
    }),
    sources: arr(b.sources, "sources", LIMITS.sources, (s) => {
      const o = obj(s, "source");
      const kind = String(o.kind);
      if (!SOURCE_KINDS.has(kind)) fail("source kind");
      return {
        id: id(o.id, "source id"),
        kind: kind as "link" | "footnote" | "file",
        title: req(o.title, "source title", 1000),
        author: opt(o.author, "author", 300),
        url: url(o.url, "source link"),
        note: opt(o.note, "source note", 5000),
        passage: opt(o.passage, "passage", 5000),
        citations: arr(o.citations, "citations", 2000, (c) => {
          const x = obj(c, "citation");
          return { draftId: id(x.draftId, "citation"), blockId: id(x.blockId, "citation") };
        }),
      };
    }),
    floor: arr(b.floor, "floor", 200, (f) => {
      const o = obj(f, "floor item");
      return { text: req(o.text, "floor text", 5000), draftId: id(o.draftId, "floor draft") };
    }),
    stats: {
      drafts: num(st.drafts, "drafts"),
      days: num(st.days, "days"),
      wordsWritten: num(st.wordsWritten, "wordsWritten"),
      wordsKept: num(st.wordsKept, "wordsKept"),
      wordsCut: num(st.wordsCut, "wordsCut"),
      notes: num(st.notes, "notes"),
      sources: num(st.sources, "sources"),
    },
    timeline: arr(b.timeline, "timeline", LIMITS.drafts, (t) => {
      const o = obj(t, "timeline entry");
      return { draftId: id(o.draftId, "timeline"), label: req(o.label, "label", LIMITS.label), date: day(o.date, "date"), words: num(o.words, "words"), added: num(o.added, "added"), removed: num(o.removed, "removed") };
    }),
  };
  if (out.drafts.length < 1) fail("A page needs at least one draft.");
  const json = JSON.stringify(out);
  if (json.length > LIMITS.json) fail("This essay is too large to host. Download it instead.");
  // Personal data never reaches the server's pages: Margins strips emails, so one here means
  // the bundle didn't come from Margins' pipeline.
  if (emailRanges(json).length) fail("The page contains an email address. Re-export it from the studio.");
  return out;
}

/** Image bytes must be a real PNG/JPEG/WebP/GIF matching their extension. */
export function checkMedia(path: string, bytes: Uint8Array): string {
  if (!MEDIA.test(path)) fail("image path");
  if (bytes.length > 1_500_000) fail("An image is larger than 1.5 MB.");
  const ext = path.split(".").pop()!;
  const is = (...sig: number[]) => sig.every((x, i) => bytes[i] === x);
  const ok =
    (ext === "png" && is(0x89, 0x50, 0x4e, 0x47)) ||
    (ext === "jpg" && is(0xff, 0xd8, 0xff)) ||
    (ext === "gif" && is(0x47, 0x49, 0x46, 0x38)) ||
    (ext === "webp" && is(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45);
  if (!ok) fail("An image isn’t what its name says.");
  return ext === "jpg" ? "image/jpeg" : `image/${ext}`;
}

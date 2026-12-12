// Margins data model.
//
// Two worlds, kept apart by the type system:
//   ParsedProject   — private. Full drafts as parsed. Lives only in the writer's browser (or a test).
//   RedactedProject — what is left after applyRedactions(). The ONLY input every later step accepts
//                     (diffs, stats, timeline, bundle, social image). It can only be created by
//                     applyRedactions(), because its brand symbol is not exported.

export type ChangeType = "ins" | "del";
export type BlockKind = "p" | "h1" | "h2" | "h3" | "quote" | "li" | "image";

export interface Span {
  text: string;
  change?: { type: ChangeType; personId?: string; date?: string };
  /** Sources this text cites: a hyperlink on it, or a footnote reference right after it. */
  sourceIds?: string[];
  /** Comments (notes) whose range covers this text. */
  noteIds?: string[];
  em?: boolean;
  strong?: boolean;
}

export interface Block {
  id: string;
  kind: BlockKind;
  spans: Span[];
  /** For kind "image". `alt` is writer-visible text and goes through redaction like any other text. */
  image?: { mediaId: string; alt: string };
}

export interface Person {
  id: string;
  /** Name as found in the document. Never an email address: the parser drops those. */
  name: string;
}

export interface Note {
  id: string;
  personId?: string;
  /** Day precision only (YYYY-MM-DD). */
  date?: string;
  body: string;
  resolved: boolean;
  replies: Note[];
}

export type SourceKind = "link" | "footnote" | "file";

export interface Source {
  id: string;
  kind: SourceKind;
  title: string;
  author?: string;
  url?: string;
  note?: string;
  /** For "file" sources: the passage of the essay it supports, as the writer quoted it. */
  passage?: string;
}

export interface Media {
  id: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface Draft {
  id: string;
  /** Writer-chosen label. If empty, the bundle numbers visible drafts "Draft 1…n". */
  label: string;
  /** YYYY-MM-DD, set by the writer. */
  date: string;
  blocks: Block[];
  notes: Note[];
  /** Link and footnote sources found in this draft. */
  sources: Source[];
  media: Media[];
}

export interface ParsedProject {
  drafts: Draft[];
  people: Person[];
  /** Sources from the optional sources file (kind "file"). */
  sources: Source[];
  /** The writer's "about this essay's process" note. */
  about: string;
}

// ---------------------------------------------------------------------------
// The writer's decisions. Private: anchors quote the cut text.

export interface TextQuote {
  exact: string;
  prefix: string;
  suffix: string;
}

export interface Redaction {
  id: string;
  /**
   * "everywhere": cut every occurrence of `quote.exact` in every draft, note, source, alt text
   * and the about note. Must match at least once.
   * { draftLabel }: cut one occurrence in that draft's text, located by prefix/suffix.
   * Must match exactly once.
   */
  scope: "everywhere" | { draftLabel: string };
  quote: TextQuote;
}

export interface PersonSetting {
  /** Shown instead of the name. Default: initials. */
  displayName?: string;
  hidden?: boolean;
}

export interface Visibility {
  hideAllNotes?: boolean;
  /** Drops tracked deletions and the cutting-room floor. */
  hideDeletedText?: boolean;
  hiddenDraftIds?: string[];
  /** Notes to hide entirely, identified by a quote of their body (stable across re-imports). */
  hiddenNoteQuotes?: string[];
  /** Sources to hide, by URL or exact title. */
  hiddenSources?: string[];
  /** Keyed by the person's name as parsed. */
  people?: Record<string, PersonSetting>;
  /** Deleted passages the writer chose to show on the cutting-room floor. */
  floor?: string[];
  /** Drop all images. */
  hideImages?: boolean;
  /** Remove anything that looks like an email address from all text. Default true. */
  stripEmails?: boolean;
}

export interface RedactionFile {
  version: 1;
  redactions: Redaction[];
  visibility: Visibility;
}

// ---------------------------------------------------------------------------
// After redaction.

declare const redactedBrand: unique symbol;

export interface RedactedProject {
  readonly [redactedBrand]: true;
  readonly drafts: readonly Draft[];
  readonly people: readonly (Person & { displayName: string })[];
  readonly sources: readonly Source[];
  readonly about: string;
  readonly floor: readonly { text: string; draftId: string }[];
  /** Essay title/description with cuts applied. */
  readonly meta?: EssayMeta;
}

// ---------------------------------------------------------------------------
// Public bundle (process.json). Everything here is computed from a RedactedProject.

export interface EssayMeta {
  slug: string;
  title: string;
  description?: string;
  /** Link to the published essay. */
  url?: string;
  /** Absolute URL where the process page will live (for og:image). */
  pageUrl?: string;
  /** YYYY-MM-DD. Defaults to the last visible draft's date. */
  published?: string;
}

export interface Stats {
  drafts: number;
  days: number;
  wordsWritten: number;
  wordsKept: number;
  wordsCut: number;
  notes: number;
  sources: number;
}

export interface TimelineEntry {
  draftId: string;
  label: string;
  date: string;
  words: number;
  added: number;
  removed: number;
}

export interface Bundle {
  version: 1;
  generator: "margins";
  essay: Required<Pick<EssayMeta, "slug" | "title" | "published">> &
    Pick<EssayMeta, "description" | "url" | "pageUrl"> & { about?: string };
  people: { id: string; name: string }[];
  drafts: { id: string; label: string; date: string; blocks: Block[]; notes: Note[] }[];
  sources: (Source & { citations: { draftId: string; blockId: string }[] })[];
  floor: { text: string; draftId: string }[];
  stats: Stats;
  timeline: TimelineEntry[];
}

export interface OutputFile {
  path: string;
  bytes: Uint8Array;
}

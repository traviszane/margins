// The Margins studio: connect a Google Doc (or try the demo), choose versions, cut anything
// private, preview, download. Everything runs in this tab. Drafts are never uploaded; the only
// network calls are to Google (after the writer clicks Connect) and to this site's own assets.

import { zipSync } from "fflate";
import { PeopleRegistry, parseDocx } from "../../../packages/core/src/parse/docx.js";
import { parseSourcesFile } from "../../../packages/core/src/parse/sources-file.js";
import { applyRedactions, checkRedactions, type Problem } from "../../../packages/core/src/redact.js";
import { buildBundle, bundleOutputFiles } from "../../../packages/core/src/bundle.js";
import { socialImageSvg, statsLine } from "../../../packages/core/src/og.js";
import { scanForSecrets } from "../../../packages/core/src/scan.js";
import { initials } from "../../../packages/core/src/text.js";
import type { Bundle, Draft, EssayMeta, OutputFile, ParsedProject, RedactionFile } from "../../../packages/core/src/types.js";
import { badgeSvg } from "../../viewer/src/badge.js";
import { FONT_NAMES } from "../../viewer/src/fonts.js";
import { draftHtml, esc, makeCtx } from "../../viewer/src/markup.js";
import { selfHostFolder, singleFileHtml, type ViewerAssets } from "../../viewer/src/package.js";
import { DEMO_ABOUT, DEMO_SOURCES_CSV, demoSnapshots } from "../../../samples/demo-essay.js";
import { mergeDriveReplies } from "../../../packages/core/src/parse/drive-comments.js";
import { downloadRevision, listComments, listRevisions, listTabs, pickDoc, signIn, type DocTab, type GoogleConfig, type Revision } from "./google.js";
import { fontCss, svgToPng } from "./png.js";
import { errorHtml } from "./errors.js";
import { selectTabs } from "../../../packages/core/src/tabs.js";
import { cutsForKept, docSections, excludeSections, OPENING, type DocSection } from "../../../packages/core/src/sections.js";
import { call, esc as escA, me, signInButton } from "../../account/src/api.js";

declare const MARGINS_GOOGLE: GoogleConfig;

// ---------------------------------------------------------------------------
// State

type View = "start" | "tabs" | "versions" | "review" | "details" | "publish";

interface Version {
  key: string; // Google revision id, or demo id
  modified: string; // ISO time
  label: string;
  date: string; // YYYY-MM-DD
  include: boolean;
  rev?: Revision;
  bytes?: Uint8Array;
}

interface Saved {
  file: RedactionFile;
  meta: EssayMeta;
  about: string;
  sourcesText: string;
  labels: Record<string, string>;
  included: string[];
  /** Keys of sections switched off (see docSections). */
  sectionsOff?: string[];
}

const S = {
  view: "start" as View,
  busy: "",
  error: "",
  kind: "" as "" | "demo" | "google",
  token: "",
  docId: "",
  docName: "",
  /** The Doc's tabs (Google Docs API), and the ones this page is for (none = whole Doc). */
  tabs: [] as DocTab[],
  tabIds: [] as string[],
  /** Tabs ticked on the tabs screen, before "Use". */
  tabPick: new Set<string>(),
  /** The chosen tabs' drafts before switching sections off, the Doc's sections, and those off. */
  whole: [] as { key: string; draft: Draft }[],
  wholePeople: [] as ParsedProject["people"],
  sectionList: [] as DocSection[],
  sectionsOff: [] as string[],
  /** Why the tabs couldn't be listed, if they couldn't. */
  tabNote: "",
  versions: [] as Version[],
  parsed: [] as { key: string; draft: Draft }[],
  people: [] as ParsedProject["people"],
  file: { version: 1, redactions: [], visibility: {} } as RedactionFile,
  meta: { slug: "", title: "" } as EssayMeta,
  about: "",
  sourcesText: "",
  reviewDraft: -1,
  problems: [] as Problem[],
  buildError: "",
  bundle: undefined as Bundle | undefined,
  files: [] as OutputFile[],
};

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T | null;
const app = $("#app")!;

// ---------------------------------------------------------------------------
// Local save (this browser only). Holds cut text, so it never leaves the machine.

const docKey = () => `margins:studio:${S.kind}:${S.docId}${S.tabIds.length ? `:tab:${S.tabIds.join("+")}` : ""}`;
const storeKey = docKey;
const tabKey = () => `margins:studio:${S.kind}:${S.docId}:chosen-tab`;
const tabName = (id: string) => S.tabs.find((t) => t.id === id)?.title || "Untitled tab";
/** “A”, “A” and “B”, or “A”, “B” and 2 more. */
function tabsLabel(ids = S.tabIds): string {
  const q = ids.map((id) => `“${tabName(id)}”`);
  if (q.length <= 2) return q.join(" and ");
  return q.length === 3 ? `${q[0]}, ${q[1]} and ${q[2]}` : `${q[0]}, ${q[1]} and ${q.length - 2} more`;
}

function save() {
  if (!S.docId) return;
  const data: Saved = {
    file: S.file,
    meta: S.meta,
    about: S.about,
    sourcesText: S.sourcesText,
    labels: Object.fromEntries(S.versions.filter((v) => v.label).map((v) => [v.key, v.label])),
    included: S.versions.filter((v) => v.include).map((v) => v.key),
    sectionsOff: S.sectionsOff,
  };
  try {
    localStorage.setItem(storeKey(), JSON.stringify(data));
  } catch {
    /* private mode: fine */
  }
}

function restore(): Saved | null {
  try {
    const raw = localStorage.getItem(storeKey());
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Pipeline: parse → redact → bundle (always from scratch; redaction comes first)

const slugify = (t: string) =>
  t.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "essay";

function project(): ParsedProject {
  const labels = new Map(S.versions.map((v) => [v.key, v]));
  return {
    drafts: S.parsed.map(({ key, draft }) => ({ ...draft, label: labels.get(key)?.label ?? draft.label, date: labels.get(key)?.date ?? draft.date })),
    people: S.people,
    sources: S.sourcesText.trim() ? safeSources(S.sourcesText) : [],
    about: S.about,
  };
}

function safeSources(text: string) {
  try {
    return parseSourcesFile(text, "sources.csv");
  } catch {
    return [];
  }
}

function rebuild() {
  S.bundle = undefined;
  S.files = [];
  S.buildError = "";
  if (!S.parsed.length) return;
  const p = project();
  try {
    // Cuts whose text is now only in switched-off sections have nothing left to cut.
    const file = S.sectionsOff.length ? cutsForKept(S.file, S.whole.map((x) => x.draft), p.drafts, [p.about, S.sourcesText, S.meta.title, S.meta.description ?? ""]) : S.file;
    S.problems = checkRedactions(p, file, S.meta);
    if (S.problems.length) return;
    const redacted = applyRedactions(p, file, S.meta);
    S.bundle = buildBundle(redacted);
    S.files = bundleOutputFiles(S.bundle);
  } catch (e) {
    S.buildError = (e as Error).message;
  }
  save();
}

async function loadVersions() {
  const chosen = S.versions.filter((v) => v.include).sort((a, b) => a.modified.localeCompare(b.modified));
  if (chosen.length < 2) return fail("Choose at least two versions.");
  try {
    let n = 0;
    for (const v of chosen) {
      busy(`Downloading version ${++n} of ${chosen.length}…`);
      if (!v.bytes && v.rev) v.bytes = await downloadRevision(S.token, v.rev);
    }
    busy("Reading the drafts…");
    const people = new PeopleRegistry();
    S.parsed = chosen.map((v, i) => ({ key: v.key, draft: parseDocx(v.bytes!, { id: `v${i + 1}`, label: v.label, date: v.date, people }).draft }));
    if (S.kind === "google") {
      // Word exports drop comment replies; Google's comments API has them.
      busy("Reading comment replies…");
      const comments = await listComments(S.token, S.docId);
      const names = new Map(people.list().map((x) => [x.id, x.name]));
      const merged = mergeDriveReplies(S.parsed.map((x) => x.draft), comments, people, names);
      S.parsed = S.parsed.map((x, i) => ({ key: x.key, draft: merged[i]! }));
    }
    S.people = people.list();
    if (S.tabIds.length) {
      const one = S.tabIds.length === 1;
      busy(`Finding ${tabsLabel()} in each version…`);
      const sel = selectTabs(S.parsed, S.people, S.tabs, S.tabIds);
      if (sel.items.length < 2) {
        S.parsed = [];
        return fail(
          sel.items.length
            ? `Only one of your chosen versions has ${tabsLabel()}. Choose more versions from after you started writing ${one ? "in it" : "in them"}.`
            : `Margins couldn’t find ${tabsLabel()} in Google’s copies of your chosen versions. Choose more recent versions, or choose ${one ? "another tab" : "other tabs"}.`,
        );
      }
      S.parsed = sel.items;
      S.people = sel.people;
    }
    S.whole = S.parsed;
    S.wholePeople = S.people;
    S.sectionList = docSections(S.whole.map((x) => x.draft)).list;
    S.sectionsOff = S.sectionsOff.filter((k) => S.sectionList.some((x) => x.key === k));
    applySections();
    guessTitle();
    rebuild();
    S.reviewDraft = -1;
    go("review");
  } catch (e) {
    fail((e as Error).message);
  }
}

// ---------------------------------------------------------------------------
// Start: demo or Google

function startDemo() {
  S.kind = "demo";
  S.docId = "demo";
  S.docName = "Small Hours";
  S.versions = demoSnapshots().map((s) => ({ key: s.id, modified: `${s.date}T12:00:00Z`, label: s.label, date: s.date, include: true, bytes: s.bytes }));
  const saved = restore();
  S.file = saved?.file ?? { version: 1, redactions: [], visibility: {} };
  S.meta = saved?.meta ?? { slug: "small-hours", title: "Small Hours" };
  S.about = saved?.about ?? DEMO_ABOUT;
  S.sourcesText = saved?.sourcesText ?? DEMO_SOURCES_CSV;
  S.sectionsOff = saved?.sectionsOff ?? [];
  go("versions");
}

async function startGoogle() {
  const cfg = typeof MARGINS_GOOGLE === "object" ? MARGINS_GOOGLE : null;
  if (!cfg?.clientId) return fail("Google connect isn’t set up on this copy of Margins.");
  try {
    busy("Waiting for Google sign-in…");
    S.token = await signIn(cfg);
    busy("Choose your essay in Google’s file picker…");
    const doc = await pickDoc(cfg, S.token);
    if (!doc) return idle();
    busy("Reading the version history…");
    const revs = await listRevisions(S.token, doc.id);
    S.kind = "google";
    S.docId = doc.id;
    S.docName = doc.name;
    S.versions = revs.map((r) => ({ key: r.id, modified: r.modifiedTime, label: "", date: localDay(r.modifiedTime), include: false, rev: r }));
    S.parsed = [];
    S.tabs = [];
    S.tabIds = [];
    S.tabNote = "";
    busy("Reading the Doc’s tabs…");
    try {
      S.tabs = await listTabs(S.token, doc.id);
    } catch (e) {
      const m = (e as Error).message;
      if (/expired/.test(m)) throw e;
      S.tabNote =
        m === "TABS_API_OFF"
          ? "Margins couldn’t list this Doc’s tabs because the Google Docs API isn’t turned on for this copy of Margins, so it will use the whole Doc."
          : `Margins couldn’t list this Doc’s tabs (${m.replace(/\.$/, "")}), so it will use the whole Doc.`;
    }
    // Empty tabs stay in the list: they still mark where other tabs start in older versions.
    if (S.tabs.filter((t) => t.paragraphs.length).length < 2) S.tabs = [];
    if (S.tabs.length) {
      let last = "";
      try {
        last = localStorage.getItem(tabKey()) ?? "";
      } catch {
        /* private mode */
      }
      applySaved();
      S.tabIds = parseTabIds(last).filter((id) => S.tabs.some((t) => t.id === id));
      S.tabPick = new Set(S.tabIds);
      if (S.tabIds.length) applySaved();
      return go("tabs");
    }
    applySaved();
    go("versions");
  } catch (e) {
    fail((e as Error).message);
  }
}

/** Versions, labels, cuts and details saved in this browser for this Doc (and tab). */
function applySaved() {
  const saved = restore();
  S.versions.forEach((v) => (v.label = saved?.labels[v.key] ?? ""));
  const pick = saved?.included.length ? new Set(saved.included) : defaultPicks(S.versions.length);
  S.versions.forEach((v, i) => (v.include = pick.has(saved?.included.length ? v.key : String(i))));
  S.file = saved?.file ?? { version: 1, redactions: [], visibility: {} };
  S.meta = saved?.meta ?? { slug: "", title: "" };
  S.about = saved?.about ?? "";
  S.sourcesText = saved?.sourcesText ?? "";
  S.sectionsOff = saved?.sectionsOff ?? [];
}

/** Saved tab choice: a JSON list, or one tab id from before several tabs could be chosen. */
function parseTabIds(raw: string): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
  } catch {
    /* an old single id */
  }
  return [raw];
}

/** Use some tabs of a multi-tab Doc as one essay (none = the whole Doc). Cuts, labels and details are kept per choice. */
function chooseTabs(ids: string[]) {
  if (S.parsed.length) save();
  S.tabIds = S.tabs.filter((t) => ids.includes(t.id)).map((t) => t.id);
  S.tabPick = new Set(S.tabIds);
  S.parsed = [];
  try {
    localStorage.setItem(tabKey(), JSON.stringify(S.tabIds));
  } catch {
    /* private mode */
  }
  applySaved();
  go("versions");
}

/** Drop the switched-off sections (before redaction), keeping each section's cuts. */
function applySections() {
  const sel = excludeSections(S.whole, S.wholePeople, S.sectionsOff);
  S.parsed = sel.items;
  S.people = sel.people;
  S.reviewDraft = -1;
}

function toggleSection(key: string, on: boolean) {
  const off = new Set(S.sectionsOff);
  if (on) off.delete(key);
  else off.add(key);
  S.sectionsOff = S.sectionList.filter((x) => off.has(x.key)).map((x) => x.key);
  applySections();
  rebuild();
  render();
}

function sectionsHtml(): string {
  if (S.sectionList.length < 2) return "";
  const off = new Set(S.sectionsOff);
  const on = S.sectionList.length - off.size;
  const rows = S.sectionList
    .map((x) => {
      const name = x.key === OPENING ? "Text before the first heading" : x.title;
      return `<li><label><input type="checkbox" data-section="${esc(x.key)}" ${off.has(x.key) ? "" : "checked"}><span class="${x.key === OPENING ? "muted" : ""}">${esc(name)}</span>${x.inLatest ? "" : ' <span class="hint">only in older versions</span>'}</label></li>`;
    })
    .join("");
  return `<details class="sections" ${off.size ? "open" : ""}><summary>Sections <span class="hint">${on} of ${S.sectionList.length} included</span></summary>
    <p class="hint">Found by the top-level headings. Switch off any section to leave it out of the page: its text, notes, sources, images and the people who only appear there.</p>
    <ul class="section-list">${rows}</ul>
    ${S.parsed.length < S.whole.length ? `<p class="hint">${S.whole.length - S.parsed.length} of your chosen versions only have switched-off sections, so they’re left out.</p>` : ""}</details>`;
}

function guessTitle() {
  if (S.meta.title || !S.parsed.length) return;
  const last = S.parsed.at(-1)!.draft;
  const first = last.blocks.find((b) => b.kind !== "image");
  const guess = first && (first.kind === "h1" || first.kind === "h2") ? first.spans.map((s) => (s.change?.type === "del" ? "" : s.text)).join("").trim() : "";
  S.meta.title = guess || (S.tabIds.length === 1 ? tabName(S.tabIds[0]!) : "") || S.docName || "Untitled essay";
  S.meta.slug = slugify(S.meta.title);
}

/** Up to 6 versions spread across the history, always the first and the last. */
function defaultPicks(n: number): Set<string> {
  const k = Math.min(n, 6);
  return new Set(Array.from({ length: k }, (_, i) => String(Math.round((i * (n - 1)) / Math.max(1, k - 1)))));
}

const localDay = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

// ---------------------------------------------------------------------------
// Rendering

function go(v: View) {
  S.view = v;
  S.busy = "";
  S.error = "";
  render();
  window.scrollTo(0, 0);
}
function busy(msg: string) {
  S.busy = msg;
  S.error = "";
  render();
}
function idle() {
  S.busy = "";
  render();
}
function fail(msg: string) {
  S.busy = "";
  S.error = msg;
  render();
}

const STEPS: [View, string][] = [
  ["versions", "Versions"],
  ["review", "Review & cut"],
  ["details", "Details"],
  ["publish", "Preview & download"],
];

function render() {
  const nav =
    S.view === "start"
      ? ""
      : `<nav class="steps" aria-label="Steps">${STEPS.map(
          ([v, label], i) =>
            `<button type="button" data-go="${v}" ${S.view === v ? 'aria-current="step"' : ""} ${v !== "versions" && !S.parsed.length ? "disabled" : ""}><span>${i + 1}</span>${label}</button>`,
        ).join("")}</nav>`;
  const status = S.busy ? `<p class="status" role="status">${esc(S.busy)}</p>` : S.error ? `<div class="status err" role="alert">${errorHtml(S.error)}</div>` : "";
  const body = { start: viewStart, tabs: viewTabs, versions: viewVersions, review: viewReview, details: viewDetails, publish: viewPublish }[S.view]();
  app.innerHTML = `${nav}${status}${body}`;
  if (S.view === "publish") void preparePublish();
}

function viewStart(): string {
  return `<section class="hero">
    <p class="kicker">Margins studio</p>
    <h1>Make a process page for an essay.</h1>
    <p class="lede">Connect the Google Doc you wrote it in. Pick the versions worth showing, cut anything private, and download a page that shows how the essay came together.</p>
    <div class="actions">
      <button type="button" class="primary" data-act="google">Connect Google Doc</button>
      <button type="button" data-act="demo">Try it with a demo essay</button>
    </div>
    <ul class="promises">
      <li><strong>Your drafts stay on this computer.</strong> Margins reads them in this tab. Nothing is uploaded.</li>
      <li><strong>Only the doc you pick.</strong> Google lets Margins open just the file you choose, nothing else in your Drive.</li>
      <li><strong>No AI.</strong> Nothing you write is sent to an AI model, and published pages ask AI crawlers to stay away.</li>
      <li><strong>Cuts leave no trace.</strong> Anything you cut is removed before the page is built, with no gaps or “[redacted]” marks.</li>
    </ul>
  </section>`;
}

function viewTabs(): string {
  const words = (t: DocTab) => t.paragraphs.join(" ").split(/\s+/).filter(Boolean).length;
  const rows = S.tabs
    .map(
      (t) => `<li class="tab-row" style="--depth:${Math.min(t.depth, 3)}"><label>
      <input type="checkbox" data-tab-pick="${esc(t.id)}" ${S.tabPick.has(t.id) ? "checked" : ""} ${t.paragraphs.length ? "" : "disabled"}>
      <span class="tab-title">${esc(t.title || "Untitled tab")}</span><span class="hint">${t.paragraphs.length ? `${words(t).toLocaleString()} words now` : "Empty"}</span></label></li>`,
    )
    .join("");
  const n = S.tabPick.size;
  return `<section class="panel">
    <h2>Which tabs are the essay in?</h2>
    <p class="hint"><em>${esc(S.docName)}</em> has ${S.tabs.length} tabs. Tick one, or several to make them one essay, in the order they appear in the Doc. The other tabs, with their notes, sources, images and the people who only appear there, are left out of the page.</p>
    <ul class="tab-list">${rows}</ul>
    <div class="actions"><button type="button" class="primary" data-act="use-tabs" ${n ? "" : "disabled"}>${n ? `Use ${n} tab${n === 1 ? "" : "s"}` : "Tick a tab"}</button><button type="button" data-act="whole-doc">Use the whole Doc</button></div>
  </section>`;
}

function viewVersions(): string {
  const n = S.versions.filter((v) => v.include).length;
  const rows = S.versions
    .map(
      (v, i) => `<li class="ver ${v.include ? "on" : ""}">
      <label class="ver-pick"><input type="checkbox" data-ver="${i}" ${v.include ? "checked" : ""}><span>${esc(when(v.modified))}</span></label>
      <input class="ver-label" type="text" data-label="${i}" value="${esc(v.label)}" placeholder="Label, e.g. First draft" aria-label="Label for the version from ${esc(when(v.modified))}" ${v.include ? "" : "disabled"}>
    </li>`,
    )
    .join("");
  return `<section class="panel">
    <h2>Which versions tell the story?</h2>
    ${S.tabIds.length ? `<p class="tab-chosen">${S.tabIds.length === 1 ? "Tab" : "Tabs"}: <strong>${esc(tabsLabel())}</strong> <button type="button" class="link" data-go="tabs">Change</button></p>` : S.tabs.length ? `<p class="tab-chosen">Using the whole Doc, all ${S.tabs.length} tabs. <button type="button" class="link" data-go="tabs">Choose tabs</button></p>` : ""}
    ${S.tabNote ? `<p class="hint" role="note">${esc(S.tabNote)}</p>` : ""}
    <p class="hint">${S.kind === "google" ? `Google lists ${S.versions.length} saved version${S.versions.length === 1 ? "" : "s"} of <em>${esc(S.docName)}</em>. Google sometimes leaves out older versions of long-edited docs.` : "The demo essay has four versions."} Pick two or more and give each a short label readers will see.</p>
    <ol class="vers">${rows}</ol>
    <div class="actions"><button type="button" class="primary" data-act="load" ${n < 2 ? "disabled" : ""}>Use ${n} version${n === 1 ? "" : "s"}</button></div>
  </section>`;
}

function viewReview(): string {
  const b = S.bundle;
  const vis = S.file.visibility;
  const p = project();
  if (!b) {
    return `<section class="panel">${sectionsHtml()}${S.parsed.length ? "" : '<p class="problem" role="alert">Every section is switched off. Switch at least one back on.</p>'}${problemsHtml()}${cutsHtml()}</section>`;
  }
  const di = S.reviewDraft < 0 || S.reviewDraft >= b.drafts.length ? b.drafts.length - 1 : S.reviewDraft;
  const ctx = makeCtx(b);
  const text = draftHtml(ctx, di, { showChanges: true, margins: false, assetBase: "" });
  const draftTabs = b.drafts.map((d, i) => `<button type="button" data-draft="${i}" ${i === di ? 'aria-pressed="true"' : ""}>${esc(d.label)}</button>`).join("");

  const notes = new Map<string, { who: string; body: string; replies: number }>();
  for (const d of b.drafts) for (const n of d.notes) notes.set(n.body, { who: b.people.find((x) => x.id === n.personId)?.name ?? "Someone", body: n.body, replies: n.replies.length });
  const notesHtml = vis.hideAllNotes
    ? `<p class="hint">All notes are hidden.</p>`
    : [...notes.values()].map((n) => `<li><span class="who">${esc(n.who)}</span> ${esc(n.body.slice(0, 140))}${n.body.length > 140 ? "…" : ""}${n.replies ? ` <span class="muted">· ${n.replies} repl${n.replies === 1 ? "y" : "ies"}</span>` : ""} <button type="button" class="link" data-hide-note="${esc(n.body)}">Hide</button></li>`).join("") || `<li class="hint">No notes.</li>`;
  const hiddenNotes = (vis.hiddenNoteQuotes ?? []).map((q, i) => `<li class="muted">${esc(q.slice(0, 80))}… <button type="button" class="link" data-unhide-note="${i}">Show</button></li>`).join("");

  const people = S.people
    .map((x) => {
      const set = vis.people?.[x.name] ?? {};
      return `<li class="person"><span class="name">${esc(x.name)}</span>
        <input type="text" data-person-name="${esc(x.name)}" value="${esc(set.displayName ?? "")}" placeholder="${esc(initials(x.name))}" aria-label="Name shown for ${esc(x.name)}">
        <label><input type="checkbox" data-person-hide="${esc(x.name)}" ${set.hidden ? "checked" : ""}> Hide</label></li>`;
    })
    .join("");

  const sources = b.sources.map((s) => `<li>${esc(s.title || s.url || "Source")} <button type="button" class="link" data-hide-src="${esc(s.url || s.title)}">Hide</button></li>`).join("") || `<li class="hint">No sources.</li>`;
  const hiddenSrc = (vis.hiddenSources ?? []).map((q, i) => `<li class="muted">${esc(q)} <button type="button" class="link" data-unhide-src="${i}">Show</button></li>`).join("");
  const floor = (vis.floor ?? []).map((q, i) => `<li>${esc(q)} <button type="button" class="link" data-unfloor="${i}">Remove</button></li>`).join("") || `<li class="hint">Select struck-through text in a draft and choose “Cutting room floor”.</li>`;
  const drafts = p.drafts
    .map((d) => `<li><label><input type="checkbox" data-hide-draft="${esc(d.id)}" ${(vis.hiddenDraftIds ?? []).includes(d.id) ? "" : "checked"}> ${esc(d.label || d.date)}</label></li>`)
    .join("");

  return `${sectionsHtml()}<div class="review">
    <section class="doc">
      <div class="doc-tabs" role="group" aria-label="Draft">${draftTabs}</div>
      <p class="hint">Select any words to cut them from every draft, note and source. Struck-through text was deleted in that draft.</p>
      <article class="essay" id="draft-text">${text}</article>
    </section>
    <aside class="side">
      ${cutsHtml()}
      <details open><summary>Notes</summary>
        <label class="opt"><input type="checkbox" data-opt="hideAllNotes" ${vis.hideAllNotes ? "checked" : ""}> Hide all notes</label>
        <ul class="list">${notesHtml}${hiddenNotes}</ul></details>
      <details open><summary>People</summary><p class="hint">Shown as initials unless you type a name. Their email addresses are never included.</p><ul class="list">${people || '<li class="hint">No one else commented.</li>'}</ul></details>
      <details><summary>Drafts shown</summary><ul class="list">${drafts}</ul>
        <label class="opt"><input type="checkbox" data-opt="hideDeletedText" ${vis.hideDeletedText ? "checked" : ""}> Hide deleted text everywhere</label>
        <label class="opt"><input type="checkbox" data-opt="hideImages" ${vis.hideImages ? "checked" : ""}> Hide images</label></details>
      <details><summary>Sources</summary><ul class="list">${sources}${hiddenSrc}</ul></details>
      <details><summary>Cutting room floor</summary><ul class="list">${floor}</ul></details>
    </aside>
  </div>
  <div class="sel-bar" id="sel-bar" hidden>
    <button type="button" class="primary" data-act="cut">Cut everywhere</button>
    <button type="button" data-act="floor">Cutting room floor</button>
  </div>`;
}

function cutsHtml(): string {
  const items = S.file.redactions
    .map((r, i) => `<li><span class="cut-q">${esc(r.quote.exact.length > 120 ? r.quote.exact.slice(0, 120) + "…" : r.quote.exact)}</span> <button type="button" class="link" data-uncut="${i}">Undo</button></li>`)
    .join("");
  return `<details open class="cuts"><summary>Cuts (${S.file.redactions.length})</summary>
    <ul class="list">${items || '<li class="hint">Nothing cut yet.</li>'}</ul></details>`;
}

function problemsHtml(): string {
  if (S.buildError) return `<div class="problem" role="alert">${errorHtml(S.buildError, "Something went wrong building the page.")}</div>`;
  if (!S.problems.length) return "";
  return `<div class="problem" role="alert"><strong>Fix these before going on.</strong> Nothing is published while a cut doesn’t match.<ul>${S.problems
    .map((p) => `<li>${esc(p.message)}</li>`)
    .join("")}</ul></div>`;
}

function viewDetails(): string {
  const m = S.meta;
  return `<section class="panel form">
    ${problemsHtml()}
    <h2>About the page</h2>
    <label>Essay title <input type="text" data-meta="title" value="${esc(m.title)}"></label>
    <label>Page address <span class="hint">Used in the link, e.g. margins.traviszane.com/<b>${esc(m.slug || "your-essay")}</b></span><input type="text" data-meta="slug" value="${esc(m.slug)}" pattern="[a-z0-9][a-z0-9-]*"></label>
    <label>One-line description <span class="hint">Shown in link previews</span><input type="text" data-meta="description" value="${esc(m.description ?? "")}"></label>
    <label>Link to the published essay <input type="url" data-meta="url" value="${esc(m.url ?? "")}" placeholder="https://…"></label>
    <label>About this essay’s process <span class="hint">Optional. A few sentences in your own words.</span><textarea data-about rows="5">${esc(S.about)}</textarea></label>
    <label>Sources file <span class="hint">Optional CSV with columns title, author, url, note, passage</span><input type="file" accept=".csv,.md,.txt" data-sources-file></label>
    ${S.sourcesText ? `<p class="hint">Sources file loaded (${safeSources(S.sourcesText).length} sources). <button type="button" class="link" data-act="clear-sources">Remove</button></p>` : ""}
    <h2>Your cut list</h2>
    <p class="hint">Margins saves your cuts in this browser only. To work on another computer, save the cut list and open it there. It quotes what you cut, so keep it private.</p>
    <div class="actions"><button type="button" data-act="save-cuts">Save cut list</button><label class="file-btn">Open cut list<input type="file" accept=".json" data-cuts-file hidden></label></div>
  </section>`;
}

function viewPublish(): string {
  if (!S.bundle) return `<section class="panel">${problemsHtml() || '<p class="hint">Choose versions first.</p>'}</section>`;
  return `<section class="publish">
    <div class="pub-head">
      <div><h2>${esc(S.bundle.essay.title)}</h2><p class="hint">${esc(statsLine(S.bundle))}</p></div>
      <div class="actions" id="downloads"><p class="status" role="status">Checking every file for anything you cut…</p></div>
    </div>
    <div class="pub-host" id="host"></div>
    <iframe id="preview" title="Preview of the process page" sandbox="allow-scripts"></iframe>
  </section>`;
}

// ---------------------------------------------------------------------------
// Publish: assets, leak check, downloads

let assetsPromise: Promise<ViewerAssets & { pngs: Map<string, Uint8Array>; css4og: string }> | null = null;

function viewerAssets() {
  assetsPromise ??= (async () => {
    const get = async (u: string) => {
      const r = await fetch(u);
      if (!r.ok) throw new Error(`Couldn’t load ${u}`);
      return r;
    };
    const [js, css, fonts] = await Promise.all([
      get("/assets/viewer.js").then((r) => r.text()),
      get("/assets/viewer.css").then((r) => r.text()),
      Promise.all(FONT_NAMES.map(async (name) => ({ name, bytes: new Uint8Array(await (await get(`/assets/fonts/${name}`)).arrayBuffer()) }))),
    ]);
    const pngs = new Map<string, Uint8Array>();
    return { js, css, fonts, pngs, css4og: await fontCss(fonts), png: (svg: string) => pngs.get(svg) ?? new Uint8Array() };
  })();
  return assetsPromise;
}

let lastDownloads: { folder: Uint8Array; single: string } | null = null;

async function preparePublish() {
  const bundle = S.bundle!;
  const box = $("#downloads")!;
  try {
    const a = await viewerAssets();
    for (const [svg, w] of [[socialImageSvg(bundle), 1200], [badgeSvg(bundle), 1200]] as const) if (!a.pngs.has(svg)) a.pngs.set(svg, await svgToPng(svg, w, a.css4og));
    const folderFiles = selfHostFolder(bundle, S.files, a);
    const single = singleFileHtml(bundle, S.files, a);
    const frame = $<HTMLIFrameElement>("#preview");
    if (frame) frame.srcdoc = single;

    // Last line of defence: nothing cut, and no hidden person's name, may appear in any file.
    const secrets = [
      ...S.file.redactions.map((r) => r.quote.exact),
      ...S.people.filter((p) => S.file.visibility.people?.[p.name]?.hidden).map((p) => p.name),
    ].filter((s) => s.trim().length >= 4);
    const textFiles = [...folderFiles.filter((f) => !f.path.startsWith("fonts/")), { path: "single.html", bytes: new TextEncoder().encode(single) }];
    const hits = scanForSecrets(textFiles, secrets);
    if (hits.length) {
      box.innerHTML = `<div class="problem" role="alert"><strong>Download blocked.</strong> Something you cut still appears in ${esc(hits[0]!.file)}. This is a bug in Margins, not something you did. Nothing has been saved.</div>`;
      return;
    }
    lastDownloads = { folder: zipSync(Object.fromEntries(folderFiles.map((f) => [`${bundle.essay.slug}/${f.path}`, f.bytes]))), single };
    box.innerHTML = `<p class="ok">✓ Checked: nothing you cut appears in any file.</p>
      <button type="button" class="primary" data-act="dl-folder">Download page folder (.zip)</button>
      <button type="button" data-act="dl-single">Download single file (.html)</button>`;
    const host = $("#host");
    if (host) host.innerHTML = `<p class="hint">Or host it on Margins at margins.traviszane.com/@you/${esc(bundle.essay.slug)}. Only the page above is sent: no drafts, no cut list.</p><button type="button" data-act="publish">Publish on Margins</button>`;
  } catch (e) {
    box.innerHTML = `<div class="problem" role="alert">${errorHtml((e as Error).message)}</div>`;
  }
}

// Hosted publishing: sends only the redacted bundle, its images and the two social images.
async function publishHosted() {
  const host = $("#host")!;
  const say = (html: string) => (host.innerHTML = html);
  try {
    let m = await me();
    if (!m.signedIn) {
      say(`<p class="hint">Sign in to publish. This only shares your name and email with Margins, not your Drive.</p><div id="pub-signin"></div>`);
      await signInButton($("#pub-signin")!);
      m = await me();
    }
    const w = m.writer;
    if (!w || w.status === "rejected") return say(`<p class="hint">Hosting on Margins needs approval. <a href="/account/" target="_blank">Ask to publish</a>, then come back. Your work here is saved in this browser.</p>`);
    if (w.status === "pending") return say(`<p class="hint">Your request is waiting for approval. Meanwhile you can download the page.</p>`);
    if (w.status !== "approved") return say(`<p class="hint">Publishing isn’t available for this account. You can download the page and host it yourself.</p>`);
    say(`<p class="status" role="status">Publishing…</p>`);
    const a = await viewerAssets();
    const b64 = (u: Uint8Array) => {
      let x = "";
      for (let i = 0; i < u.length; i += 8192) x += String.fromCharCode(...u.subarray(i, i + 8192));
      return btoa(x);
    };
    const bundle = S.bundle!;
    const res = await call<{ url: string }>("/publish", {
      body: {
        bundle,
        media: S.files.filter((f) => f.path.startsWith("media/")).map((f) => ({ path: f.path, data: b64(f.bytes) })),
        og: b64(a.pngs.get(socialImageSvg(bundle)) ?? new Uint8Array()),
        badge: b64(a.pngs.get(badgeSvg(bundle)) ?? new Uint8Array()),
      },
    });
    const badge = `${res.url}badge.png`;
    say(`<p class="ok">✓ Published at <a href="${escA(res.url)}" target="_blank">${escA(res.url)}</a></p>
      <p class="hint">For the end of your Substack post: add the badge image <a href="${escA(badge)}" target="_blank">badge.png</a> and link it to the page, or paste this line:</p>
      <textarea readonly rows="2">See the process: ${escA(res.url)}</textarea>`);
  } catch (e) {
    const err = e as Error & { data?: { full?: boolean } };
    say(`<div class="problem" role="alert">${err.data?.full ? `${escA(err.message)} Use “Download page folder” above.` : errorHtml(err.message)}</div>`);
  }
}

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------------------------------------------------------------------------
// Events

function selectedText(): string {
  const sel = window.getSelection();
  const host = $("#draft-text");
  if (!sel || sel.isCollapsed || !host || !host.contains(sel.anchorNode) || !host.contains(sel.focusNode)) return "";
  return sel.toString().replace(/\s+/g, " ").trim();
}

function addCut(text: string) {
  if (!text) return;
  if (S.file.redactions.some((r) => r.quote.exact === text)) return;
  const id = `c${Date.now().toString(36)}`;
  S.file = { ...S.file, redactions: [...S.file.redactions, { id, scope: "everywhere", quote: { exact: text, prefix: "", suffix: "" } }] };
  rebuild();
  render();
}

function setVis(patch: Partial<RedactionFile["visibility"]>) {
  S.file = { ...S.file, visibility: { ...S.file.visibility, ...patch } };
  rebuild();
  render();
}

document.addEventListener("selectionchange", () => {
  const bar = $("#sel-bar");
  if (!bar) return;
  const t = selectedText();
  bar.hidden = !t;
  if (t) {
    const r = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
    bar.style.top = `${Math.max(8, r.top + window.scrollY - 52)}px`;
    bar.style.left = `${Math.max(8, r.left + window.scrollX)}px`;
  }
});

app.addEventListener("mousedown", (e) => {
  // Keep the selection when clicking the selection bar.
  if ((e.target as HTMLElement).closest("#sel-bar")) e.preventDefault();
});

app.addEventListener("click", async (e) => {
  const t = e.target as HTMLElement;
  const btn = t.closest("button");
  if (!btn) return;
  const d = btn.dataset;
  if (d.go) return go(d.go as View);
  if (d.act === "use-tabs") return chooseTabs([...S.tabPick]);
  if (d.act === "whole-doc") return chooseTabs([]);
  if (d.draft) {
    S.reviewDraft = Number(d.draft);
    return render();
  }
  if (d.uncut) {
    S.file = { ...S.file, redactions: S.file.redactions.filter((_, i) => i !== Number(d.uncut)) };
    rebuild();
    return render();
  }
  if (d.hideNote !== undefined) return setVis({ hiddenNoteQuotes: [...(S.file.visibility.hiddenNoteQuotes ?? []), d.hideNote] });
  if (d.unhideNote) return setVis({ hiddenNoteQuotes: (S.file.visibility.hiddenNoteQuotes ?? []).filter((_, i) => i !== Number(d.unhideNote)) });
  if (d.hideSrc !== undefined) return setVis({ hiddenSources: [...(S.file.visibility.hiddenSources ?? []), d.hideSrc] });
  if (d.unhideSrc) return setVis({ hiddenSources: (S.file.visibility.hiddenSources ?? []).filter((_, i) => i !== Number(d.unhideSrc)) });
  if (d.unfloor) return setVis({ floor: (S.file.visibility.floor ?? []).filter((_, i) => i !== Number(d.unfloor)) });
  switch (d.act) {
    case "demo":
      return startDemo();
    case "google":
      return startGoogle();
    case "load":
      return loadVersions();
    case "cut":
      return addCut(selectedText());
    case "floor": {
      const text = selectedText();
      if (text && !(S.file.visibility.floor ?? []).includes(text)) setVis({ floor: [...(S.file.visibility.floor ?? []), text] });
      return;
    }
    case "clear-sources":
      S.sourcesText = "";
      rebuild();
      return render();
    case "save-cuts":
      return download(`${S.meta.slug || "essay"}.margins-cuts.json`, JSON.stringify({ ...S.file, meta: S.meta, about: S.about }, null, 2), "application/json");
    case "publish":
      return publishHosted();
    case "dl-folder":
      if (lastDownloads) download(`${S.bundle!.essay.slug}-process.zip`, lastDownloads.folder as BlobPart, "application/zip");
      return;
    case "dl-single":
      if (lastDownloads) download(`${S.bundle!.essay.slug}-process.html`, lastDownloads.single, "text/html");
      return;
  }
});

app.addEventListener("change", async (e) => {
  const t = e.target as HTMLInputElement;
  const d = t.dataset;
  if (d.tabPick) {
    if (t.checked) S.tabPick.add(d.tabPick);
    else S.tabPick.delete(d.tabPick);
    return render();
  }
  if (d.section !== undefined) return toggleSection(d.section, t.checked);
  if (d.ver) {
    S.versions[Number(d.ver)]!.include = t.checked;
    save();
    return render();
  }
  if (d.personHide) {
    const people = { ...(S.file.visibility.people ?? {}) };
    people[d.personHide] = { ...people[d.personHide], hidden: t.checked };
    return setVis({ people });
  }
  if (d.hideDraft) {
    const hidden = new Set(S.file.visibility.hiddenDraftIds ?? []);
    if (t.checked) hidden.delete(d.hideDraft);
    else hidden.add(d.hideDraft);
    return setVis({ hiddenDraftIds: [...hidden] });
  }
  if (d.opt) return setVis({ [d.opt]: t.checked });
  if (d.personName) {
    const people = { ...(S.file.visibility.people ?? {}) };
    people[d.personName] = { ...people[d.personName], displayName: t.value.trim() || undefined };
    return setVis({ people });
  }
  if (d.label) {
    S.versions[Number(d.label)]!.label = t.value.trim();
    save();
    if (S.parsed.length) rebuild();
    return;
  }
  if (d.meta) {
    const key = d.meta as keyof EssayMeta;
    let v = t.value.trim();
    if (key === "slug") v = slugify(v);
    S.meta = { ...S.meta, [key]: v || undefined } as EssayMeta;
    if (key === "title" && !S.meta.slug) S.meta.slug = slugify(v);
    rebuild();
    return render();
  }
  if (t.matches("[data-about]")) {
    S.about = t.value;
    rebuild();
    return;
  }
  if (t.matches("[data-sources-file]") && t.files?.[0]) {
    S.sourcesText = await t.files[0].text();
    rebuild();
    return render();
  }
  if (t.matches("[data-cuts-file]") && t.files?.[0]) {
    try {
      const j = JSON.parse(await t.files[0].text());
      if (j.version !== 1 || !Array.isArray(j.redactions)) throw new Error();
      S.file = { version: 1, redactions: j.redactions, visibility: j.visibility ?? {} };
      if (j.meta) S.meta = j.meta;
      if (typeof j.about === "string") S.about = j.about;
      rebuild();
      render();
    } catch {
      fail("That file isn’t a Margins cut list.");
    }
  }
});

app.addEventListener("input", (e) => {
  const t = e.target as HTMLTextAreaElement;
  if (t.matches("[data-about]")) S.about = t.value;
});

render();

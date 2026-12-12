// Static HTML for a process page. Everything visible without JavaScript: the final essay with
// margin notes, stats, sources, the cutting-room floor, and a diff of the last revision.
// JavaScript (client/main.ts) adds the scrubber, hover cards and the compare controls.

import type { Bundle } from "../../../packages/core/src/types.js";
import { statsLine } from "../../../packages/core/src/og.js";
import { draftDiffHtml, draftHtml, esc, fmtDate, fmtNum, makeCtx, sourceCard, type Ctx } from "./markup.js";

/** Applies the saved theme before first paint. Its hash is in the CSP (apps/site/build.ts). */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("margins-theme");if(t)document.documentElement.dataset.theme=t}catch(e){}`;

export interface PageAssets {
  /** URL of the stylesheet, or inline CSS for single-file output. */
  css: { href: string } | { inline: string };
  js: { src: string } | { inline: string };
  /** Base for media (e.g. "" for same folder, or data: URIs resolved by the caller). */
  assetBase: string;
  /** Font preload hrefs (omitted for single-file). */
  preload?: string[];
  /** Social image: absolute URL if known, else relative "og.png". */
  ogImage?: string;
  /** Where "Margins" links to. */
  home?: string;
  /** Optional: allow writers to opt out of the AI-training opt-out. Default true. */
  noAI?: boolean;
  /** Hosted pages: link to report the page. */
  report?: string;
  /** Hosted pages: the writer's profile. */
  byline?: { name: string; href: string };
}

export function renderPage(bundle: Bundle, assets: PageAssets): string {
  const ctx = makeCtx(bundle);
  const e = bundle.essay;
  const last = bundle.drafts.length - 1;
  const title = `${e.title}: the process`;
  const description = e.description || `How "${e.title}" was written: ${statsLine(bundle)}.`;
  const og = assets.ogImage ?? (e.pageUrl ? new URL("og.png", e.pageUrl.endsWith("/") ? e.pageUrl : e.pageUrl + "/").href : "og.png");
  const noAI = assets.noAI !== false;
  const home = assets.home ?? "/";

  const head = [
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`,
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    e.pageUrl ? `<link rel="canonical" href="${esc(e.pageUrl)}">` : "",
    `<meta property="og:type" content="article">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:image" content="${esc(og)}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${esc(`${e.title}. ${statsLine(bundle)}`)}">`,
    e.pageUrl ? `<meta property="og:url" content="${esc(e.pageUrl)}">` : "",
    `<meta name="twitter:card" content="summary_large_image">`,
    noAI ? `<meta name="robots" content="noai, noimageai">` : "",
    noAI ? `<meta name="tdm-reservation" content="1">` : "",
    `<meta name="color-scheme" content="light dark">`,
    `<meta name="theme-color" content="#f7f3ea" media="(prefers-color-scheme: light)">`,
    `<meta name="theme-color" content="#14120e" media="(prefers-color-scheme: dark)">`,
    ...(assets.preload ?? []).map((h) => `<link rel="preload" href="${esc(h)}" as="font" type="font/woff2" crossorigin>`),
    "href" in assets.css ? `<link rel="stylesheet" href="${esc(assets.css.href)}">` : `<style>${(assets.css as { inline: string }).inline}</style>`,
    `<script>${THEME_SCRIPT}</script>`,
  ]
    .filter(Boolean)
    .join("\n");

  const s = bundle.stats;
  const stat = (n: string | number, label: string) => `<div class="stat"><dt>${label}</dt><dd>${typeof n === "number" ? fmtNum(n) : n}</dd></div>`;
  const stats = [
    stat(s.drafts, s.drafts === 1 ? "draft" : "drafts"),
    s.days ? stat(s.days, s.days === 1 ? "day" : "days") : "",
    stat(s.wordsWritten, "words written"),
    stat(s.wordsKept, "words kept"),
    s.notes ? stat(s.notes, s.notes === 1 ? "note" : "notes") : "",
    s.sources ? stat(s.sources, s.sources === 1 ? "source" : "sources") : "",
  ].join("");

  const finalDraft = bundle.drafts[last]!;
  const prev = bundle.drafts[last - 1];

  const ticks = bundle.timeline
    .map((t, i) => {
      const max = Math.max(...bundle.timeline.map((x) => x.words), 1);
      return `<li style="--h:${Math.max(0.12, t.words / max).toFixed(3)}" data-i="${i}"><span class="tick-label">${esc(t.label)}</span><span class="tick-date">${fmtDate(t.date)}</span></li>`;
    })
    .join("");

  const draftOptions = (sel: number) =>
    bundle.drafts.map((d, i) => `<option value="${i}"${i === sel ? " selected" : ""}>${esc(d.label)} · ${fmtDate(d.date)}</option>`).join("");

  const body = `
<a class="skip" href="#essay">Skip to the essay</a>
<header class="topbar">
  <a class="brand" href="${esc(home)}">Margins</a>
  <nav class="top-links">
    ${e.url ? `<a class="essay-link" href="${esc(e.url)}" target="_blank" rel="noopener">Read the essay<span aria-hidden="true"> ↗</span></a>` : ""}
    <button type="button" class="theme-toggle" aria-label="Switch between light and dark" title="Light / dark"><span aria-hidden="true"></span></button>
  </nav>
</header>

<main>
  <section class="masthead">
    <p class="kicker">The process behind</p>
    <h1>${esc(e.title)}</h1>
    <p class="dates">${fmtDate(bundle.drafts[0]?.date, true)} – ${fmtDate(e.published, true)}</p>
    <dl class="stats">${stats}</dl>
    ${e.about ? `<div class="about"><p class="about-label">About this essay’s process</p><p>${esc(e.about)}</p></div>` : ""}
  </section>

  <nav class="sections" aria-label="Sections">
    <a href="#essay">Read</a>
    ${bundle.drafts.length > 1 ? `<a href="#compare">Compare drafts</a>` : ""}
    ${bundle.sources.length ? `<a href="#sources">Sources</a>` : ""}
    ${bundle.floor.length ? `<a href="#floor">Cutting room floor</a>` : ""}
  </nav>

  <section class="reader" aria-label="The essay and its drafts">
    <p class="draft-status" aria-live="polite"><span class="ds-label">${esc(finalDraft.label)}</span><span class="ds-date">${fmtDate(finalDraft.date)}</span><span class="ds-delta"></span></p>
    <article id="essay" class="essay" tabindex="-1">
${draftHtml(ctx, last, { showChanges: false, margins: true, assetBase: assets.assetBase, skipLeadingTitle: true })}
    </article>
  </section>

  ${
    bundle.drafts.length > 1
      ? `<div class="scrubber" role="group" aria-label="Timeline">
    <button type="button" class="play" aria-label="Play the drafts in order" data-state="paused"><span aria-hidden="true"></span></button>
    <div class="track">
      <ol class="ticks" aria-hidden="true">${ticks}</ol>
      <input type="range" class="range" min="0" max="${last}" step="1" value="${last}" aria-label="Draft" aria-valuetext="${esc(finalDraft.label)}, ${fmtDate(finalDraft.date)}">
    </div>
  </div>`
      : ""
  }

  ${
    bundle.drafts.length > 1 && prev
      ? `<section id="compare" class="compare" aria-labelledby="compare-h">
    <h2 id="compare-h">Compare drafts</h2>
    <form class="compare-controls">
      <label>From <select name="a">${draftOptions(last - 1)}</select></label>
      <label>To <select name="b">${draftOptions(last)}</select></label>
      <fieldset class="seg"><legend class="sr">Layout</legend>
        <label><input type="radio" name="layout" value="inline" checked> Inline</label>
        <label><input type="radio" name="layout" value="split"> Side by side</label>
      </fieldset>
    </form>
    <p class="compare-legend"><ins>added</ins> <del>cut</del></p>
    <div class="compare-out" data-layout="inline">${draftDiffHtml(prev, finalDraft, "inline", e.title)}</div>
  </section>`
      : ""
  }

  ${bundle.sources.length ? sourcesSection(ctx) : ""}
  ${bundle.floor.length ? floorSection(ctx) : ""}
</main>

<footer class="footer">
  <p>“${esc(e.title)}” and this process page © its author. All rights reserved.${noAI ? " Not for AI training." : ""}</p>
  <p>${assets.byline ? `By <a href="${esc(assets.byline.href)}">${esc(assets.byline.name)}</a>. ` : ""}Made with <a href="${esc(home)}">Margins</a>, an open-source tool for showing your work.${assets.report ? ` <a href="${esc(assets.report)}">Report this page</a>` : ""}</p>
</footer>

<div class="card" role="dialog" aria-modal="false" hidden><button type="button" class="card-close" aria-label="Close">×</button><div class="card-body"></div></div>
<script type="application/json" id="margins-data">${jsonForHtml(bundle)}</script>
${"src" in assets.js ? `<script src="${esc(assets.js.src)}" defer></script>` : `<script>${assets.js.inline}</script>`}`;

  return `<!doctype html>\n<html lang="en">\n<head>\n${head}\n</head>\n<body>${body}\n</body>\n</html>\n`;
}

function sourcesSection(ctx: Ctx): string {
  const items = ctx.bundle.sources
    .map((s, i) => {
      const n = i + 1;
      const final = ctx.bundle.drafts[ctx.bundle.drafts.length - 1]!;
      const passages = s.citations.filter((c) => c.draftId === final.id).length;
      return `<li class="source" id="source-${n}"><span class="src-n">${n}</span><div>${sourceCard(ctx, s.id).replace(/<p class="card-kicker">.*?<\/p>/, "")}${s.passage ? `<p class="src-passage">Supports “${esc(s.passage)}”</p>` : ""}${passages ? `<button type="button" class="show-passages" data-sources="${s.id}">Show ${passages === 1 ? "the passage" : `${passages} passages`}</button>` : ""}</div></li>`;
    })
    .join("");
  return `<section id="sources" class="sources" aria-labelledby="sources-h"><h2 id="sources-h">Sources</h2><ol>${items}</ol></section>`;
}

function floorSection(ctx: Ctx): string {
  const items = ctx.bundle.floor
    .map((f) => {
      const d = ctx.bundle.drafts[ctx.draftIndex.get(f.draftId) ?? 0]!;
      return `<li><blockquote>${esc(f.text)}</blockquote><p class="floor-meta">${esc(d.label)} · ${fmtDate(d.date)}</p></li>`;
    })
    .join("");
  return `<section id="floor" class="floor" aria-labelledby="floor-h"><h2 id="floor-h">Cutting room floor</h2><p class="floor-intro">Passages that didn’t make it, kept here by the writer.</p><ul>${items}</ul></section>`;
}

/** JSON safe inside <script>: no "</script>" or "<!--" break-outs. */
export function jsonForHtml(v: unknown): string {
  return JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

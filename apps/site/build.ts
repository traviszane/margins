// make build → dist/: the Margins site (index, /demo, /<slug>/ for every essays/<slug>/), ready for
// Cloudflare Pages. Only redacted bundles (process.json + media) are read from essays/.

import { build as esbuild } from "esbuild";
import { createHash } from "node:crypto";
import { THEME_SCRIPT } from "../viewer/src/render.js";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Bundle, OutputFile } from "../../packages/core/src/types.js";
import { sitePageFiles, selfHostFolder, singleFileHtml, ROBOTS, type ViewerAssets } from "../viewer/src/package.js";
import { esc, fmtDate } from "../viewer/src/markup.js";
import { statsLine } from "../../packages/core/src/og.js";
import { svgToPng } from "./og-png.js";
import { demoBundle } from "../../samples/demo-essay.js";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIST = join(ROOT, "dist");

export const FONT_FILES = [
  ["@fontsource-variable/newsreader/files/newsreader-latin-opsz-normal.woff2", "newsreader-latin-opsz-normal.woff2"],
  ["@fontsource-variable/newsreader/files/newsreader-latin-ext-opsz-normal.woff2", "newsreader-latin-ext-opsz-normal.woff2"],
  ["@fontsource-variable/newsreader/files/newsreader-latin-opsz-italic.woff2", "newsreader-latin-opsz-italic.woff2"],
  ["@fontsource-variable/inter/files/inter-latin-wght-normal.woff2", "inter-latin-wght-normal.woff2"],
  ["@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2", "inter-latin-ext-wght-normal.woff2"],
] as const;

export async function viewerAssets(): Promise<ViewerAssets> {
  const out = await esbuild({
    entryPoints: [join(ROOT, "apps/viewer/src/client/main.ts")],
    bundle: true,
    minify: true,
    format: "iife",
    target: "es2020",
    write: false,
    legalComments: "none",
  });
  return {
    js: out.outputFiles[0]!.text,
    css: readFileSync(join(ROOT, "apps/viewer/src/styles.css"), "utf8"),
    fonts: FONT_FILES.map(([src, name]) => ({ name, bytes: readFileSync(join(ROOT, "node_modules", src)) })),
    png: (svg, width) => svgToPng(svg, ROOT, width),
  };
}

function writeFiles(dir: string, files: OutputFile[]) {
  for (const f of files) {
    const p = join(dir, f.path);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, f.bytes);
  }
}

function loadEssays(): { bundle: Bundle; files: OutputFile[] }[] {
  const dir = join(ROOT, "essays");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, "process.json")))
    .map((d) => {
      const base = join(dir, d.name);
      const bundle = JSON.parse(readFileSync(join(base, "process.json"), "utf8")) as Bundle;
      const media = existsSync(join(base, "media"))
        ? readdirSync(join(base, "media")).map((m) => ({ path: `media/${m}`, bytes: readFileSync(join(base, "media", m)) }))
        : [];
      return { bundle, files: media };
    });
}

const RESERVED = new Set(["assets", "studio", "admin", "api", "demo", "about", "privacy", "terms", "u"]);

export async function buildSite({ includeExports = false } = {}) {
  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(join(DIST, "assets", "fonts"), { recursive: true });
  const a = await viewerAssets();
  writeFileSync(join(DIST, "assets", "viewer.js"), a.js);
  writeFileSync(join(DIST, "assets", "viewer.css"), a.css);
  for (const f of a.fonts) writeFileSync(join(DIST, "assets", "fonts", f.name), f.bytes);
  const preload = ["/assets/fonts/newsreader-latin-opsz-normal.woff2"];

  const demo = demoBundle();
  writeFiles(join(DIST, "demo"), sitePageFiles(demo.bundle, demo.files, a, { assetsBase: "/assets/", home: "/", preload }));
  if (includeExports) {
    writeFiles(join(DIST, "_exports", "demo-folder"), selfHostFolder(demo.bundle, demo.files, a));
    writeFileSync(join(DIST, "_exports", "demo.html"), singleFileHtml(demo.bundle, demo.files, a));
  }

  const essays = loadEssays().sort((x, y) => y.bundle.essay.published.localeCompare(x.bundle.essay.published));
  for (const e of essays) {
    const slug = e.bundle.essay.slug;
    if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(slug) || RESERVED.has(slug)) throw new Error(`Bad or reserved slug: ${slug}`);
    writeFiles(join(DIST, slug), sitePageFiles(e.bundle, e.files, a, { assetsBase: "/assets/", home: "/", preload }));
  }

  await buildStudioSpike(a);

  writeFileSync(join(DIST, "index.html"), indexHtml(essays.map((e) => e.bundle), demo.bundle));
  writeFileSync(join(DIST, "robots.txt"), ROBOTS);
  writeFileSync(join(DIST, "_headers"), HEADERS());
  writeFileSync(join(DIST, "404.html"), notFound());
  cpSync(join(ROOT, "apps/site/public"), DIST, { recursive: true });
  return { essays: essays.length };
}

/** Google OAuth client ID, browser API key and project number. Public by design, but kept in .env. */
function googleConfig() {
  const env: Record<string, string> = { ...process.env } as Record<string, string>;
  const file = join(ROOT, ".env");
  if (existsSync(file))
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*"?([^"]*)"?\s*$/);
      if (m && !env[m[1]!]) env[m[1]!] = m[2]!;
    }
  return { clientId: env.GOOGLE_CLIENT_ID ?? "", apiKey: env.GOOGLE_API_KEY ?? "", appId: env.GOOGLE_APP_ID ?? "" };
}

async function buildStudioSpike(_a: ViewerAssets) {
  const dir = join(DIST, "studio", "spike");
  mkdirSync(dir, { recursive: true });
  const js = await esbuild({ entryPoints: [join(ROOT, "apps/studio/src/spike.ts")], bundle: true, minify: true, format: "iife", target: "es2020", write: false });
  writeFileSync(join(dir, "spike.js"), js.outputFiles[0]!.text);
  const html = readFileSync(join(ROOT, "apps/studio/spike.html"), "utf8").replace("__GOOGLE__", JSON.stringify(googleConfig()).replace(/</g, "\\u003c"));
  writeFileSync(join(dir, "index.html"), html);
}

const HEADERS = () => `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: interest-cohort=(), browsing-topics=(), camera=(), microphone=(), geolocation=()
  X-Robots-Tag: noai, noimageai
  tdm-reservation: 1
  Content-Security-Policy: default-src 'self'; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'sha256-${createHash("sha256").update(THEME_SCRIPT).digest("base64")}'; connect-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'

/studio/*
  ! Content-Security-Policy
  Content-Security-Policy: default-src 'self'; img-src 'self' data: https://*.googleusercontent.com https://*.gstatic.com; font-src 'self'; style-src 'self' 'unsafe-inline' https://accounts.google.com; script-src 'self' 'unsafe-inline' https://apis.google.com https://accounts.google.com; frame-src https://docs.google.com https://accounts.google.com https://content.googleapis.com; connect-src https://www.googleapis.com https://docs.google.com https://*.googleusercontent.com https://accounts.google.com; frame-ancestors 'none'; base-uri 'self'; form-action 'none'

/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;

function indexHtml(essays: Bundle[], demo: Bundle): string {
  const item = (b: Bundle, href: string) =>
    `<li><a href="${esc(href)}"><span class="ix-title">${esc(b.essay.title)}</span><span class="ix-meta">${fmtDate(b.essay.published, true)} · ${esc(statsLine(b))}</span></a></li>`;
  const list = essays.length
    ? `<ol class="ix-list">${essays.map((b) => item(b, `/${b.essay.slug}/`)).join("")}</ol>`
    : `<p class="ix-empty">The first process page is on its way. Meanwhile, <a href="/demo/">see a demo</a>.</p>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Margins: process pages for essays</title>
<meta name="description" content="See how an essay was written: drafts, edits, margin notes and sources, with anything private cut first.">
<meta property="og:title" content="Margins"><meta property="og:description" content="Process pages for essays: drafts, edits, notes and sources.">
<meta property="og:image" content="/demo/og.png"><meta name="twitter:card" content="summary_large_image">
<meta name="robots" content="noai, noimageai"><meta name="color-scheme" content="light dark">
<link rel="preload" href="/assets/fonts/newsreader-latin-opsz-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/viewer.css"><link rel="stylesheet" href="/site.css">
<script>${THEME_SCRIPT}</script>
</head><body class="index">
<header class="topbar"><a class="brand" href="/">Margins</a><nav class="top-links"><a class="essay-link" href="https://sleepover.life">Sleepover</a></nav></header>
<main>
  <section class="masthead">
    <p class="kicker">Margins</p>
    <h1>The process behind the essays.</h1>
    <p class="ix-lede">Each page shows how an essay came to be: the drafts, the edits, the notes in the margins and the sources, with anything private cut out first.</p>
  </section>
  <section class="ix-section"><h2>Process pages</h2>${list}</section>
  <section class="ix-section make"><h2>Make your own</h2>
    <p>Margins is free and open source. Connect a Google Doc, review every draft, cut anything you’d rather keep private, and publish a page like these. Your drafts stay on your computer.</p>
    <p class="ix-links"><a href="/demo/">See a demo</a> · <a href="/studio/">Open the studio</a> · <a href="https://github.com/traviszane/margins">GitHub</a></p>
  </section>
</main>
<footer class="footer"><p>Essays and process pages © their writers. All rights reserved. Not for AI training.</p><p>Margins is open source under the MIT license.</p></footer>
</body></html>
`;
  void demo;
}

function notFound(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not found · Margins</title><link rel="stylesheet" href="/assets/viewer.css"><link rel="stylesheet" href="/site.css"></head><body class="index"><header class="topbar"><a class="brand" href="/">Margins</a></header><main><section class="masthead"><p class="kicker">404</p><h1>Nothing in these margins.</h1><p class="ix-lede"><a href="/">Back to the process pages</a></p></section></main></body></html>`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const t = Date.now();
  buildSite({ includeExports: process.argv.includes("--exports") }).then((r) => console.log(`Built dist/ (${r.essays} essays + demo) in ${Date.now() - t} ms`));
}

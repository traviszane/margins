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
import { FAVICON_SVG, ICON_LINKS, SITE_OG_SVG, pngToIco } from "./brand.js";
import { FONT_NAMES } from "../viewer/src/fonts.js";
import { demoBundle } from "../../samples/demo-essay.js";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIST = join(ROOT, "dist");

export const FONT_FILES = FONT_NAMES.map((name) => [`${name.startsWith("inter") ? "@fontsource-variable/inter" : "@fontsource-variable/newsreader"}/files/${name}`, name] as const);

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

  await buildStudio();
  await buildAppPage("account", "apps/account/src/account.ts", "Your account");
  await buildAppPage("account/report", "apps/account/src/report.ts", "Report a page");
  await buildAppPage("admin", "apps/admin/src/admin.ts", "Admin");
  await buildAppPage("disconnect", "apps/account/src/disconnect.ts", "Disconnect & erase all data");

  writeFileSync(join(DIST, "index.html"), indexHtml(essays.map((e) => e.bundle), demo.bundle));
  writeFileSync(join(DIST, "robots.txt"), ROBOTS);
  // Only the server's routes run Functions; everything else is static.
  writeFileSync(join(DIST, "_routes.json"), JSON.stringify({ version: 1, include: ["/api/*", "/@*"], exclude: [] }));
  writeFileSync(join(DIST, "_headers"), HEADERS());
  writeFileSync(join(DIST, "404.html"), notFound());
  cpSync(join(ROOT, "apps/site/public"), DIST, { recursive: true });
  writeFileSync(join(DIST, "favicon.svg"), FAVICON_SVG);
  writeFileSync(join(DIST, "favicon.ico"), pngToIco(svgToPng(FAVICON_SVG, ROOT, 32), 32));
  writeFileSync(join(DIST, "apple-touch-icon.png"), svgToPng(FAVICON_SVG.replace('rx="13"', 'rx="0"'), ROOT, 180));
  writeFileSync(join(DIST, "og.png"), svgToPng(SITE_OG_SVG, ROOT, 1200));
  versionAssets(DIST);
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

async function bundleJs(entry: string): Promise<string> {
  const out = await esbuild({ entryPoints: [join(ROOT, entry)], bundle: true, minify: true, format: "iife", target: "es2020", write: false, legalComments: "none" });
  return out.outputFiles[0]!.text;
}

const googleScriptBody = () => `window.MARGINS_GOOGLE=${JSON.stringify(googleConfig()).replace(/</g, "\\u003c")};`;
const googleScript = () => `<script>${googleScriptBody()}</script>`;
const googleScriptHash = () => `'sha256-${createHash("sha256").update(googleScriptBody()).digest("base64")}'`;

async function buildStudio() {
  const dir = join(DIST, "studio");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "studio.js"), await bundleJs("apps/studio/src/studio.ts"));
  writeFileSync(join(dir, "studio.css"), readFileSync(join(ROOT, "apps/studio/studio.css")));
  const html = readFileSync(join(ROOT, "apps/studio/index.html"), "utf8").replace("<script>window.MARGINS_GOOGLE=__GOOGLE__;</script>", googleScript());
  writeFileSync(join(dir, "index.html"), html);
}

/** Small signed-in pages: /account/, /account/report/, /admin/. */
async function buildAppPage(path: string, entry: string, title: string) {
  const dir = join(DIST, path);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "app.js"), await bundleJs(entry));
  writeFileSync(
    join(dir, "index.html"),
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Margins</title><meta name="robots" content="noindex, noai, noimageai"><meta name="color-scheme" content="light dark">
<link rel="stylesheet" href="/assets/viewer.css"><link rel="stylesheet" href="/studio/studio.css"></head>
<body class="studio"><header class="topbar"><a class="brand" href="/">Margins</a><span class="top-note"><a href="/studio/">Studio</a> · <a href="/account/">Account</a></span></header>
<main id="app"><p class="status">Loading…</p></main><footer class="footer"><p><a href="/terms/">Terms</a> · <a href="/privacy/">Privacy</a> · <a href="/disconnect/">Disconnect & erase all data</a></p></footer>${googleScript()}<script src="app.js"></script></body></html>`,
  );
}

const APP_CSP = () =>
  `default-src 'self'; img-src 'self' data: https://*.googleusercontent.com https://*.gstatic.com; font-src 'self' data:; style-src 'self' 'unsafe-inline' https://accounts.google.com; script-src 'self' ${googleScriptHash()} https://accounts.google.com; frame-src https://accounts.google.com; connect-src 'self' https://accounts.google.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`;

const HEADERS = () => `/*
  X-Content-Type-Options: nosniff
  Strict-Transport-Security: max-age=31536000
  X-Frame-Options: DENY
  Cross-Origin-Opener-Policy: same-origin-allow-popups
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: interest-cohort=(), browsing-topics=(), camera=(), microphone=(), geolocation=()
  X-Robots-Tag: noai, noimageai
  tdm-reservation: 1
  Content-Security-Policy: default-src 'self'; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'sha256-${createHash("sha256").update(THEME_SCRIPT).digest("base64")}'; connect-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'

/studio/*
  ! Content-Security-Policy
  Content-Security-Policy: default-src 'self'; img-src 'self' data: blob: https://*.googleusercontent.com https://*.gstatic.com https://ssl.gstatic.com; font-src 'self' data:; style-src 'self' 'unsafe-inline' https://accounts.google.com; script-src 'self' ${googleScriptHash()} https://apis.google.com https://accounts.google.com; frame-src https://docs.google.com https://accounts.google.com https://content.googleapis.com; connect-src 'self' https://www.googleapis.com https://docs.googleapis.com https://docs.google.com https://*.googleusercontent.com https://accounts.google.com; frame-ancestors 'none'; base-uri 'self'; form-action 'none'

/account/*
  ! Content-Security-Policy
  Content-Security-Policy: ${APP_CSP()}

/disconnect/*
  ! Content-Security-Policy
  Content-Security-Policy: ${APP_CSP()}

/admin/*
  ! Content-Security-Policy
  Content-Security-Policy: ${APP_CSP()}
  X-Robots-Tag: noindex

/assets/*
  Cache-Control: public, max-age=3600
`;

/** Looping sketch around "process" on the home page: an outline, scribbles, an eraser, then lines
 *  of a paragraph, then it fades. Decorative only (aria-hidden); still for reduced motion. */
const PROCESS_BOX = `<svg class="proc-box" width="1" height="1" fill="none" aria-hidden="true" focusable="false" viewBox="0 0 100 100" preserveAspectRatio="none"><rect class="pa-outline" x="1" y="1" width="98" height="98" rx="3" pathLength="1"/></svg>`;
const PROCESS_SIDE = `<svg class="proc-side" width="1" height="1" fill="none" aria-hidden="true" focusable="false" viewBox="0 0 450 100" preserveAspectRatio="xMinYMid meet"><g class="pa-all"><g><path class="pa-scrib s1" pathLength="1" d="M18 62 C 34 28, 52 88, 70 52 S 104 26, 122 66 S 158 90, 176 46 S 210 24, 230 64 S 266 86, 286 48 S 318 30, 340 60"/><path class="pa-scrib s2" pathLength="1" d="M30 44 C 60 74, 86 30, 112 56 S 150 78, 170 40 C 190 70, 222 76, 246 42 S 290 36, 318 72"/></g><g class="pa-eraser"><g class="pa-eraser-body"><rect x="-30" y="-20" width="60" height="40" rx="7"/><line x1="-10" y1="-20" x2="-10" y2="20"/></g></g><path class="pa-line l1" pathLength="1" d="M20 34 H 410"/><path class="pa-line l2" pathLength="1" d="M20 56 H 428"/><path class="pa-line l3" pathLength="1" d="M20 78 H 260"/></g></svg>`;

/** Adds ?v=<content hash> to every local .css/.js link in dist/*.html, so browsers fetch a file
 *  again whenever it changes instead of using a stale cached copy. */
function versionAssets(dir: string, root = dir) {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, name.name);
    if (name.isDirectory()) versionAssets(path, root);
    else if (name.name.endsWith(".html")) {
      const html = readFileSync(path, "utf8");
      const withIcons = html.includes('rel="icon"') ? html : html.replace(/<meta charset="utf-8">/i, (m) => m + ICON_LINKS);
      const out = withIcons.replace(/\b(href|src)="([^"?#:]+\.(?:css|js))"/g, (m, attr: string, url: string) => {
        const file = url.startsWith("/") ? join(root, url) : join(dirname(path), url);
        if (!existsSync(file)) return m;
        const v = createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 10);
        return `${attr}="${url}?v=${v}"`;
      });
      if (out !== html) writeFileSync(path, out);
    }
  }
}

function indexHtml(essays: Bundle[], demo: Bundle): string {
  const item = (b: Bundle, href: string) =>
    `<li><a href="${esc(href)}"><span class="ix-title">${esc(b.essay.title)}</span><span class="ix-meta">${fmtDate(b.essay.published, true)} · ${esc(statsLine(b))}</span></a></li>`;
  const list = essays.length
    ? `<ol class="ix-list">${essays.map((b) => item(b, `/${b.essay.slug}/`)).join("")}</ol>`
    : `<p class="ix-empty">The first process page is on its way. Meanwhile, <a href="/demo/">see a demo</a>.</p>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Margins: share the process behind your writing</title>
<meta name="description" content="Share the process behind your writing: the drafts, the edits, the sources, and all of the notes in the margins.">
<meta property="og:title" content="Margins"><meta property="og:description" content="Share the process behind your writing: the drafts, the edits, the sources, and all of the notes in the margins.">
<meta property="og:image" content="https://margins.traviszane.com/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="Margins: share the process behind your writing."><meta property="og:url" content="https://margins.traviszane.com/"><meta property="og:type" content="website"><meta name="twitter:card" content="summary_large_image">
<meta name="robots" content="noai, noimageai"><meta name="color-scheme" content="light dark">
<link rel="preload" href="/assets/fonts/newsreader-latin-opsz-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/viewer.css"><link rel="stylesheet" href="/site.css">
<script>${THEME_SCRIPT}</script>
</head><body class="index">
<header class="topbar"><a class="brand" href="/">Margins</a><nav class="top-links"><a class="essay-link" href="https://sleepover.life">Sleepover</a></nav></header>
<main>
  <section class="masthead">
    <p class="kicker">Margins · by <a href="https://substack.com/@traviszane">Travis Zane</a></p>
    <h1 class="hero-h1"><span class="h1-l1"><span>Share the&nbsp;</span><span class="proc">process${PROCESS_BOX}</span><span class="proc-space" aria-hidden="true">${PROCESS_SIDE}</span></span> <span class="h1-l2">behind your writing.</span></h1>
    <p class="ix-lede">Margins allows writers to demystify the writing process by illustrating how a written work came to be: the drafts, the edits, the sources, and all of the notes in the margins.</p>
    <p class="ix-lede">Take any essay, story, or article you’ve written<sup>*</sup> and create a living, shareable artifact that traces its every evolution.</p>
    <p class="ix-footnote"><sup>*</sup>In Google Docs—more formats coming soon!</p>
  </section>
  <section class="ix-section"><h2>Process pages</h2>${list}</section>
  <section class="ix-section make"><h2>Make your own</h2>
    <p>Margins is free and open source. Connect a Google Doc, review every draft, cut anything you’d rather keep private, and publish a page like these. Your drafts stay on your computer.</p>
    <p class="ix-links"><a href="/demo/">See a demo</a> · <a href="/studio/">Open the studio</a> · <a href="/account/">Request to publish here</a> · <a href="https://github.com/traviszane/margins">GitHub</a></p>
  </section>
</main>
<footer class="footer"><p>Made by <a href="https://traviszane.com">Travis Zane</a>. Essays and process pages © their writers. All rights reserved. Not for AI training.</p><p>Margins is open source under the MIT license. <a href="/terms/">Terms</a> · <a href="/privacy/">Privacy</a> · <a href="/disconnect/">Disconnect & erase all data</a></p></footer>
</body></html>
`.replace(/<a ([^>]*?)href="(https?:\/\/[^"]*)"/g, '<a $1href="$2" target="_blank" rel="noopener"'); // links to other sites open a new tab
  void demo;
}

function notFound(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not found · Margins</title><link rel="stylesheet" href="/assets/viewer.css"><link rel="stylesheet" href="/site.css"></head><body class="index"><header class="topbar"><a class="brand" href="/">Margins</a></header><main><section class="masthead"><p class="kicker">404</p><h1>Nothing in these margins.</h1><p class="ix-lede"><a href="/">Back to the process pages</a></p></section></main></body></html>`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const t = Date.now();
  buildSite({ includeExports: process.argv.includes("--exports") }).then((r) => console.log(`Built dist/ (${r.essays} essays + demo) in ${Date.now() - t} ms`));
}

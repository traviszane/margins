// Turn a Bundle into shippable files: a hosted page (site), a self-contained folder any writer
// can host anywhere, or a single HTML file. Pure: callers supply the built viewer JS/CSS and fonts.

import type { Bundle, OutputFile } from "../../../packages/core/src/types.js";
import { socialImageSvg } from "../../../packages/core/src/og.js";
import { badgeSvg } from "./badge.js";
import { jsonForHtml, renderPage } from "./render.js";

export interface ViewerAssets {
  js: string;
  css: string;
  /** woff2 fonts referenced by the CSS as fonts/<name>. */
  fonts: { name: string; bytes: Uint8Array }[];
  /** SVG → PNG renderer (resvg in Node, resvg-wasm in the browser). */
  png: (svg: string, width?: number) => Uint8Array;
}

const enc = new TextEncoder();
const text = (path: string, s: string): OutputFile => ({ path, bytes: enc.encode(s) });

function bundleMedia(files: OutputFile[]): OutputFile[] {
  return files.filter((f) => f.path.startsWith("media/"));
}

/** Files for /<slug>/ on the Margins site; shared assets live at /assets/. */
export function sitePageFiles(bundle: Bundle, files: OutputFile[], a: Pick<ViewerAssets, "png">, opt: { assetsBase: string; home: string; preload: string[] }): OutputFile[] {
  const html = renderPage(bundle, {
    css: { href: `${opt.assetsBase}viewer.css` },
    js: { src: `${opt.assetsBase}viewer.js` },
    assetBase: "",
    preload: opt.preload,
    home: opt.home,
  });
  return [
    text("index.html", html),
    text("process.json", JSON.stringify(bundle, null, 2)),
    { path: "og.png", bytes: a.png(socialImageSvg(bundle)) },
    { path: "badge.png", bytes: a.png(badgeSvg(bundle), 1200) },
    ...bundleMedia(files),
  ];
}

/** A folder a writer can drop on Netlify, GitHub Pages or their own site. */
export function selfHostFolder(bundle: Bundle, files: OutputFile[], a: ViewerAssets): OutputFile[] {
  const html = renderPage(bundle, {
    css: { href: "viewer.css" },
    js: { src: "viewer.js" },
    assetBase: "",
    preload: ["fonts/newsreader-latin-opsz-normal.woff2"],
    home: "https://margins.traviszane.com/",
  });
  return [
    text("index.html", html),
    text("viewer.css", a.css),
    text("viewer.js", a.js),
    ...a.fonts.map((f) => ({ path: `fonts/${f.name}`, bytes: f.bytes })),
    text("process.json", JSON.stringify(bundle, null, 2)),
    { path: "og.png", bytes: a.png(socialImageSvg(bundle)) },
    { path: "badge.png", bytes: a.png(badgeSvg(bundle), 1200) },
    text("robots.txt", ROBOTS),
    text("README.txt", README),
    ...bundleMedia(files),
  ];
}

/** One HTML file with everything inlined (fonts, images). The social image can't be inlined. */
export function singleFileHtml(bundle: Bundle, files: OutputFile[], a: ViewerAssets): string {
  const b64 = (bytes: Uint8Array) => {
    let s = "";
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(s);
  };
  let css = a.css;
  for (const f of a.fonts) css = css.split(`url("fonts/${f.name}")`).join(`url("data:font/woff2;base64,${b64(f.bytes)}")`);
  // Images: rewrite media/ paths in the bundle to data: URIs before rendering.
  const media = new Map(bundleMedia(files).map((f) => [f.path, `data:${mimeOf(f.path)};base64,${b64(f.bytes)}`]));
  const inlined: Bundle = JSON.parse(JSON.stringify(bundle));
  for (const d of inlined.drafts) for (const blk of d.blocks) if (blk.image) blk.image.mediaId = media.get(blk.image.mediaId) ?? "";
  return renderPage(inlined, {
    css: { inline: css.replace(/<\/style/gi, "<\\/style") },
    js: { inline: a.js.replace(/<\/script/gi, "<\\/script") },
    assetBase: "",
    ogImage: bundle.essay.pageUrl ? undefined : "",
    home: "https://margins.traviszane.com/",
  });
}

function mimeOf(path: string): string {
  const ext = path.split(".").pop();
  return ext === "jpg" ? "image/jpeg" : `image/${ext}`;
}

export const AI_CRAWLERS = [
  "GPTBot", "ChatGPT-User", "OAI-SearchBot", "ClaudeBot", "Claude-Web", "anthropic-ai", "CCBot", "Google-Extended",
  "Applebot-Extended", "PerplexityBot", "Perplexity-User", "Bytespider", "meta-externalagent", "Meta-ExternalFetcher",
  "FacebookBot", "Amazonbot", "cohere-ai", "cohere-training-data-crawler", "Diffbot", "ImagesiftBot", "Omgilibot",
  "Omgili", "Timpibot", "YouBot", "AI2Bot", "Ai2Bot-Dolma", "PetalBot", "Scrapy", "img2dataset", "DuckAssistBot",
];

export const ROBOTS =
  `# Writers own their work. No AI training.\n` +
  AI_CRAWLERS.map((ua) => `User-agent: ${ua}\nDisallow: /\n`).join("\n") +
  `\nUser-agent: *\nAllow: /\nDisallow: /studio/\n`;

const README = `This folder is a Margins process page. Upload the whole folder to any static host
(Netlify, GitHub Pages, Cloudflare Pages, your own server) and open index.html.

process.json holds the page's data. It was built only from what you chose to publish.
Made with Margins: https://margins.traviszane.com/
`;

export { jsonForHtml };

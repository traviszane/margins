// Margins server (Cloudflare Pages Functions + D1, free tier). Handles /api/* and hosted pages at
// /@handle and /@handle/<slug>/. It only ever receives redacted bundles from the studio, and it
// re-validates and re-renders them itself: writer-supplied HTML is never served.

import { checkMedia, validateBundle, BundleError } from "../../../packages/core/src/validate.js";
import { stripImageMetadata } from "../../../packages/core/src/media.js";
import { statsLine } from "../../../packages/core/src/og.js";
import { esc, fmtDate } from "../../viewer/src/markup.js";
import { renderPage, THEME_SCRIPT } from "../../viewer/src/render.js";
import { clearCookie, readSession, sessionCookie, verifyGoogleIdToken, type Session } from "./auth.js";

export interface Env {
  DB: D1Database;
  GOOGLE_CLIENT_ID: string;
  SESSION_SECRET: string;
  ADMIN_EMAIL: string;
  MAX_PAGES?: string;
  /** Local development only: allows /api/dev-login on localhost. Never set in production. */
  DEV_LOGIN?: string;
}

const RESERVED = new Set(["admin", "api", "assets", "studio", "account", "demo", "about", "privacy", "terms", "margins", "help", "support", "travis-zane-admin"]);
const HANDLE = /^[a-z0-9][a-z0-9-]{1,29}$/;
const now = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// Responses

class HttpError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });

let themeHash = "";
async function pageHeaders(): Promise<Record<string, string>> {
  if (!themeHash) themeHash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(THEME_SCRIPT)))));
  return {
    "content-type": "text/html; charset=utf-8",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "x-robots-tag": "noai, noimageai",
    "tdm-reservation": "1",
    "content-security-policy": `default-src 'self'; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'sha256-${themeHash}'; connect-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'`,
    "cache-control": "public, max-age=60",
  };
}

// ---------------------------------------------------------------------------
// Entry

const SECURITY_HEADERS: Record<string, string> = {
  "strict-transport-security": "max-age=31536000",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "interest-cohort=(), browsing-topics=(), camera=(), microphone=(), geolocation=()",
};

export async function handle(req: Request, env: Env): Promise<Response> {
  const res = await route(req, env);
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!out.headers.has(k)) out.headers.set(k, v);
  if (!out.headers.has("content-security-policy"))
    out.headers.set(
      "content-security-policy",
      (out.headers.get("content-type") ?? "").startsWith("text/html")
        ? "default-src 'self'; script-src 'none'; connect-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'"
        : "default-src 'none'; frame-ancestors 'none'",
    );
  return out;
}

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  try {
    if (url.pathname.startsWith("/api/")) return await api(req, env, url);
    if (url.pathname.startsWith("/@")) return await hosted(req, env, url);
    return new Response("Not found", { status: 404 });
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    if (e instanceof BundleError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Something went wrong on the server." }, 500);
  }
}

// ---------------------------------------------------------------------------
// API

async function body<T>(req: Request, max = 12_000_000): Promise<T> {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) throw new HttpError(415, "Send JSON.");
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > max) throw new HttpError(413, "That’s too large to upload.");
  const text = await req.text();
  if (text.length > max) throw new HttpError(413, "That’s too large to upload.");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, "Bad request.");
  }
}

/** At most `limit` calls per hour per visitor for this route. Stores only a hash of the IP. */
async function rateLimit(req: Request, env: Env, route: string, limit: number): Promise<void> {
  const ip = req.headers.get("cf-connecting-ip") ?? "local";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${env.SESSION_SECRET}:${route}:${ip}`));
  const key = btoa(String.fromCharCode(...new Uint8Array(digest).slice(0, 16)));
  const hour = Math.floor(Date.now() / 3600_000);
  const row = await env.DB.prepare("INSERT INTO hits (key, hour, n) VALUES (?, ?, 1) ON CONFLICT(key, hour) DO UPDATE SET n = n + 1 RETURNING n")
    .bind(key, hour)
    .first<{ n: number }>();
  if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM hits WHERE hour < ?").bind(hour - 24).run();
  if ((row?.n ?? 0) > limit) throw new HttpError(429, "Too many tries. Please wait an hour and try again.");
}

async function needSession(req: Request, env: Env): Promise<Session> {
  const s = await readSession(req, env.SESSION_SECRET);
  if (!s) throw new HttpError(401, "Sign in first.");
  return s;
}

const isAdmin = (s: Session | null, env: Env) => !!s && !!env.ADMIN_EMAIL && s.email === env.ADMIN_EMAIL.toLowerCase();

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.slice(4); // after /api
  const secure = url.protocol === "https:";
  if (req.method !== "GET") {
    // CSRF: state-changing requests must come from this site.
    const origin = req.headers.get("origin");
    if (origin && origin !== url.origin) throw new HttpError(403, "Wrong origin.");
    if (!origin && req.headers.get("sec-fetch-site") === "cross-site") throw new HttpError(403, "Wrong origin.");
  }

  if (path === "/session" && req.method === "POST") {
    await rateLimit(req, env, "session", 30);
    const { credential } = await body<{ credential?: string }>(req, 10_000);
    if (!credential) throw new HttpError(400, "Missing sign-in.");
    const who = await verifyGoogleIdToken(credential, env.GOOGLE_CLIENT_ID);
    return json({ ok: true }, 200, { "set-cookie": await sessionCookie(who, env.SESSION_SECRET, secure) });
  }
  if (path === "/dev-login" && req.method === "POST") {
    if (env.DEV_LOGIN !== "1" || url.hostname !== "localhost") throw new HttpError(404, "Not found");
    const { email, name } = await body<{ email: string; name: string }>(req, 1000);
    return json({ ok: true }, 200, { "set-cookie": await sessionCookie({ sub: `dev:${email}`, email: email.toLowerCase(), name }, env.SESSION_SECRET, secure) });
  }
  if (path === "/logout" && req.method === "POST") return json({ ok: true }, 200, { "set-cookie": clearCookie(secure) });

  if (path === "/me" && req.method === "GET") {
    const s = await readSession(req, env.SESSION_SECRET);
    if (!s) return json({ signedIn: false });
    const w = await env.DB.prepare("SELECT handle, status, note FROM writers WHERE sub = ?").bind(s.sub).first<{ handle: string; status: string; note: string | null }>();
    const pages = w?.handle
      ? (await env.DB.prepare("SELECT slug, title, updated FROM pages WHERE handle = ? ORDER BY updated DESC").bind(w.handle).all()).results
      : [];
    return json({ signedIn: true, name: s.name, email: s.email, admin: isAdmin(s, env), writer: w ?? null, pages, full: await full(env) });
  }

  if (path === "/request" && req.method === "POST") {
    const s = await needSession(req, env);
    await rateLimit(req, env, "request", 10);
    const f = await body<{ name?: string; handle?: string; site?: string; links?: string[]; reason?: string; agree?: boolean }>(req, 20_000);
    const handle = String(f.handle ?? "").toLowerCase().trim();
    if (!HANDLE.test(handle) || RESERVED.has(handle)) throw new HttpError(400, "Choose a profile name of 2–30 lowercase letters, numbers or dashes.");
    if (!f.agree) throw new HttpError(400, "Please agree to the terms.");
    const links = (f.links ?? []).map((l) => String(l).trim()).filter(Boolean).slice(0, 3);
    if (!links.length || links.some((l) => !/^https?:\/\/\S+$/.test(l) || l.length > 500)) throw new HttpError(400, "Add 1–3 links to your writing (starting with https://).");
    const reason = String(f.reason ?? "").trim().slice(0, 2000);
    if (reason.length < 10) throw new HttpError(400, "Tell us a little about why you’d like to use Margins.");
    const site = String(f.site ?? "").trim().slice(0, 500);
    if (site && !/^https?:\/\/\S+$/.test(site)) throw new HttpError(400, "Your newsletter or site link should start with https://.");
    const taken = await env.DB.prepare("SELECT sub FROM writers WHERE handle = ? AND sub != ?").bind(handle, s.sub).first();
    if (taken) throw new HttpError(409, "That profile name is taken. Try another.");
    const existing = await env.DB.prepare("SELECT status FROM writers WHERE sub = ?").bind(s.sub).first<{ status: string }>();
    if (existing?.status === "approved" || existing?.status === "blocked") throw new HttpError(400, "You already have an answer on your request.");
    const name = String(f.name ?? s.name).trim().slice(0, 120) || s.name;
    await env.DB.prepare(
      `INSERT INTO writers (sub, email, name, handle, status, site, links, reason, created, updated) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)
       ON CONFLICT(sub) DO UPDATE SET name=excluded.name, handle=excluded.handle, status='pending', site=excluded.site, links=excluded.links, reason=excluded.reason, updated=excluded.updated`,
    )
      .bind(s.sub, s.email, name, handle, site, JSON.stringify(links), reason, now(), now())
      .run();
    return json({ ok: true });
  }

  if (path === "/publish" && req.method === "POST") {
    const s = await needSession(req, env);
    await rateLimit(req, env, "publish", 60);
    const w = await env.DB.prepare("SELECT handle, status, name FROM writers WHERE sub = ?").bind(s.sub).first<{ handle: string; status: string; name: string }>();
    if (w?.status !== "approved") throw new HttpError(403, "Your request to publish hasn’t been approved yet.");
    const f = await body<{ bundle: unknown; media?: { path: string; data: string }[]; og?: string; badge?: string }>(req);
    const bundle = validateBundle(f.bundle);
    const slug = bundle.essay.slug;
    const exists = await env.DB.prepare("SELECT 1 FROM pages WHERE handle = ? AND slug = ?").bind(w.handle, slug).first();
    if (!exists && (await full(env))) throw new HttpError(503, "Margins is full right now. Download your page and host it yourself.", { full: true });

    const decode = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const media = (f.media ?? []).slice(0, 40).map((m) => {
      const bytes = decode(m.data);
      const type = checkMedia(m.path, bytes);
      const clean = stripImageMetadata(bytes, type);
      if (!clean) throw new HttpError(400, "An image couldn’t be cleaned of its metadata.");
      return { path: m.path, type, bytes: clean };
    });
    const referenced = new Set(bundle.drafts.flatMap((d) => d.blocks.flatMap((b) => (b.image ? [b.image.mediaId] : []))));
    for (const p of referenced) if (!media.some((m) => m.path === p)) throw new HttpError(400, "An image is missing from the upload.");
    const png = (b64: string | undefined) => {
      if (!b64) return null;
      const bytes = decode(b64);
      checkMedia("media/i1.png", bytes);
      return stripImageMetadata(bytes, "image/png");
    };

    const base = `${url.origin}/@${w.handle}/${slug}/`;
    bundle.essay.pageUrl = base;
    const html = renderPage(bundle, {
      css: { href: "/assets/viewer.css" },
      js: { src: "/assets/viewer.js" },
      assetBase: "",
      preload: ["/assets/fonts/newsreader-latin-opsz-normal.woff2"],
      ogImage: `${base}og.png`,
      home: "/",
      report: `/account/report/?page=${encodeURIComponent(`${w.handle}/${slug}`)}`,
      byline: { name: w.name, href: `/@${w.handle}` },
    });
    const t = now();
    const stmts = [
      env.DB.prepare(
        `INSERT INTO pages (handle, slug, title, html, bundle, og, badge, published, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(handle, slug) DO UPDATE SET title=excluded.title, html=excluded.html, bundle=excluded.bundle, og=excluded.og, badge=excluded.badge, updated=excluded.updated`,
      ).bind(w.handle, slug, bundle.essay.title, html, JSON.stringify(bundle), png(f.og), png(f.badge), t, t),
      env.DB.prepare("DELETE FROM media WHERE handle = ? AND slug = ?").bind(w.handle, slug),
      ...media.map((m) => env.DB.prepare("INSERT INTO media (handle, slug, path, type, bytes) VALUES (?, ?, ?, ?, ?)").bind(w.handle, slug, m.path, m.type, m.bytes)),
    ];
    await env.DB.batch(stmts);
    return json({ ok: true, url: base });
  }

  if (path === "/account" && req.method === "DELETE") {
    const s = await needSession(req, env);
    const w = await env.DB.prepare("SELECT handle FROM writers WHERE sub = ?").bind(s.sub).first<{ handle: string | null }>();
    const stmts = [env.DB.prepare("DELETE FROM writers WHERE sub = ?").bind(s.sub)];
    if (w?.handle)
      stmts.push(
        env.DB.prepare("DELETE FROM pages WHERE handle = ?").bind(w.handle),
        env.DB.prepare("DELETE FROM media WHERE handle = ?").bind(w.handle),
        env.DB.prepare("DELETE FROM reports WHERE handle = ?").bind(w.handle),
      );
    await env.DB.batch(stmts);
    return json({ ok: true }, 200, { "set-cookie": clearCookie(secure) });
  }

  const del = path.match(/^\/pages\/([a-z0-9-]{1,80})$/);
  if (del && req.method === "DELETE") {
    const s = await needSession(req, env);
    const w = await env.DB.prepare("SELECT handle FROM writers WHERE sub = ?").bind(s.sub).first<{ handle: string }>();
    if (!w) throw new HttpError(404, "Not found.");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM pages WHERE handle = ? AND slug = ?").bind(w.handle, del[1]),
      env.DB.prepare("DELETE FROM media WHERE handle = ? AND slug = ?").bind(w.handle, del[1]),
    ]);
    return json({ ok: true });
  }

  if (path === "/report" && req.method === "POST") {
    await rateLimit(req, env, "report", 5);
    const f = await body<{ page?: string; reason?: string }>(req, 10_000);
    const m = String(f.page ?? "").match(/^([a-z0-9-]{2,30})\/([a-z0-9-]{1,80})$/);
    const reason = String(f.reason ?? "").trim().slice(0, 2000);
    if (!m || reason.length < 5) throw new HttpError(400, "Tell us what’s wrong with the page.");
    const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE resolved = 0").first<{ n: number }>();
    if ((open?.n ?? 0) > 500) throw new HttpError(429, "Too many reports right now. Try again later.");
    await env.DB.prepare("INSERT INTO reports (handle, slug, reason, created) VALUES (?, ?, ?, ?)").bind(m[1], m[2], reason, now()).run();
    return json({ ok: true });
  }

  if (path.startsWith("/admin")) return admin(req, env, path);
  throw new HttpError(404, "Not found.");
}

async function full(env: Env): Promise<boolean> {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM pages").first<{ n: number }>();
  return (r?.n ?? 0) >= Number(env.MAX_PAGES ?? 500);
}

// ---------------------------------------------------------------------------
// Admin (Travis only: signed in with the ADMIN_EMAIL Google account)

async function admin(req: Request, env: Env, path: string): Promise<Response> {
  const s = await readSession(req, env.SESSION_SECRET);
  if (!isAdmin(s, env)) throw new HttpError(403, "Admins only.");
  if (path === "/admin" && req.method === "GET") {
    const [writers, pages, reports, size] = await Promise.all([
      env.DB.prepare("SELECT sub, email, name, handle, status, site, links, reason, note, created, updated FROM writers ORDER BY (status = 'pending') DESC, updated DESC").all(),
      env.DB.prepare("SELECT handle, slug, title, updated FROM pages ORDER BY updated DESC").all(),
      env.DB.prepare("SELECT id, handle, slug, reason, created FROM reports WHERE resolved = 0 ORDER BY created DESC").all(),
      env.DB.prepare("SELECT (SELECT COUNT(*) FROM pages) AS pages, (SELECT COALESCE(SUM(LENGTH(html) + LENGTH(bundle) + COALESCE(LENGTH(og),0) + COALESCE(LENGTH(badge),0)),0) FROM pages) + (SELECT COALESCE(SUM(LENGTH(bytes)),0) FROM media) AS bytes").first(),
    ]);
    return json({ writers: writers.results, pages: pages.results, reports: reports.results, usage: { ...size, maxPages: Number(env.MAX_PAGES ?? 500) } });
  }
  if (path === "/admin/writer" && req.method === "POST") {
    const f = await body<{ sub: string; action: "approve" | "reject" | "block"; note?: string }>(req, 10_000);
    const status = { approve: "approved", reject: "rejected", block: "blocked" }[f.action];
    if (!status) throw new HttpError(400, "Unknown action.");
    await env.DB.prepare("UPDATE writers SET status = ?, note = ?, updated = ? WHERE sub = ?").bind(status, String(f.note ?? "").slice(0, 2000), now(), f.sub).run();
    if (status === "blocked") {
      const w = await env.DB.prepare("SELECT handle FROM writers WHERE sub = ?").bind(f.sub).first<{ handle: string }>();
      if (w?.handle) await env.DB.batch([env.DB.prepare("DELETE FROM pages WHERE handle = ?").bind(w.handle), env.DB.prepare("DELETE FROM media WHERE handle = ?").bind(w.handle)]);
    }
    return json({ ok: true });
  }
  if (path === "/admin/unpublish" && req.method === "POST") {
    const f = await body<{ handle: string; slug: string }>(req, 1000);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM pages WHERE handle = ? AND slug = ?").bind(f.handle, f.slug),
      env.DB.prepare("DELETE FROM media WHERE handle = ? AND slug = ?").bind(f.handle, f.slug),
    ]);
    return json({ ok: true });
  }
  if (path === "/admin/resolve-report" && req.method === "POST") {
    const f = await body<{ id: number }>(req, 1000);
    await env.DB.prepare("UPDATE reports SET resolved = 1 WHERE id = ?").bind(Number(f.id)).run();
    return json({ ok: true });
  }
  throw new HttpError(404, "Not found.");
}

// ---------------------------------------------------------------------------
// Hosted pages: /@handle, /@handle/<slug>/, and its og.png, badge.png, media, process.json

async function hosted(req: Request, env: Env, url: URL): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
  const m = url.pathname.match(/^\/@([a-z0-9-]{2,30})(?:\/([a-z0-9-]{1,80})(\/.*)?)?$/);
  if (!m) return notFound();
  const [, handle, slug, rest] = m as unknown as [string, string, string | undefined, string | undefined];
  if (!slug) return profile(env, handle);
  if (rest === undefined) return Response.redirect(`${url.origin}/@${handle}/${slug}/`, 301);
  if (rest === "/") {
    const p = await env.DB.prepare("SELECT html FROM pages WHERE handle = ? AND slug = ?").bind(handle, slug).first<{ html: string }>();
    return p ? new Response(p.html, { headers: await pageHeaders() }) : notFound();
  }
  // D1 returns BLOB columns as number[] (or ArrayBuffer); normalize to bytes.
  const file = (blob: ArrayBuffer | number[] | null, type: string) =>
    blob ? new Response(new Uint8Array(blob as ArrayBuffer), { headers: { "content-type": type, "x-content-type-options": "nosniff", "cache-control": "public, max-age=300", "x-robots-tag": "noai, noimageai" } }) : notFound();
  if (rest === "/og.png" || rest === "/badge.png") {
    const col = rest === "/og.png" ? "og" : "badge";
    const r = await env.DB.prepare(`SELECT ${col} AS b FROM pages WHERE handle = ? AND slug = ?`).bind(handle, slug).first<{ b: ArrayBuffer | number[] | null }>();
    return file(r?.b ?? null, "image/png");
  }
  if (rest === "/process.json") {
    const r = await env.DB.prepare("SELECT bundle FROM pages WHERE handle = ? AND slug = ?").bind(handle, slug).first<{ bundle: string }>();
    return r ? new Response(r.bundle, { headers: { "content-type": "application/json; charset=utf-8", "x-robots-tag": "noai, noimageai", "cache-control": "public, max-age=60" } }) : notFound();
  }
  const media = rest.match(/^\/(media\/i\d{1,4}\.(?:png|jpg|webp|gif))$/);
  if (media) {
    const r = await env.DB.prepare("SELECT type, bytes FROM media WHERE handle = ? AND slug = ? AND path = ?").bind(handle, slug, media[1]).first<{ type: string; bytes: ArrayBuffer | number[] }>();
    return file(r?.bytes ?? null, r?.type ?? "application/octet-stream");
  }
  return notFound();
}

async function profile(env: Env, handle: string): Promise<Response> {
  const w = await env.DB.prepare("SELECT name, status FROM writers WHERE handle = ?").bind(handle).first<{ name: string; status: string }>();
  if (!w || w.status !== "approved") return notFound();
  const pages = (await env.DB.prepare("SELECT slug, title, bundle, published FROM pages WHERE handle = ? ORDER BY published DESC").bind(handle).all<{ slug: string; title: string; bundle: string; published: string }>()).results;
  const items = pages
    .map((p) => {
      const b = JSON.parse(p.bundle);
      return `<li><a href="/@${esc(handle)}/${esc(p.slug)}/"><span class="ix-title">${esc(p.title)}</span><span class="ix-meta">${fmtDate(b.essay.published, true)} · ${esc(statsLine(b))}</span></a></li>`;
    })
    .join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(w.name)} · Margins</title><meta name="description" content="Process pages by ${esc(w.name)}: how their essays were written.">
<meta name="robots" content="noai, noimageai"><meta name="color-scheme" content="light dark">
<link rel="stylesheet" href="/assets/viewer.css"><link rel="stylesheet" href="/site.css"><script>${THEME_SCRIPT}</script></head>
<body class="index"><header class="topbar"><a class="brand" href="/">Margins</a></header>
<main><section class="masthead"><p class="kicker">Process pages by</p><h1>${esc(w.name)}</h1></section>
<section class="ix-section"><h2>Essays</h2>${items ? `<ol class="ix-list">${items}</ol>` : `<p class="ix-empty">No pages yet.</p>`}</section></main>
<footer class="footer"><p>Essays and process pages © their writer. All rights reserved. Not for AI training.</p></footer></body></html>`;
  return new Response(html, { headers: await pageHeaders() });
}

function notFound(): Response {
  return new Response(`<!doctype html><meta charset="utf-8"><title>Not found · Margins</title><link rel="stylesheet" href="/assets/viewer.css"><link rel="stylesheet" href="/site.css"><body class="index"><main><section class="masthead"><p class="kicker">404</p><h1>Nothing in these margins.</h1><p class="ix-lede"><a href="/">Back to Margins</a></p></section></main></body>`, {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

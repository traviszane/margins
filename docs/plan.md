# Margins: plan (step 1)

Status: **approved 2026-12-11**, with the changes in §0. Nothing below is built yet.

## 0. Changes after review (these override later sections)

1. **Everything happens in the web interface.** Nobody, including Travis, needs GitHub to import, review, redact, preview or publish.
2. **Import: Google connect only** (decided 2026-12-11). "Connect Google Doc" (Google Picker, `drive.file` scope) pulls the doc's revisions and comments with replies straight into the writer's browser. There is no .docx upload in the interface, because no Google export includes history. Each revision is fetched as a .docx export and read by the step-2 parser. Details, API findings and risks: `docs/google-import.md`. A spike at the start of step 4 checks that revision exports can be fetched from the browser.
3. **Hosted publishing, by approval.** Pages live at `margins.traviszane.com/@name/<slug>`, with a profile at `/@name`. Travis's own essays are also at `/<slug>` (and the index).
   - Anyone can use the studio and download their page to host anywhere: no account, no request.
   - Hosting on margins.traviszane.com needs approval. A **Request to use** form asks for name, email, newsletter/site URL, 1–3 writing links and a reason. Travis gets an email (Cloudflare Email Routing → his verified address, free) with links to the admin page.
   - Admin page (`/admin`, behind Cloudflare Access): approve or reject with a note, unpublish pages, block writers, see usage. A "copy reply" button drafts an email for Travis to send himself (no third-party email API in v1).
   - Writers sign in with Google to see their status, then publish. The server only ever receives the **redacted bundle**, and it re-validates it (schema; no .docx, no redaction files, no metadata) before storing.
   - Every hosted page has a Report link. There's a short Terms page: writers confirm they have rights to the content and consent from people whose comments they show.
   - Backstop: a usage limit kept under Cloudflare's free tier. When it's reached, Publish switches to "Download your page", so the service can't cost money.
4. **Infrastructure (all Cloudflare free tier, $0):** Pages (static site + studio), one Worker / Pages Functions (Google sign-in, publish, requests, admin), D1 (writers, requests, page index), R2 (published bundles), Email Routing (notifications), Access (admin). Free-tier limits will be checked against current docs before step 5.
5. **Revised build order:** 2) parser + redaction + canary tests · 3) viewer · 4) studio (upload + Google connect, review, cut, preview, download) · 5) hosted publishing (sign-in, request/approve, publish, profiles, admin) + deploy to a preview URL · 6) custom domain (asks first) + your first essay.
7. **Ownership and AI** (decided 2026-12-11).
   - No AI ever sees draft content: no AI calls in the studio, and nothing reaches a server. Margins' privacy page links Google's Workspace API user-data policy, which bars using API data to train general AI models (wording to be confirmed before launch).
   - Published pages opt out of AI training by default: `robots.txt` disallows known AI crawlers (GPTBot, ClaudeBot, CCBot, Google-Extended, Applebot-Extended, PerplexityBot, Bytespider, meta-externalagent…); every page sends `X-Robots-Tag: noai, noimageai` plus a `<meta name="robots" content="noai, noimageai">` and a TDMRep reservation (`tdm-reservation: 1`); Cloudflare's "Block AI bots" switch gets turned on in step 5 (asks first). Writers can turn the opt-out off for their page.
   - Rights: the code is MIT; **every essay and process page belongs to its writer, all rights reserved.** This is stated in the LICENSE notes, the README, each page's footer and the bundle's `process.json` (`rights` field).
   - Writers can delete a hosted page at any time (removed from storage and the index) and can always download their page to host elsewhere.
6. Decisions confirmed: TypeScript core; cuts apply everywhere by default; "hide deleted text" as in §4; Newsreader + Inter. §9's `make publish` stays as a developer tool, but Travis publishes through the interface like everyone else.


## 1. Stack

| Part | Choice | Why |
|---|---|---|
| Core (parse, redact, diff, stats, bundle) | **TypeScript**, pure functions, no DOM or Node APIs | The same code must run in the browser (studio) and in Node (tests, `make publish`, site build). |
| .docx reading | `fflate` (unzip, MIT) + `@xmldom/xmldom` (XML, MIT) | Small, identical behaviour in browser and Node. |
| Word diff | `diff` (jsdiff, BSD-3), `diffWordsWithSpace` | Well tested; word-level. |
| Process-page viewer | Vanilla TS + CSS. The essay is **rendered to static HTML at build time**; JS only adds the scrubber, diff view and popovers. | Fast, readable with JS off, good link previews and SEO, tiny bundle. |
| Studio | Preact (4 KB) + Vite | More interactive state (import, select-to-cut, review). |
| Social image + badge | SVG template → `@resvg/resvg-wasm` → PNG, fonts bundled | Same renderer in browser (studio export) and Node (site build). $0, no service. |
| Fonts | Self-hosted, OFL: **Newsreader** (essay serif) + **Inter** (UI sans) | No Google Fonts CDN, so no third-party requests. |
| Build | Vite multi-page + a Node build script for per-essay HTML | Output is plain static files in `dist/`. |
| Tests | Vitest (core, canary), Playwright (viewer/studio smoke + screenshots) | `make test` runs Vitest + Playwright + the template's pytest. |
| Hosting | Cloudflare Pages, Git integration (builds `main` on push; branches get preview URLs) | Free tier. Custom domain later, after you OK it. |
| Python | Keep the template's `ask()` + providers + config + their tests, package renamed to `margins`. **Remove** the daily job, its workflow, sample data and evals (the `summarize` example stays as the fixture for `ask()`'s tests). | You asked to keep the single AI function; nothing calls it on drafts. |

Commands (all plain `make`, each wraps an npm script):

```
make setup      # npm ci + python venv + pre-commit hook
make dev        # local studio + viewer at http://localhost:5173
make test       # vitest (incl. canary tests) + playwright + pytest
make build      # dist/: index, /studio, /<slug>/ for every essays/<slug>/
make publish BUNDLE=path/to/bundle SLUG=my-essay [REDACTIONS=path]
```

## 2. Pipeline (the order is the safety property)

```
.docx files ─► parse ─► ParsedProject (in memory, studio only, never exported)
                           │
             redactions.json + visibility settings
                           ▼
                   applyRedactions()   ◄── the ONLY function that reads ParsedProject text
                           │               returns RedactedProject; throws if any anchor
                           ▼               doesn't match (export blocked)
        everything else: diffs, timeline, stats, sources, floor, search index,
        meta, social image, alt text  ── typed to accept RedactedProject only
                           ▼
                   process bundle (JSON + static viewer)
```

- `RedactedProject` is a distinct branded type, so code that computes stats or diffs **cannot compile** if handed the original.
- The parser drops emails, document metadata (`docProps/*`, `people.xml`, rsids, custom XML) and image EXIF at parse time, so they never enter the model.
- Draft dates come from the writer (pre-filled from the file's modified date, editable, day precision only).

## 3. Data model (TypeScript, abridged)

```ts
// --- parsed (private, studio only) ---
Draft   { id; label; order; date: "YYYY-MM-DD"; blocks: Block[] }
Block   { id; kind: "p"|"h1"|"h2"|"h3"|"quote"|"li"|"image"; spans: Span[]; image?: ImageRef }
Span    { text; change?: { type: "ins"|"del"; personId; date? }; linkSourceId?; footnoteSourceId?;
          commentIds?: string[]; em?; strong? }
Person  { id; name }                          // no email, ever
Note    { id; draftId; personId; date?; body; anchor: { blockId; start; end }; replies: Note[]; resolved }
Source  { id; kind: "link"|"footnote"|"file"; title; author?; url?; note?;
          citations: { draftId; blockId; start; end }[] }

// --- writer's decisions (private, saved separately from drafts) ---
Redaction {
  id; createdAt;
  target: "drafts"|"notes"|"sources"|"about"|"alt";  // which kind of text
  scope: "everywhere" | { draftLabel?: string; noteQuote?: string; sourceUrl?: string };
  quote: { exact: string; prefix: string; suffix: string }  // W3C TextQuoteSelector-style anchor
}
Visibility { hideAllNotes; hideDeletedText; hiddenDraftLabels[]; people: { [personId]: { name; hidden } };
             floor: Redaction-shaped anchors of deleted passages to keep public }

// --- public (the bundle's process.json) ---
Bundle { version; essay: { slug; title; description; url; about?; published };
         drafts: PublicDraft[]; notes; sources; people: { id; name }[]; floor: Passage[];
         stats: { drafts; days; wordsWritten; wordsKept; wordsCut; notes; sources };
         timeline: { draftId; date; added; removed }[] }
```

Edits are tracked-change spans inside each draft (`change`), plus the word diffs between consecutive
snapshots, which the viewer computes from the already-redacted drafts.

## 4. Redaction rules

- **Default scope is "everywhere"**: cutting a passage removes every occurrence of that exact text in every draft (snapshots and tracked deletions), comment, reply, source note and alt text. A narrower scope is available but not the default. Otherwise a cut in draft 2 leaks through draft 3 or a diff.
- A cut removes the characters and re-joins the text (whitespace normalised). No markers, no gaps. An empty paragraph left behind is removed.
- Comments: any whose anchor overlaps a cut are removed with their replies. Sources: removed when every citation was inside a cut. Footnotes: removed with their reference.
- **Stale anchors block export.** On re-import, every redaction must match at least once (and exactly once for a narrow scope); otherwise the studio lists them and export is disabled until the writer re-selects or deletes each one.
- **Near-miss warning**: after each cut, the studio fuzzy-searches the other drafts for similar wording (e.g. the same sentence lightly edited in draft 3) and asks the writer to cut those too.
- Categories: hide all notes; hide drafts by label; hide a person (their notes and replies go; their edits stay, unattributed); **hide deleted text** = drop tracked deletions and the cutting-room floor. Earlier snapshots still show their own wording; to hide that, hide or cut those drafts. Stats are computed after all of this, from what is visible.
- **The redactions file contains the cut text**, because anchors are quotes. It is private like the drafts: kept in browser storage, downloadable, and for you stored at `~/Documents/Personal/Essays/<slug>/redactions.json`. Never in the bundle, never in the repo (`.gitignore` blocks `redactions*.json`, `*.docx`, `*.margins`).
- `make publish REDACTIONS=…` adds a second check: it scans the bundle for every cut quote and refuses to publish if one is found.

## 5. Canary tests (Vitest, required, run on every commit)

Fixture `.docx` files built in code (so they're reproducible) contain `CANARY-7Q2X-…` strings in: a cut passage, a tracked deletion inside a cut, a comment on cut text, a reply, a source cited only inside the cut, a footnote, image alt text, a hidden draft, a hidden person's comment. They also contain a commenter's email in `people.xml` and `comments.xml`, plus metadata in `docProps/core.xml`.

After a full export (folder, zip, single-file HTML, built site page, og.png, badge), the test searches every output file for each canary and the email in these forms: raw bytes; case-folded; HTML with tags stripped, entities decoded and whitespace collapsed (catches a canary split across diff spans); JSON-unescaped; percent-encoded; base64 at all three alignments; inside zip entries; inside PNG `tEXt`/`iTXt`/`zTXt`/`eXIf` chunks; and in the SVG source each PNG was rendered from. Any hit fails the test. A control test checks that the canaries **are** found when redaction is turned off, so the search itself is proven to work.

## 6. Process page (viewer)

- Opens on the final essay in the serif, with quiet margin markers (notes, sources, edits). On desktop they sit in a right-hand margin column; on phones, a small superscript mark opens a bottom sheet.
- Stats header, about-this-process note, link to the published essay.
- Timeline scrubber with play/pause: word-level transitions, additions fade in and cuts fade out (`prefers-reduced-motion` switches to instant swaps).
- Diff view: pick any two drafts; side by side (desktop) or inline.
- Sources panel: clicking a source highlights the passages it supports. Cutting room floor section.
- Light/dark via `prefers-color-scheme` plus a toggle. Fully keyboard operable (scrubber is a slider; arrow keys step drafts).
- Per-page `<title>`, description, canonical, Open Graph/Twitter tags and a 1200×630 `og.png` ("14 drafts · 41 days · 3,212 words cut") baked into the HTML.

## 7. Studio (`/studio`)

1. **Import**: drop several .docx files; reorder; label and date each. An optional sources file (CSV or Markdown table: title, author, url, note, passage). Built-in how-to: Version history → name versions → Make a copy of each → File → Download → Microsoft Word.
2. **Review and cut**: read any draft, comment, or source; select text → Cut (keyboard: `X`). A redactions list shows every cut with jump-to. People panel (initials by default, rename, hide). Category toggles.
3. **Preview**: the real viewer rendering the redacted bundle, so what you see is what ships.
4. **Export**: zip folder bundle, single self-contained HTML, and `redactions.json`. Asks for the final public URL so `og:image` can be absolute (link previews need that). The single-file option inlines everything except the social image, which needs a URL.
- **Privacy enforcement**: `/studio/*` is served with a CSP of `default-src 'self'; connect-src 'none'; script-src 'self' 'wasm-unsafe-eval'`. The browser itself blocks any network request from the studio, not just the code. Projects are saved to IndexedDB on the device. No analytics anywhere on the site (Cloudflare Web Analytics stays off).

## 8. File layout

```
margins/
├── AGENTS.md  CLAUDE.md (@AGENTS.md)  README.md  LICENSE (MIT)  Makefile  package.json
├── .agents/skills/{start-new-project,publish-process-page,margins-dev}/SKILL.md
├── .claude/skills -> ../.agents/skills
├── packages/core/src/        parse/ (docx, comments, footnotes, links, sources-file)
│                             redact.ts  visibility.ts  diff.ts  stats.ts  bundle.ts
│                             og.ts (SVG templates)  types.ts
├── packages/core/test/       fixtures/ (docx built in code)  canary.test.ts  *.test.ts
├── apps/viewer/              static viewer (HTML templates, CSS, enhance.ts)
├── apps/studio/              Preact studio
├── apps/site/                index page template, badge, build.ts (essays/* → dist/)
├── scripts/publish.ts        make publish
├── essays/<slug>/            committed redacted bundles only (process.json + og.png)
├── public/fonts/             Newsreader, Inter (woff2 + OFL licences)
├── public/_headers           CSP + security headers for Cloudflare Pages
├── docs/how-it-works.md  docs/google-import.md  docs/plan.md
├── src/margins/              template's Python ask() (renamed), unused on drafts
└── tests/                    template's pytest suite (trimmed)
```

`.gitignore` adds: `*.docx *.doc *.odt redactions*.json *.margins node_modules/ dist/`.

## 9. Publishing for Travis

`make publish BUNDLE=~/Downloads/<slug>-bundle.zip SLUG=<slug> REDACTIONS=~/Documents/Personal/Essays/<slug>/redactions.json`
→ validates the bundle schema, rejects any `.docx` or redactions file inside it, runs the cut-quote scan,
copies it to `essays/<slug>/`, rebuilds, runs `make test`, and commits on a branch `publish/<slug>`.
**You push** (template rule 6: nothing goes public without a human). Cloudflare builds a preview URL for the branch; merge to `main` to go live.

The index page lists essays newest first, plus "Make your own" → /studio and GitHub. Each page also gets `/<slug>/badge.png` and a copy-paste snippet. Substack can't take raw HTML, so the how-to says: insert the badge image, then set its link to the process page.

## 10. v2: Connect a Google Doc (design only)

Google Picker + `drive.file` scope. Use the Drive API `revisions.list` and per-revision `exportLinks` (docx), plus `comments.list` with replies. I'll check the current Drive API docs before writing `docs/google-import.md`. Things I expect to confirm: Docs revisions are merged and coarser than the UI's version history; which fields `drive.file` exposes; that comment authors' emails are not returned; and rate limits. The redaction pipeline won't change. Only the import step is new, and the studio CSP would allow `connect-src` to googleapis.com, and only when the writer opts in.

## 11. Open questions for you

1. **Stack**: TypeScript core plus a trimmed Python template (only `ask()` kept). OK?
2. **Default cut scope "everywhere"** (safer; a cut phrase disappears from all drafts). OK?
3. **"Hide deleted text"** meaning as in §4. OK?
4. **Publish flow**: the command commits on a branch and you push. Or should it push too?
5. **Fonts**: Newsreader + Inter, or do you have Sleepover fonts to match?
6. Unverified until step 2 with a real export: that Google Docs' .docx download turns suggestions into tracked changes (`w:ins`/`w:del`). If it accepts them instead, the edit history comes only from snapshots.

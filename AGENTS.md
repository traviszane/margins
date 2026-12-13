# AGENTS.md

The single source of instructions for any coding agent (Claude Code, Google Antigravity,
Gemini CLI, Codex, Cursor, etc.). `CLAUDE.md` only imports this file. Keep this file current.

## What this project is

**Margins** turns an essay's Google Doc history into a public "process page": the final essay
with its drafts, edits, margin notes and sources. It's open source (MIT) and lives at
margins.traviszane.com. The owner is Travis Zane; he links a process page from every essay in his
newsletter Sleepover (sleepover.life). Other writers use it too. Writers connect a Google Doc in the **studio** (`/studio/`), a local-first editor in the browser. There they review and
**cut** anything private, then publish or download a static process page built only from the
redacted export. Plan and decisions: `docs/plan.md` (§0 overrides the rest).

## How to run

Node 22+, Python 3.11+ and `make`.

```bash
make setup    # npm ci + Python venv + pre-commit hook (runs make test)
make test     # TypeScript core incl. canary tests, typecheck, Python tests. Offline.
make build    # static site in dist/ (index, /demo/, /<slug>/ for each essays/<slug>/)
make dev      # build + serve dist/ at http://localhost:4321 (demo: /demo/, studio: /studio/)
make mcp      # start the local MCP server on stdio
npx tsx scripts/screenshots.ts   # desktop/mobile, light/dark shots into private/screenshots (needs make dev + Chrome)
npm run build && npm run server  # full site + server + local database at http://localhost:8788
npm run deploy   # build, migrate the D1 database, deploy to https://margins.traviszane.com (Cloudflare Pages)
```

Local server settings go in `.dev.vars` (gitignored): `GOOGLE_CLIENT_ID`, `SESSION_SECRET` (32+
random characters), `ADMIN_EMAIL`, and `DEV_LOGIN=1` to allow the fake sign-in button at
`/account/?dev=someone@example.test` (localhost only; never set in production).

Google connect needs `GOOGLE_CLIENT_ID`, `GOOGLE_API_KEY` and `GOOGLE_APP_ID` (project number) in
`.env`; the build writes them into the studio page (they are public by design). "Try it with a demo
essay" works without them.

## Folder map

| Path | What it holds |
|---|---|
| `packages/core/src/` | The pipeline. Runs unchanged in the browser and Node. |
| `packages/core/src/parse/` | `docx.ts` (.docx → Draft), `sources-file.ts` (CSV / Markdown sources) |
| `packages/core/src/redact.ts` | `applyRedactions()`: the only code that reads original text |
| `packages/core/src/bundle.ts` | Redacted project → public `process.json` + files, stats, timeline |
| `packages/core/src/tabs.ts` | One or several tabs of a multi-tab Doc as one essay: `selectTabs()` finds each chosen tab in every version and drops the rest before redaction |
| `packages/core/src/sections.ts` | Sections under top-level headings: `docSections()`, `excludeSections()` drop switched-off sections before redaction; `cutsForKept()`; `trimDraft()` / `peopleIn()` (also used by `tabs.ts`) |
| `packages/core/src/textdiff.ts` | Word diff that stays fast on long Docs (paragraphs first, then words) |
| `packages/core/src/og.ts` | Social image / badge SVG from title + stats |
| `packages/core/src/media.ts` | Strips image metadata (EXIF, XMP, text chunks) byte-level |
| `packages/core/src/scan.ts` | Searches output files for secrets in every encoding (tests, publish) |
| `packages/core/test/` | Vitest suite; `canary.test.ts` is required; `fixtures/` builds .docx in code |
| `apps/viewer/src/` | Process page: `markup.ts` (shared HTML), `render.ts` (full page), `client/main.ts` (cards, scrubber, compare), `styles.css`, `package.ts` (site page, self-host folder, single file), `badge.ts` |
| `apps/studio/` | Studio: `src/studio.ts` (versions → review & cut → details → preview & download), `src/google.ts` (sign-in, picker, revisions, tabs), `src/png.ts` (social image in the browser) |
| `apps/server/src/` | Hosted publishing (Cloudflare Pages Functions + D1): `server.ts` (`/api/*`, `/@handle/<slug>/`), `auth.ts` (Google ID token, signed cookie). Re-validates and re-renders every upload; never serves writer HTML |
| `apps/account/`, `apps/admin/` | Signed-in pages: request to publish, your pages, report a page, `/disconnect/` (remove Google access, erase browser data, delete account); admin approvals |
| `packages/core/src/validate.ts` | `validateBundle()`: rebuilds an uploaded bundle field by field; `checkMedia()` |
| `functions/`, `migrations/`, `wrangler.toml` | Pages Functions entry, D1 schema, Cloudflare config |
| `apps/site/` | `build.ts` (site → `dist/`), `og-png.ts` (SVG → PNG with resvg), `brand.ts` (favicon, home social image), `public/` |
| `samples/demo-essay.ts` | Demo essay built through the real redaction pipeline |
| `scripts/` | `serve.ts` (local static server), `screenshots.ts` |
| `docs/` | `plan.md`, `google-import.md` (Google API findings), later `how-it-works.md` |
| `essays/` | Published redacted bundles only (later) |
| `src/margins/` | Template's Python `ask()` (AI) and MCP server. Never used on drafts. |
| `prompts/`, `schemas/` | Template prompts/schemas for `ask()` |
| `tests/` | pytest suite for the Python side |
| `config.toml` | AI provider/model and paths |
| `.agents/skills/` | Agent Skills (`<skill>/SKILL.md`); `.claude/skills` is a symlink to it |
| `private/` | Gitignored. Personal files only; never referenced by committed code |

## Rules

1. **All AI calls go through `margins.ai.ask()`.** Never import an AI SDK anywhere else except in a
   provider adapter in `src/margins/providers/`.
2. **Prompts live in `prompts/`** as `.md` files. No prompt text in Python code.
3. **AI output must be JSON validated against a schema in `schemas/`.** Call
   `ask(prompt, inputs, "<schema_name>")`. Plain-text output (no schema) is only for throwaway
   demos like `hello`.
4. **Tests must pass before every commit.** Run `make test`. The pre-commit hook enforces this
   once `make setup` has run. Tests never touch the network; use the `fake` provider.
5. **No scraping of LinkedIn, X or Reddit**, by any method.
6. **Nothing posts publicly without human approval.** Code may draft posts, emails or messages;
   a human publishes them.
7. **Private data never goes in the repo.** Secrets live in `.env` (gitignored) and GitHub Actions
   secrets. Personal files go in `private/`. Never print or log API keys.
8. Models and paths are set in `config.toml`, never hard-coded.
9. $0 to run: free-tier models only unless the owner says otherwise.

### Margins rules (privacy: these come first)

10. **Redact first.** Order is parse → `applyRedactions()` → everything else. Diffs, stats,
    timeline, search, metadata, social images and alt text are computed only from the
    `RedactedProject`. Never compute from the original and hide afterwards. The type system
    enforces this (`packages/core/test/types.typecheck.ts`); don't cast around it.
11. **No trace of a cut.** No "[redacted]" markers, no gaps: re-join text, drop emptied
    paragraphs, renumber ids, drop notes anchored in cuts and sources only cited there.
12. **Stale anchors block export.** If a cut no longer matches, throw `RedactionError`; never let
    the text through.
13. **Personal data is stripped by default**: emails anywhere, document metadata, image metadata,
    full names (initials unless the writer chooses a name). The parser never reads
    `docProps/app.xml`, `people.xml`, `customXml` or `settings.xml`.
14. **Drafts never leave the writer's computer.** No uploads of drafts, no analytics and no
    third-party scripts on studio pages, except Google's sign-in and picker scripts, loaded only
    after the writer clicks Connect. Only redacted bundles are ever sent or committed.
    `.gitignore` blocks `.docx` and `redactions*.json` (those files quote the cut text).
15. **No AI on drafts.** Never pass draft content to `ask()` or any model.
16. **Never choose a writer's document for them**, in code or when testing. Only the writer picks a
    file in Google's picker; tests use the demo essay.
17. **Canary tests must pass** (`packages/core/test/canary.test.ts`). Any new output format (HTML,
    PNG, zip, single-file HTML) must be added to the files those tests scan.
18. **The server only accepts redacted bundles** and treats them as untrusted: `validateBundle()`,
    server-side rendering, strict CSP on hosted pages. Writer emails are never shown on any page.
    Admin is the Google account in the `ADMIN_EMAIL` secret, which is never committed.

## How `ask()` works

`ask(prompt_name, inputs, schema_name=None)`:
1. loads `prompts/<prompt_name>.md` and replaces each `{name}` with `inputs["name"]`
   (non-strings are JSON-encoded; a missing input is an error);
2. calls the provider named in `config.toml` (or `APP_PROVIDER`);
3. retries with exponential backoff on rate limits (`[ai.retry]` in config);
4. if `schema_name` is given, parses the reply as JSON, validates it against
   `schemas/<schema_name>.json` and returns a dict; otherwise returns the text.

To add a prompt: write `prompts/<name>.md`, `schemas/<name>.json`, and a canned
`prompts/fake/<name>.json` so tests and offline runs work.

### Switching providers

Write `src/margins/providers/<name>.py` with
`complete(prompt, *, config, prompt_name, schema) -> str`, raise `RateLimitError` for retryable
errors, register it in `PROVIDERS` in `src/margins/providers/__init__.py`, and set
`provider`/`model` in `config.toml`. Nothing else changes.

## MCP server

`src/margins/mcp_server.py` uses the official MCP Python SDK v2 (`MCPServer`, formerly `FastMCP`) over stdio, so it only runs
locally. Tool `get_status` (read-only) reports the published bundles in `essays/`.

**Add a tool:** write a typed function with a clear docstring and decorate it with
`@mcp.tool()`. Pass `annotations=ToolAnnotations(readOnlyHint=True)` when it changes nothing.
Add a test in `tests/test_mcp_server.py`. Tools that write or post anything follow rule 6.

**Connect it.** Use absolute paths; replace `/ABS/PATH` with this folder's path.

- Claude Code:
  `claude mcp add margins -- /ABS/PATH/.venv/bin/python -m margins.mcp_server`
  (or add the JSON below to `.mcp.json` in the project root).
- Gemini CLI: add to `.gemini/settings.json` (project) or `~/.gemini/settings.json`.
- Antigravity: Agent panel → `...` → MCP Servers → Manage MCP Servers → View raw config, and add
  the same entry to `mcp_config.json`.
- Claude Desktop: Settings → Developer → Edit Config (`claude_desktop_config.json`).

```json
{
  "mcpServers": {
    "margins": {
      "command": "/ABS/PATH/.venv/bin/python",
      "args": ["-m", "margins.mcp_server"],
      "cwd": "/ABS/PATH"
    }
  }
}
```

Test it by hand: `npx @modelcontextprotocol/inspector .venv/bin/python -m margins.mcp_server`.

## Skills

Skills live in `.agents/skills/<name>/SKILL.md` (open Agent Skills format: YAML frontmatter with
`name` and `description`, then instructions). `.claude/skills` is a symlink to `../.agents/skills`
so Claude Code and Antigravity read the same files. On Windows, enable symlinks in git
(`git config core.symlinks true`) or copy the folder.

- `margins-dev`: how to run, test and (later) deploy Margins.

## GitHub Actions

- `test.yml`: `make setup && make test` (Node + Python) on every push and pull request.

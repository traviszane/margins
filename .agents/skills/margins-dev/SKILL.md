---
name: margins-dev
description: How to run, test and change Margins (the essay process-page tool). Use when working on Margins code, running its tests, debugging a redaction or canary failure, or adding a new output format.
---

# Working on Margins

Read `AGENTS.md` first. Its Margins rules (10–16) are about privacy and come before anything else.

## Run and test

```bash
make setup    # once: npm ci, Python venv, pre-commit hook
make test     # vitest (core + canary), tsc typecheck, pytest; offline, ~5s
npx vitest packages/core/test/redact.test.ts   # one file, watch mode
```

The pre-commit hook runs `make test`. Never bypass it (`--no-verify`).

## The pipeline (packages/core)

1. `parseDocx(bytes, { id, label, date, people })` → `Draft` (one per .docx snapshot).
   Share one `PeopleRegistry` across all drafts of a project.
2. `parseSourcesFile(text, filename)` → file sources (CSV or Markdown table).
3. `applyRedactions(project, redactionFile, essayMeta)` → `RedactedProject`, or throws
   `RedactionError` listing cuts that no longer match. `checkRedactions()` returns the same
   problems without throwing (for the studio UI).
4. `buildBundle(redacted)` → `Bundle` (`process.json`); `bundleOutputFiles(bundle)` → files.

## When a canary test fails

`canary.test.ts` prints the file, the secret and the form it was found in (raw, html-text,
base64, zip entry, png-chunk, squashed…). Find which step put it there; fix the step, never
the test. If you add a new output (HTML page, PNG, zip, single-file HTML), add it to
`allOutputs()` in `canary.test.ts` so it gets scanned.

## Adding a fixture case

Fixtures are .docx files built in code (`test/fixtures/docx-builder.ts`), never committed
binaries (`.gitignore` blocks `.docx`). Add a new canary to `CANARY` in `sample-essay.ts`,
place it where it must not survive, and add a redaction or visibility rule that should remove it.
The control test then checks the scanner can see it when nothing is redacted.

## Viewer and site

- `make dev` builds `dist/` and serves it on http://localhost:4321; the demo is at `/demo/`.
  Rebuild (`make build`) after changing `apps/viewer` or `apps/site`; there is no watch mode.
- Markup lives in `apps/viewer/src/markup.ts` and is shared by the build and the browser client,
  so the page works without JavaScript.
- New output format? Add it to `allOutputs()` in `packages/core/test/canary.test.ts` (rule 16).
- Screenshots: `npx tsx scripts/screenshots.ts [url] [outDir]` (uses system Chrome).

## Hosted server and deploy

- Local: `npm run build && npm run server` (wrangler, local D1, port 8788). `.dev.vars` holds
  `GOOGLE_CLIENT_ID`, `SESSION_SECRET`, `ADMIN_EMAIL`, `DEV_LOGIN=1`; sign in as a fake writer at
  `/account/?dev=name@example.test`.
- Deploy: `npm run deploy` → https://margins.traviszane.com (also margins-e4a.pages.dev). Production secrets are Cloudflare Pages
  secrets (`wrangler pages secret list --project-name margins`); never commit them.
- A new site address must be added in Google Cloud (project margins-517518): the "Margins Web"
  OAuth client's JavaScript origins and "API key 1" website restrictions.
- Never change DNS for traviszane.com without asking Travis first.

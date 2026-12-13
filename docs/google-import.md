# Importing from Google Docs

How Margins gets an essay's history out of Google Docs. Checked against Google's documentation
on 2026-12-11 and one real export. Re-check before changing this code: Google's APIs change.

## Decision

**Google connect is the import path.** The writer clicks *Connect Google Doc*, picks the doc in
Google's own file picker, and Margins pulls the document's revisions and comments straight into
their browser. There is no .docx upload in the interface. Internally each revision arrives as a
.docx export, so the parser from step 2 does the reading.

There is no Google export that includes history. Every download format (Word, ODT, RTF, PDF, plain
text, HTML, EPUB, Markdown) and Google Takeout contain only the current text. A Word download also
includes pending suggestions as tracked changes and comments, but **not comment replies** (verified
with a real export: the reply was missing).

## What Google's APIs provide

Sources: Drive API v3 guides *Manage revisions*, *Manage comments*, *Download and export files*,
*Export MIME types*, *Choose Google Drive API scopes*; reference pages for `revisions`, `comments`;
Google Picker guides; Docs API `documents.get`.

| Need | API | Notes |
|---|---|---|
| List versions | `GET /drive/v3/files/{id}/revisions` | Default fields are only `id, mimeType, kind, modifiedTime`; ask for `lastModifyingUser`, `exportLinks` with `fields=`. Up to 1000 per page. Writer needs owner/editor access. |
| Text of a past version | `revisions.get(fields=exportLinks)` → fetch the docx (or txt/html/md) export link | Exports are capped at 10 MB. **Verified 2026-12-12:** the export link downloads from the browser with the token in an `Authorization` header (CORS allowed). |
| Version names ("Name current version") | — | **Not exposed.** The API has no name field. Margins asks the writer to label the versions they keep. |
| Completeness | — | Google: the list "might be incomplete for files with a large revision history… Older revisions might be omitted". The Version history panel can show more than the API. |
| Suggestions | In each revision's .docx export as `w:ins` / `w:del` | Verified for the current version; assumed for past revisions (test in the spike). |
| Comments + replies | `GET /drive/v3/files/{id}/comments?fields=…` | `replies[]` in order, `resolved`, `deleted`, `quotedFileContent.value` (the highlighted text), `createdTime`. **Author email is never populated.** The `anchor` is opaque for Docs ("can't resolve internal document regions"), so Margins anchors a comment by finding its quoted text. |
| Tabs (multi-tab Docs) | Docs API `documents.get?includeTabsContent=true` with a `fields` mask for tab ids, titles, nesting and paragraph text | Current version only. A revision's .docx export holds **every tab, one after another in tab order**; there is no documented way to export one tab of a past version. So the studio lists the tabs from the Docs API and `selectTab()` (packages/core/src/tabs.ts) finds the chosen tab in each version by its text. Needs the **Google Docs API enabled** in the Cloud project; works with `drive.file`. If it's off, the studio says so and uses the whole Doc. |
| Current doc with suggestions | Docs API `documents.get?suggestionsViewMode=SUGGESTIONS_INLINE` | Latest version only; no revision parameter. Not needed if revision exports work. |

### Permission: `drive.file`

- Works for `revisions.list`, `revisions.get` and `comments.list`.
- Covers **only the files the writer picks in Google Picker**. Margins can't see anything else in their Drive.
- Classified **non-sensitive**: "straightforward verification", no paid security assessment. Broad
  scopes (`drive`, `drive.readonly`) are *restricted* and would require an assessment, so we never use them.

### Google Picker and sign-in (browser only, no server)

- Scripts: `https://apis.google.com/js/api.js` (Picker) and `https://accounts.google.com/gsi/client`
  (Google Identity Services token client).
- Needs: an API key (restricted to margins.traviszane.com and `https://docs.google.com/*`), an
  OAuth web client ID, and the Cloud project number. No client secret, no server.
- The access token lives only in page memory and is never stored or sent to Margins' servers.

## How it fits the privacy rules

- **Drafts go from Google to the writer's browser only.** All Drive calls are `fetch` from the
  studio page straight to `googleapis.com` / `docs.google.com`.
- **Exception to "no third-party scripts on studio pages"**: the two Google scripts above. They load
  only after the writer clicks *Connect Google Doc*, and the studio's CSP allows only Google's hosts
  (`apis.google.com`, `accounts.google.com`, `content.googleapis.com`, `www.googleapis.com`,
  `docs.googleapis.com`, `docs.google.com`). Before the click, the studio page makes no network requests at all.
- `quotedFileContent` is used only to anchor comments and is never exported. Cuts apply to it like
  any other text.
- Revision `lastModifyingUser` emails, if present, are dropped at parse time like every other email.

## Studio flow

1. **Connect**: sign in with Google (`drive.file`), pick the doc. If it has two or more tabs, pick
   the tab the essay is in (tabs inside tabs are listed indented). Cuts and labels are saved per tab.
2. **Versions**: Margins lists revisions (often hundreds) and pre-selects a sensible few: one per
   writing day, plus the latest. The writer adds or removes versions and labels them ("First draft",
   "After Sam's edits"). Version labels and dates come from here.
3. **Fetch**: download only the selected revisions as .docx (in parallel, with progress), parse each
   one as a Draft. Fetch comments with replies once and anchor them to the version where their quoted
   text appears. A comment with no match is shown as a general note on the final version, or hidden
   if the writer prefers.
4. Review → cut → preview → publish/download, as in the plan.
5. **Refresh**: re-importing later pulls new revisions; saved cuts re-apply. A cut that no longer
   matches blocks export (step 2 behaviour).

## Risks and the spike that settles them (start of step 4)

1. **CORS on revision exports (blocking question).** If a browser can't fetch the export link with
   the token, the only fallback that keeps drafts off our servers is: the writer names versions in
   Google and downloads each as Word. A proxy through our Worker would work technically, but drafts
   would pass through a server. That breaks the core promise, so it's not an option without your
   say-so.
2. **Missing old revisions** on heavily edited docs: show the writer what the API returned and say
   when the earliest version is missing. If needed, they can add a Word download of an early copy.
3. **Revision granularity**: unknown until tested on a real essay; the version picker handles both
   "too many" and "too few".
4. **Google OAuth app setup** (one-time, Travis's Google account): a Cloud project, enabling the Drive,
   Picker and Docs APIs, OAuth consent screen (app name, privacy policy, homepage on margins.traviszane.com),
   an API key and a web client ID. While unverified, sign-in shows "unverified app" and is capped at
   100 users. Brand verification for a non-sensitive scope is free.


## Spike result (2026-12-12)

From a `localhost` page with only the writer's `drive.file` token: `revisions.list` returned the
versions with `exportLinks`; each `.docx` export downloaded in the browser (valid zip); `comments.list`
returned comments with replies. So the studio downloads versions directly and needs no proxy.

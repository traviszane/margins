// Google connect for the studio. Google's scripts load only after the writer clicks Connect.
// Scope drive.file: Margins can open only the doc the writer picks in Google's own picker.
// The access token lives in this tab's memory and is never stored or sent anywhere but Google.

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const google: any;
declare const gapi: any;

export interface GoogleConfig {
  clientId: string;
  apiKey: string;
  appId: string;
}

export type { DocTab } from "../../../packages/core/src/tabs.js";
import { tabsFromDocsApi, type DocTab } from "../../../packages/core/src/tabs.js";

export interface Revision {
  id: string;
  modifiedTime: string;
  docxUrl?: string;
}

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function loadScript(src: string): Promise<void> {
  if (document.querySelector(`script[src="${src}"]`)) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => res();
    s.onerror = () => rej(new Error("Couldn’t reach Google. Check your connection and try again."));
    document.head.append(s);
  });
}

export async function signIn(cfg: GoogleConfig): Promise<string> {
  await loadScript("https://accounts.google.com/gsi/client");
  return new Promise((res, rej) => {
    google.accounts.oauth2
      .initTokenClient({
        client_id: cfg.clientId,
        scope: SCOPE,
        callback: (r: any) => (r.error ? rej(new Error(r.error_description || r.error)) : res(r.access_token)),
        error_callback: (e: any) => rej(new Error(e.type === "popup_closed" ? "Sign-in window was closed." : "Sign-in didn’t finish.")),
      })
      .requestAccessToken();
  });
}

export async function pickDoc(cfg: GoogleConfig, token: string): Promise<{ id: string; name: string } | null> {
  await loadScript("https://apis.google.com/js/api.js");
  await new Promise<void>((r) => gapi.load("picker", r));
  return new Promise((res) => {
    const view = new google.picker.DocsView(google.picker.ViewId.DOCUMENTS).setMode(google.picker.DocsViewMode.LIST).setOwnedByMe(true);
    new google.picker.PickerBuilder()
      .addView(view)
      .setTitle("Choose the essay to make a process page for")
      .setOAuthToken(token)
      .setDeveloperKey(cfg.apiKey)
      .setAppId(cfg.appId)
      .setCallback((d: any) => {
        if (d.action === google.picker.Action.PICKED) res({ id: d.docs[0].id, name: d.docs[0].name });
        if (d.action === google.picker.Action.CANCEL) res(null);
      })
      .build()
      .setVisible(true);
  });
}

async function api(token: string, url: string): Promise<any> {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 401) throw new Error("Your Google sign-in expired. Connect again.");
  if (!r.ok) throw new Error(`Google said no (${r.status}). You need to be an owner or editor of the doc.`);
  return r.json();
}

export async function listRevisions(token: string, fileId: string): Promise<Revision[]> {
  const out: Revision[] = [];
  let page = "";
  do {
    const q = `pageSize=1000&fields=nextPageToken,revisions(id,modifiedTime,exportLinks)${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`;
    const j = await api(token, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/revisions?${q}`);
    for (const r of j.revisions ?? []) out.push({ id: r.id, modifiedTime: r.modifiedTime, docxUrl: r.exportLinks?.[DOCX] });
    page = j.nextPageToken ?? "";
  } while (page);
  return out;
}

export async function downloadRevision(token: string, rev: Revision): Promise<Uint8Array> {
  if (!rev.docxUrl) throw new Error("Google didn’t offer a download for this version.");
  const r = await fetch(rev.docxUrl, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Couldn’t download a version (${r.status}).`);
  return new Uint8Array(await r.arrayBuffer());
}

/** Comments with their replies. Only display names are requested, never email addresses. */
export async function listComments(token: string, fileId: string): Promise<import("../../../packages/core/src/parse/drive-comments.js").DriveComment[]> {
  const out = [];
  let page = "";
  do {
    const fields = "nextPageToken,comments(content,deleted,resolved,createdTime,author(displayName),replies(content,deleted,createdTime,author(displayName)))";
    const q = `pageSize=100&includeDeleted=false&fields=${encodeURIComponent(fields)}${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`;
    const j = await api(token, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/comments?${q}`);
    out.push(...(j.comments ?? []));
    page = j.nextPageToken ?? "";
  } while (page);
  return out;
}

/** Paragraph text of one tab, then its tabs inside it (Google allows three levels). */
function tabFields(level: number): string {
  const text = "paragraph(elements(textRun(content)))";
  const body = `documentTab(body(content(${text},table(tableRows(tableCells(content(${text})))))))`;
  return `tabProperties(tabId,title,nestingLevel),${body}${level > 1 ? `,childTabs(${tabFields(level - 1)})` : ""}`;
}

/**
 * The Doc's tabs as they are now, in the order Google exports them. Uses the Docs API with the
 * same drive.file permission. Throws with a plain message when Google won't say.
 */
export async function listTabs(token: string, fileId: string): Promise<DocTab[]> {
  const q = `includeTabsContent=true&fields=${encodeURIComponent(`tabs(${tabFields(3)})`)}`;
  const r = await fetch(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(fileId)}?${q}`, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 401) throw new Error("Your Google sign-in expired. Connect again.");
  if (!r.ok) {
    const body = await r.text().catch(() => "");
    if (/SERVICE_DISABLED|has not been used|is disabled/i.test(body)) throw new Error("TABS_API_OFF");
    throw new Error(`Google didn’t list this Doc’s tabs (${r.status}).`);
  }
  return tabsFromDocsApi(await r.json());
}

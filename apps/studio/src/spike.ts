// Step 4 spike: can a browser page, with only the writer's token, list a Google Doc's versions
// and download each one as .docx? Nothing is uploaded anywhere; results are shown on the page.
// Google's scripts load only after the writer clicks Connect.

declare const google: any;
declare const gapi: any;
declare const MARGINS_GOOGLE: { clientId: string; apiKey: string; appId: string };

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const $ = (s: string) => document.querySelector(s) as HTMLElement;
const log = (msg: string, ok?: boolean) => {
  const li = document.createElement("li");
  li.textContent = msg;
  if (ok !== undefined) li.className = ok ? "ok" : "bad";
  $("#log").append(li);
};

function loadScript(src: string): Promise<void> {
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => res();
    s.onerror = () => rej(new Error(`Couldn't load ${src}`));
    document.head.append(s);
  });
}

async function getToken(): Promise<string> {
  await loadScript("https://accounts.google.com/gsi/client");
  return new Promise((res, rej) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: MARGINS_GOOGLE.clientId,
      scope: SCOPE,
      callback: (r: any) => (r.error ? rej(new Error(r.error)) : res(r.access_token)),
      error_callback: (e: any) => rej(new Error(e.type ?? "auth error")),
    });
    client.requestAccessToken();
  });
}

async function pickDoc(token: string): Promise<{ id: string; name: string }> {
  await loadScript("https://apis.google.com/js/api.js");
  await new Promise<void>((r) => gapi.load("picker", r));
  return new Promise((res, rej) => {
    const view = new google.picker.DocsView(google.picker.ViewId.DOCUMENTS).setMode(google.picker.DocsViewMode.LIST);
    new google.picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(token)
      .setDeveloperKey(MARGINS_GOOGLE.apiKey)
      .setAppId(MARGINS_GOOGLE.appId)
      .setCallback((d: any) => {
        if (d.action === google.picker.Action.PICKED) res({ id: d.docs[0].id, name: d.docs[0].name });
        if (d.action === google.picker.Action.CANCEL) rej(new Error("Picker cancelled"));
      })
      .build()
      .setVisible(true);
  });
}

async function api(token: string, url: string) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

async function tryDownload(label: string, url: string, init: RequestInit): Promise<number | null> {
  try {
    const r = await fetch(url, init);
    if (!r.ok) {
      log(`${label}: HTTP ${r.status}`, false);
      return null;
    }
    const bytes = new Uint8Array(await r.arrayBuffer());
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
    log(`${label}: ${bytes.length.toLocaleString()} bytes${isZip ? ", a valid .docx" : ", NOT a docx"}`, isZip);
    return isZip ? bytes.length : null;
  } catch (e) {
    log(`${label}: blocked (${(e as Error).message}; usually CORS)`, false);
    return null;
  }
}

async function run() {
  $("#log").replaceChildren();
  try {
    const token = await getToken();
    log("Signed in with access to picked files only (drive.file)", true);
    const doc = await pickDoc(token);
    log(`Picked a doc (${doc.name.length} characters in its name; name not stored)`, true);

    const base = `https://www.googleapis.com/drive/v3/files/${doc.id}`;
    const list = await api(token, `${base}/revisions?pageSize=1000&fields=revisions(id,modifiedTime,exportLinks)`);
    const revs: any[] = list.revisions ?? [];
    log(`Versions the API lists: ${revs.length}`, revs.length > 0);
    if (revs.length) log(`Oldest ${revs[0].modifiedTime.slice(0, 10)}, newest ${revs.at(-1).modifiedTime.slice(0, 10)}`);

    const comments = await api(token, `${base}/comments?pageSize=100&includeDeleted=false&fields=comments(id,resolved,replies(id))`);
    const cs: any[] = comments.comments ?? [];
    log(`Comments: ${cs.length}, replies: ${cs.reduce((n, c) => n + (c.replies?.length ?? 0), 0)}`, true);

    const sample = [revs[0], revs[Math.floor(revs.length / 2)], revs.at(-1)].filter((r, i, a) => r && a.indexOf(r) === i);
    for (const r of sample) {
      const link = r.exportLinks?.["application/vnd.openxmlformats-officedocument.wordprocessingml.document"];
      log(`Version ${r.modifiedTime.slice(0, 10)}: export link ${link ? "present" : "missing"}`, !!link);
      if (!link) continue;
      const got = await tryDownload("  download with Authorization header", link, { headers: { Authorization: `Bearer ${token}` } });
      if (got === null) await tryDownload("  download with token in URL", `${link}&access_token=${encodeURIComponent(token)}`, {});
    }
    log("Done. Nothing was sent anywhere except Google.", true);
  } catch (e) {
    log(`Stopped: ${(e as Error).message}`, false);
  }
}

$("#connect").addEventListener("click", run);

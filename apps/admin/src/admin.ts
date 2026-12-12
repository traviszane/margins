// /admin/: Travis approves or rejects requests, unpublishes pages, blocks writers, reads reports.
// The server only answers if the signed-in Google account is ADMIN_EMAIL.
import { call, esc, me, signInButton } from "../../account/src/api.js";

interface Writer { sub: string; email: string; name: string; handle: string; status: string; site: string; links: string; reason: string; note: string | null; created: string }
interface Data {
  writers: Writer[];
  pages: { handle: string; slug: string; title: string; updated: string }[];
  reports: { id: number; handle: string; slug: string; reason: string; created: string }[];
  usage: { pages: number; bytes: number; maxPages: number };
}

const app = document.querySelector("#app") as HTMLElement;

async function render() {
  const m = await me().catch(() => null);
  if (!m?.signedIn) {
    app.innerHTML = `<section class="hero"><h1>Admin</h1><div class="actions" id="signin"></div></section>`;
    await signInButton(document.querySelector("#signin")!).then(render, (e) => alert(e.message));
    return;
  }
  if (!m.admin) {
    app.innerHTML = `<section class="panel"><h1>Admins only.</h1><p class="lede"><a href="/account/">Go to your account</a></p></section>`;
    return;
  }
  const d = await call<Data>("/admin");
  const pending = d.writers.filter((w) => w.status === "pending");
  const others = d.writers.filter((w) => w.status !== "pending");
  const links = (w: Writer) => (JSON.parse(w.links || "[]") as string[]).map((l) => `<a href="${esc(l)}" target="_blank" rel="noopener noreferrer">${esc(l)}</a>`).join("<br>");
  const req = (w: Writer) => `<li class="req">
      <p><strong>${esc(w.name)}</strong> · @${esc(w.handle)} · ${esc(w.email)} <span class="hint">${esc(w.created.slice(0, 10))}</span></p>
      ${w.site ? `<p>Site: <a href="${esc(w.site)}" target="_blank" rel="noopener noreferrer">${esc(w.site)}</a></p>` : ""}
      <p>${links(w)}</p><blockquote>${esc(w.reason)}</blockquote>
      <label>Note (optional, shown to them) <input type="text" data-note="${esc(w.sub)}"></label>
      <div class="actions"><button type="button" class="primary" data-act="approve" data-sub="${esc(w.sub)}">Approve</button>
      <button type="button" data-act="reject" data-sub="${esc(w.sub)}">Reject</button>
      <button type="button" data-copy="${esc(w.sub)}">Copy reply email</button></div></li>`;
  app.innerHTML = `<section class="panel wide">
    <h1>Admin</h1>
    <p class="hint">${d.usage.pages} of ${d.usage.maxPages} pages · ${(d.usage.bytes / 1e6).toFixed(1)} MB stored (free database limit: 500 MB). When the page limit is reached, Publish turns into Download.</p>
    <h2>Requests (${pending.length})</h2><ul class="list">${pending.map(req).join("") || '<li class="hint">No pending requests.</li>'}</ul>
    <h2>Reports (${d.reports.length})</h2><ul class="list">${d.reports
      .map((r) => `<li><a href="/@${esc(r.handle)}/${esc(r.slug)}/" target="_blank">@${esc(r.handle)}/${esc(r.slug)}</a>: ${esc(r.reason)} <span class="hint">${esc(r.created.slice(0, 10))}</span>
        <button type="button" class="link" data-unpub="${esc(r.handle)}/${esc(r.slug)}">Unpublish</button> <button type="button" class="link" data-resolve="${r.id}">Dismiss</button></li>`)
      .join("") || '<li class="hint">No open reports.</li>'}</ul>
    <h2>Pages (${d.pages.length})</h2><ul class="list">${d.pages
      .map((p) => `<li><a href="/@${esc(p.handle)}/${esc(p.slug)}/" target="_blank">${esc(p.title)}</a> <span class="hint">@${esc(p.handle)} · ${esc(p.updated.slice(0, 10))}</span> <button type="button" class="link" data-unpub="${esc(p.handle)}/${esc(p.slug)}">Unpublish</button></li>`)
      .join("") || '<li class="hint">No pages yet.</li>'}</ul>
    <h2>Writers</h2><ul class="list">${others
      .map((w) => `<li>${esc(w.name)} · @${esc(w.handle)} · ${esc(w.email)} · <strong>${esc(w.status)}</strong>
        ${w.status !== "blocked" ? `<button type="button" class="link" data-act="block" data-sub="${esc(w.sub)}">Block</button>` : `<button type="button" class="link" data-act="approve" data-sub="${esc(w.sub)}">Unblock</button>`}</li>`)
      .join("") || '<li class="hint">None yet.</li>'}</ul>
  </section>`;
  (app as HTMLElement & { _writers?: Writer[] })._writers = d.writers;
}

app.addEventListener("click", async (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (!b) return;
  const d = b.dataset;
  try {
    if (d.act && d.sub) {
      if (d.act === "block" && !confirm("Block this writer? Their pages will be removed.")) return;
      const note = document.querySelector<HTMLInputElement>(`[data-note="${CSS.escape(d.sub)}"]`)?.value ?? "";
      await call("/admin/writer", { body: { sub: d.sub, action: d.act, note } });
      return render();
    }
    if (d.unpub) {
      const [handle, slug] = d.unpub.split("/");
      if (!confirm(`Unpublish @${handle}/${slug}?`)) return;
      await call("/admin/unpublish", { body: { handle, slug } });
      return render();
    }
    if (d.resolve) {
      await call("/admin/resolve-report", { body: { id: Number(d.resolve) } });
      return render();
    }
    if (d.copy) {
      const w = ((app as HTMLElement & { _writers?: Writer[] })._writers ?? []).find((x) => x.sub === d.copy);
      if (!w) return;
      const text = `Hi ${w.name.split(" ")[0]},\n\nThanks for asking to use Margins. You're approved: sign in at https://margins.traviszane.com/account/ and publish from the studio. Your pages will live at margins.traviszane.com/@${w.handle}.\n\nTravis`;
      await navigator.clipboard.writeText(text);
      b.textContent = "Copied";
    }
  } catch (err) {
    alert((err as Error).message);
  }
});

render();

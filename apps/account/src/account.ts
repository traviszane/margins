// /account/: sign in, ask to host on Margins, see your status, manage your pages.
import { call, esc, me, signInButton, signOut, type Me } from "./api.js";

const app = document.querySelector("#app") as HTMLElement;

async function render() {
  let m: Me;
  try {
    m = await me();
  } catch {
    app.innerHTML = `<p class="status err">Couldn’t reach Margins. Try again in a moment.</p>`;
    return;
  }
  if (!m.signedIn) {
    app.innerHTML = `<section class="hero"><p class="kicker">Publish on Margins</p><h1>Host your process pages here.</h1>
      <p class="lede">Anyone can use the studio and download their page to host anywhere. To publish on margins.traviszane.com, sign in and ask. <a href="https://substack.com/@traviszane" target="_blank" rel="noopener">Travis</a> reads every request.</p>
      <div class="actions" id="signin"></div>
      <p class="hint">Signing in only tells Margins your name and email address. It doesn’t give access to your Google Drive.</p></section>`;
    await signInButton(document.querySelector("#signin")!).then(render, (e) => fail(e));
    return;
  }
  const w = m.writer;
  const head = `<p class="hint">Signed in as ${esc(m.email)} · <button type="button" class="link" data-act="out">Sign out</button>${m.admin ? ' · <a href="/admin/">Admin</a>' : ""}</p>`;
  if (!w || w.status === "rejected") {
    app.innerHTML = `<section class="panel form">${head}<h1>Ask to publish on Margins</h1>
      ${w?.status === "rejected" ? `<div class="problem">Your last request wasn’t approved${w.note ? `: ${esc(w.note)}` : "."} You can send a new one.</div>` : ""}
      <p class="lede">Tell Travis a little about your writing. You’ll hear back by email.</p>
      <form id="req">
        <label>Your name <input name="name" value="${esc(m.name)}" required></label>
        <label>Profile name <span class="hint">Your pages will live at margins.traviszane.com/@<b>name</b></span><input name="handle" required pattern="[a-z0-9][a-z0-9-]{1,29}" placeholder="e.g. alexmoreno"></label>
        <label>Your newsletter or site <input name="site" type="url" placeholder="https://…"></label>
        <label>Links to 1–3 pieces of your writing <input name="l1" type="url" required placeholder="https://…"><input name="l2" type="url" placeholder="https://…"><input name="l3" type="url" placeholder="https://…"></label>
        <label>Why would you like to use Margins? <textarea name="reason" rows="4" required minlength="10"></textarea></label>
        <label class="opt"><input type="checkbox" name="agree" required> I’ve read the <a href="/terms/" target="_blank">terms</a>: I have the rights to what I publish and permission from people whose comments I show.</label>
        <div class="actions"><button class="primary" type="submit">Send request</button></div>
      </form></section>`;
    document.querySelector<HTMLFormElement>("#req")!.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = new FormData(e.target as HTMLFormElement);
      try {
        await call("/request", {
          body: { name: f.get("name"), handle: String(f.get("handle")).toLowerCase(), site: f.get("site"), links: [f.get("l1"), f.get("l2"), f.get("l3")].filter(Boolean), reason: f.get("reason"), agree: f.get("agree") === "on" },
        });
        render();
      } catch (err) {
        fail(err);
      }
    });
    return;
  }
  if (w.status === "pending") {
    app.innerHTML = `<section class="panel">${head}<h1>Request sent.</h1><p class="lede">Travis will look at it soon and you’ll hear back by email. Meanwhile, the <a href="/studio/">studio</a> works for everyone: you can make and download a page now.</p></section>`;
    return;
  }
  if (w.status === "blocked") {
    app.innerHTML = `<section class="panel">${head}<h1>Publishing isn’t available for this account.</h1><p class="lede">You can still use the <a href="/studio/">studio</a> and host your page yourself.</p></section>`;
    return;
  }
  const pages = (m.pages ?? [])
    .map((p) => `<li><a href="/@${esc(w.handle)}/${esc(p.slug)}/">${esc(p.title)}</a> <span class="hint">updated ${esc(p.updated.slice(0, 10))}</span> <button type="button" class="link" data-del="${esc(p.slug)}" data-title="${esc(p.title)}">Delete</button></li>`)
    .join("");
  app.innerHTML = `<section class="panel">${head}<h1>Your pages</h1>
    <p class="lede">Your profile: <a href="/@${esc(w.handle)}">margins.traviszane.com/@${esc(w.handle)}</a>. To publish or update a page, open the <a href="/studio/">studio</a> and choose <em>Publish on Margins</em> at the last step.</p>
    <ul class="list big">${pages || '<li class="hint">No pages yet.</li>'}</ul></section>`;
}

function fail(e: unknown) {
  const p = document.createElement("p");
  p.className = "status err";
  p.setAttribute("role", "alert");
  p.textContent = (e as Error).message;
  app.prepend(p);
}

app.addEventListener("click", async (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (!b) return;
  if (b.dataset.act === "out") {
    await signOut();
    return render();
  }
  if (b.dataset.del) {
    if (!confirm(`Delete “${b.dataset.title}” from Margins? The page will stop working. You can publish it again from the studio.`)) return;
    try {
      await call(`/pages/${b.dataset.del}`, { method: "DELETE" });
      render();
    } catch (err) {
      fail(err);
    }
  }
});

render();

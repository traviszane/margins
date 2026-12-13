// /disconnect/: remove Margins' access to your Google account and erase what Margins keeps.
import { call, esc, me } from "./api.js";

const app = document.querySelector("#app") as HTMLElement;
const localKeys = () => Object.keys(localStorage).filter((k) => k.startsWith("margins:"));

async function render() {
  const m = await me().catch(() => null);
  const n = localKeys().length;
  app.innerHTML = `<section class="panel"><h1>Disconnect & erase all data</h1>
    <p class="lede">You can undo everything Margins was allowed to do, at any time.</p>

    <h2>1. Remove Margins from your Google account</h2>
    <p>Google keeps the list of apps you’ve allowed. Open it, choose <strong>Margins</strong>, and remove its access. After that, Margins can’t open any of your files or sign you in until you connect again.</p>
    <p><a class="button" href="https://myaccount.google.com/connections" target="_blank" rel="noopener">Open Google’s connected apps page ↗</a></p>
    <p class="hint">This is Google’s own page (myaccount.google.com). Margins never sees your Google password.</p>

    <h2>2. Erase what’s saved in this browser</h2>
    <p>The studio saves your cuts and settings in this browser so you can come back to them. Your drafts are never saved or uploaded.</p>
    <p><button type="button" data-act="local" ${n ? "" : "disabled"}>${n ? `Erase ${n} saved essay${n === 1 ? "" : "s"} from this browser` : "Nothing saved in this browser"}</button></p>
    <p class="hint">Do this on each computer or browser where you used the studio. Cut lists you downloaded as files stay on your computer; delete them like any other file.</p>

    <h2>3. Delete your Margins account</h2>
    ${
      m?.signedIn && m.writer
        ? `<p>Signed in as ${esc(m.email)}. This deletes your request, your profile${m.pages?.length ? ` and your ${m.pages.length} published page${m.pages.length === 1 ? "" : "s"}` : ""} from Margins for good. It can’t be undone.</p>
           <p><button type="button" class="danger" data-act="account">Delete my Margins account</button></p>`
        : m?.signedIn
          ? `<p>Signed in as ${esc(m.email)}. You haven’t asked to publish, so Margins keeps nothing about you. <button type="button" class="link" data-act="signout">Sign out</button></p>`
          : `<p>Only needed if you asked to publish on Margins. <a href="/account/">Sign in</a> to delete your account and pages. If you never signed in, Margins keeps nothing about you.</p>`
    }
  </section>`;
}

app.addEventListener("click", async (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (!b) return;
  try {
    if (b.dataset.act === "local") {
      if (!confirm("Erase all Margins cuts and settings saved in this browser?")) return;
      localKeys().forEach((k) => localStorage.removeItem(k));
      sessionStorage.clear();
    }
    if (b.dataset.act === "account") {
      if (!confirm("Delete your Margins account and every page you published? This can’t be undone.")) return;
      await call("/account", { method: "DELETE" });
      alert("Your Margins account and pages are deleted.");
    }
    if (b.dataset.act === "signout") await call("/logout", { body: {} });
    render();
  } catch (err) {
    alert((err as Error).message);
  }
});

render();

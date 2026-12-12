// /account/report/?page=handle/slug: anyone can report a hosted page.
import { call, esc } from "./api.js";
const app = document.querySelector("#app") as HTMLElement;
const page = new URLSearchParams(location.search).get("page") ?? "";
app.innerHTML = `<section class="panel form"><h1>Report a page</h1>
  <p class="lede">Page: <a href="/@${esc(page)}/">margins.traviszane.com/@${esc(page)}</a></p>
  <form id="f"><label>What’s wrong? <span class="hint">For example: it shows someone’s private writing or comments without permission, or content that isn’t the writer’s.</span><textarea name="reason" rows="5" required minlength="5"></textarea></label>
  <div class="actions"><button class="primary" type="submit">Send report</button></div></form></section>`;
document.querySelector<HTMLFormElement>("#f")!.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await call("/report", { body: { page, reason: new FormData(e.target as HTMLFormElement).get("reason") } });
    app.innerHTML = `<section class="panel"><h1>Thanks.</h1><p class="lede">Travis will look at it.</p></section>`;
  } catch (err) {
    alert((err as Error).message);
  }
});

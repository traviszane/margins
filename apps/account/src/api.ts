// Shared by the studio, account and admin pages: Google sign-in (identity only, no Drive access)
// and calls to Margins' own /api. Google's script loads only when a sign-in button is shown.

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const google: any;
declare const MARGINS_GOOGLE: { clientId: string };

export interface Me {
  signedIn: boolean;
  name?: string;
  email?: string;
  admin?: boolean;
  full?: boolean;
  writer?: { handle: string; status: "pending" | "approved" | "rejected" | "blocked"; note: string | null } | null;
  pages?: { slug: string; title: string; updated: string }[];
}

export async function call<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(`/api${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: init.body ? { "content-type": "application/json" } : {},
    body: init.body ? JSON.stringify(init.body) : undefined,
    credentials: "same-origin",
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error ?? `Request failed (${r.status})`), { data: j, status: r.status });
  return j as T;
}

export const me = () => call<Me>("/me");

function loadGis(): Promise<void> {
  if ((window as any).google?.accounts?.id) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.onload = () => res();
    s.onerror = () => rej(new Error("Couldn’t reach Google."));
    document.head.append(s);
  });
}

/** Renders Google's "Sign in with Google" button into `el`; resolves after a successful sign-in. */
export async function signInButton(el: HTMLElement): Promise<void> {
  if (location.hostname === "localhost" && new URLSearchParams(location.search).has("dev")) {
    // Local development only (the server refuses this anywhere but localhost with DEV_LOGIN=1).
    el.innerHTML = `<button type="button" class="primary">Dev sign-in</button>`;
    return new Promise((res) =>
      el.querySelector("button")!.addEventListener("click", async () => {
        const email = new URLSearchParams(location.search).get("dev") || "writer@example.com";
        await call("/dev-login", { body: { email, name: email.split("@")[0] } });
        res();
      }),
    );
  }
  await loadGis();
  return new Promise((res, rej) => {
    google.accounts.id.initialize({
      client_id: MARGINS_GOOGLE.clientId,
      ux_mode: "popup",
      callback: async (r: { credential: string }) => {
        try {
          await call("/session", { body: { credential: r.credential } });
          res();
        } catch (e) {
          rej(e);
        }
      },
    });
    google.accounts.id.renderButton(el, { theme: "outline", size: "large", shape: "pill", text: "signin_with" });
  });
}

export const signOut = () => call("/logout", { body: {} });

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

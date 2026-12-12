// Google sign-in (ID token) and signed session cookies. No passwords, no third-party auth service.

export interface Session {
  sub: string;
  email: string;
  name: string;
  exp: number; // seconds
}

const enc = new TextEncoder();
const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

// --- Google ID token -------------------------------------------------------

let jwks: { keys: (JsonWebKey & { kid: string })[]; at: number } | null = null;

async function googleKey(kid: string): Promise<CryptoKey> {
  if (!jwks || Date.now() - jwks.at > 3600_000 || !jwks.keys.some((k) => k.kid === kid)) {
    const r = await fetch("https://www.googleapis.com/oauth2/v3/certs");
    if (!r.ok) throw new Error("Couldn’t reach Google to check the sign-in.");
    jwks = { keys: ((await r.json()) as { keys: (JsonWebKey & { kid: string })[] }).keys, at: Date.now() };
  }
  const jwk = jwks.keys.find((k) => k.kid === kid);
  if (!jwk) throw new Error("Unknown Google key.");
  return crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
}

/** Verifies a Google Sign-In credential and returns who it belongs to. */
export async function verifyGoogleIdToken(token: string, clientId: string): Promise<Omit<Session, "exp">> {
  const [h, p, sig] = token.split(".");
  if (!h || !p || !sig) throw new Error("Bad sign-in token.");
  const header = JSON.parse(new TextDecoder().decode(fromB64url(h))) as { alg: string; kid: string };
  if (header.alg !== "RS256") throw new Error("Bad sign-in token.");
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", await googleKey(header.kid), fromB64url(sig), enc.encode(`${h}.${p}`));
  if (!ok) throw new Error("Sign-in token failed verification.");
  const c = JSON.parse(new TextDecoder().decode(fromB64url(p))) as Record<string, unknown>;
  const now = Date.now() / 1000;
  if (c.aud !== clientId) throw new Error("Sign-in token is for another app.");
  if (c.iss !== "https://accounts.google.com" && c.iss !== "accounts.google.com") throw new Error("Sign-in token has the wrong issuer.");
  if (typeof c.exp !== "number" || c.exp < now) throw new Error("Sign-in expired. Try again.");
  if (c.email_verified !== true || typeof c.email !== "string") throw new Error("Your Google email isn’t verified.");
  return { sub: String(c.sub), email: c.email.toLowerCase(), name: typeof c.name === "string" ? c.name : c.email.split("@")[0]! };
}

// --- Session cookie (HMAC-signed, HttpOnly) --------------------------------

const COOKIE = "margins_session";
const DAYS = 14;

async function hmac(secret: string, data: string): Promise<string> {
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must be set (32+ characters).");
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

export async function sessionCookie(s: Omit<Session, "exp">, secret: string, secure: boolean): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify({ ...s, exp: Math.floor(Date.now() / 1000) + DAYS * 86400 })));
  const value = `${payload}.${await hmac(secret, payload)}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${secure ? "; Secure" : ""}`;
}

export const clearCookie = (secure: boolean) => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;

export async function readSession(req: Request, secret: string): Promise<Session | null> {
  const m = (req.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return null;
  const [payload, sig] = m[1]!.split(".");
  if (!payload || !sig) return null;
  const want = await hmac(secret, payload);
  if (want.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff) return null;
  const s = JSON.parse(new TextDecoder().decode(fromB64url(payload))) as Session;
  return s.exp > Date.now() / 1000 ? s : null;
}

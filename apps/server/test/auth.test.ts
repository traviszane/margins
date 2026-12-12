// Session cookies must be unforgeable: a tampered payload or a wrong secret is rejected.
import { describe, expect, it } from "vitest";
import { readSession, sessionCookie } from "../src/auth.js";

const SECRET = "x".repeat(40);
const who = { sub: "1", email: "writer@example.test", name: "Writer" };
const req = (cookie: string) => new Request("https://m.test/api/me", { headers: { cookie } });
const value = (setCookie: string) => setCookie.split(";")[0]!;

describe("session cookie", () => {
  it("round-trips and is HttpOnly + Secure", async () => {
    const c = await sessionCookie(who, SECRET, true);
    expect(c).toMatch(/HttpOnly/);
    expect(c).toMatch(/Secure/);
    expect(await readSession(req(value(c)), SECRET)).toMatchObject(who);
  });
  it("rejects a tampered payload, a wrong secret and garbage", async () => {
    const v = value(await sessionCookie(who, SECRET, true));
    const [name, rest] = v.split("=");
    const [payload, sig] = rest!.split(".");
    const forged = btoa(JSON.stringify({ ...who, email: "admin@example.test", exp: 9e9 })).replace(/=+$/, "");
    expect(await readSession(req(`${name}=${forged}.${sig}`), SECRET)).toBeNull();
    expect(await readSession(req(v), "y".repeat(40))).toBeNull();
    expect(await readSession(req(`${name}=${payload}`), SECRET)).toBeNull();
    expect(await readSession(req("other=1"), SECRET)).toBeNull();
  });
  it("refuses a short secret", async () => {
    await expect(sessionCookie(who, "short", true)).rejects.toThrow();
  });
});

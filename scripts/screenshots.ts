// Screenshots of a process page for review: desktop + mobile, light + dark, plus interactions.
// Usage: npm run dev (in another terminal), then: npx tsx scripts/screenshots.ts [url] [outDir]
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const url = process.argv[2] ?? "http://localhost:4321/demo/";
const out = process.argv[3] ?? "private/screenshots";
mkdirSync(out, { recursive: true });
const executablePath = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const browser = await chromium.launch({ executablePath, headless: true });
async function shoot(name: string, opts: { width: number; height: number; mobile?: boolean; dark?: boolean }, act?: (p: import("playwright-core").Page) => Promise<void>, full = false) {
  const ctx = await browser.newContext({
    viewport: { width: opts.width, height: opts.height },
    deviceScaleFactor: 2,
    isMobile: !!opts.mobile,
    hasTouch: !!opts.mobile,
    colorScheme: opts.dark ? "dark" : "light",
  });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  if (act) await act(page);
  await page.screenshot({ path: join(out, `${name}.png`), fullPage: full });
  await ctx.close();
  console.log("wrote", join(out, `${name}.png`));
}

const desktop = { width: 1440, height: 900 };
const mobile = { width: 390, height: 844, mobile: true };
const openNote = async (p: import("playwright-core").Page) => {
  const m = p.locator(".marker.m-note").first();
  await m.scrollIntoViewIfNeeded();
  await p.mouse.wheel(0, 120);
  await m.click();
  await p.waitForTimeout(400);
};
const toDraft = (i: number) => async (p: import("playwright-core").Page) => {
  await p.locator(".range").evaluate((r: HTMLInputElement, v) => { r.value = String(v); r.dispatchEvent(new Event("input", { bubbles: true })); }, i);
  await p.waitForTimeout(1400);
  await p.locator("#essay").scrollIntoViewIfNeeded();
  await p.mouse.wheel(0, -180);
  await p.waitForTimeout(300);
};

await shoot("1-desktop-light", desktop);
await shoot("2-desktop-note-open", desktop, openNote);
await shoot("3-desktop-draft2-dark", { ...desktop, dark: true }, toDraft(1));
await shoot("4-desktop-full-page", desktop, undefined, true);
await shoot("5-mobile-light", mobile);
await shoot("6-mobile-note-sheet", mobile, openNote);
await shoot("7-mobile-dark-draft2", { ...mobile, dark: true }, toDraft(1));
await shoot("8-mobile-compare", mobile, async (p) => { await p.locator("#compare").scrollIntoViewIfNeeded(); });
await browser.close();

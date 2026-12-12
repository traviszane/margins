// The demo page is built through the real pipeline; its private paragraph must not survive.
import { describe, expect, it } from "vitest";
import { scanForSecrets } from "../../../packages/core/src/scan.js";
import { DEMO_PRIVATE_TEXT, demoBundle } from "../../../samples/demo-essay.js";
import { renderPage } from "../src/render.js";

describe("demo essay", () => {
  const { bundle, files } = demoBundle();
  const html = renderPage(bundle, { css: { href: "x.css" }, js: { src: "x.js" }, assetBase: "", home: "/" });

  it("has no trace of the cut paragraph in the page or the data", () => {
    const out = [...files, { path: "index.html", bytes: new TextEncoder().encode(html) }];
    expect(scanForSecrets(out, DEMO_PRIVATE_TEXT)).toEqual([]);
  });

  it("renders the essay, stats, sources and floor", () => {
    expect(html).toContain("Small Hours");
    expect(html).toContain('id="sources"');
    expect(html).toContain('id="floor"');
    expect(html).toContain('og:image');
    expect(html).not.toMatch(/\[redacted\]/i);
  });
});

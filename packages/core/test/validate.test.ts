// The server re-checks every published bundle; it must accept real ones and reject anything else.
import { describe, expect, it } from "vitest";
import { BundleError, checkMedia, validateBundle } from "../src/validate.js";
import { demoBundle } from "../../../samples/demo-essay.js";

const real = () => JSON.parse(JSON.stringify(demoBundle().bundle));

describe("validateBundle", () => {
  it("accepts a real bundle unchanged", () => {
    const b = real();
    expect(JSON.parse(JSON.stringify(validateBundle(b)))).toEqual(b);
  });

  it("drops fields it doesn't know (nothing can be smuggled in)", () => {
    const b = real();
    b.redactions = [{ quote: "secret" }];
    b.essay.docProps = "secret";
    b.drafts[0].blocks[0].spans[0].onclick = "alert(1)";
    const out = JSON.stringify(validateBundle(b));
    expect(out).not.toContain("secret");
    expect(out).not.toContain("onclick");
  });

  it("rejects email addresses, bad slugs, bad links and wrong shapes", () => {
    const withEmail = real();
    withEmail.drafts[0].notes.push({ id: "n99", body: "write me at a@b.co", resolved: false, replies: [] });
    expect(() => validateBundle(withEmail)).toThrow(BundleError);
    const badSlug = real();
    badSlug.essay.slug = "../admin";
    expect(() => validateBundle(badSlug)).toThrow(BundleError);
    const badUrl = real();
    badUrl.essay.url = "javascript:alert(1)";
    expect(() => validateBundle(badUrl)).toThrow(BundleError);
    expect(() => validateBundle({ version: 1 })).toThrow(BundleError);
    expect(() => validateBundle("nope")).toThrow(BundleError);
  });
});

describe("checkMedia", () => {
  it("accepts a PNG named .png and rejects a mismatch", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
    expect(checkMedia("media/i1.png", png)).toBe("image/png");
    expect(() => checkMedia("media/i1.jpg", png)).toThrow(BundleError);
    expect(() => checkMedia("media/../x.png", png)).toThrow(BundleError);
  });
});

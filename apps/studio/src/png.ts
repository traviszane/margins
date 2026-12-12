// SVG → PNG in the browser, with the page's own fonts embedded so the text renders correctly.
export async function fontCss(fonts: { name: string; bytes: Uint8Array }[]): Promise<string> {
  const b64 = (u: Uint8Array) => {
    let s = "";
    for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
    return btoa(s);
  };
  const face = (family: string, f: { name: string; bytes: Uint8Array }) =>
    `@font-face{font-family:"${family}";src:url(data:font/woff2;base64,${b64(f.bytes)}) format("woff2");font-weight:100 900}`;
  return fonts
    .filter((f) => f.name.includes("latin-") && !f.name.includes("ext") && !f.name.includes("italic"))
    .map((f) => face(f.name.startsWith("inter") ? "Inter" : "Newsreader", f))
    .join("");
}

export async function svgToPng(svg: string, width: number, css: string): Promise<Uint8Array> {
  const withFonts = svg.replace(/(<svg[^>]*>)/, `$1<style>${css}</style>`);
  const url = URL.createObjectURL(new Blob([withFonts], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w0 = Number(/width="(\d+)"/.exec(svg)?.[1] ?? img.naturalWidth);
    const h0 = Number(/height="(\d+)"/.exec(svg)?.[1] ?? img.naturalHeight);
    const scale = width / w0;
    const c = document.createElement("canvas");
    c.width = Math.round(w0 * scale);
    c.height = Math.round(h0 * scale);
    const ctx = c.getContext("2d")!;
    await document.fonts.ready;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("PNG failed"))), "image/png"));
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

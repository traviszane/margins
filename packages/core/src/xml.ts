import { DOMParser } from "@xmldom/xmldom";

export const NS = {
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  wp: "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  w15: "http://schemas.microsoft.com/office/word/2012/wordml",
  w14: "http://schemas.microsoft.com/office/word/2010/wordml",
  rel: "http://schemas.openxmlformats.org/package/2006/relationships",
};

// Minimal structural types so this works with xmldom in Node and the browser alike.
export interface XNode {
  nodeType: number;
  localName?: string | null;
  namespaceURI?: string | null;
  childNodes: ArrayLike<XNode>;
  textContent: string | null;
}
export interface XElement extends XNode {
  localName: string;
  getAttributeNS(ns: string, name: string): string | null;
  getAttribute(name: string): string | null;
}

export function parseXml(text: string): XElement {
  const doc = new DOMParser().parseFromString(text, "text/xml") as unknown as {
    documentElement: XElement | null;
  };
  if (!doc.documentElement) throw new Error("Invalid XML");
  return doc.documentElement;
}

export function children(el: XNode): XElement[] {
  const out: XElement[] = [];
  const list = el.childNodes;
  for (let i = 0; i < list.length; i++) {
    const n = list[i]!;
    if (n.nodeType === 1) out.push(n as XElement);
  }
  return out;
}

export function is(el: XNode, ns: string, name: string): boolean {
  return el.nodeType === 1 && el.namespaceURI === ns && el.localName === name;
}

export function child(el: XNode, ns: string, name: string): XElement | undefined {
  return children(el).find((c) => is(c, ns, name));
}

export function descendants(el: XNode, ns: string, name: string): XElement[] {
  const out: XElement[] = [];
  const walk = (n: XNode) => {
    for (const c of children(n)) {
      if (is(c, ns, name)) out.push(c);
      walk(c);
    }
  };
  walk(el);
  return out;
}

export function wAttr(el: XElement, name: string): string | null {
  return el.getAttributeNS(NS.w, name) ?? el.getAttribute("w:" + name);
}

/** Toggle properties like <w:b/>, <w:b w:val="0"/>. */
export function isOn(el: XElement | undefined): boolean {
  if (!el) return false;
  const v = wAttr(el, "val");
  return v === null || v === "" || !["0", "false", "off", "none"].includes(v);
}

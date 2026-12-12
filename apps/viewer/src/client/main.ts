// Progressive enhancement for a process page. No network requests, no storage except the
// theme preference.

import type { Bundle } from "../../../../packages/core/src/types.js";
import { diffCounts, draftDiffHtml, draftHtml, esc, fmtDate, makeCtx } from "../markup.js";

const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T | null;
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll(sel)] as T[];

const data = $("#margins-data");
if (data) init(JSON.parse(data.textContent || "{}") as Bundle);

function init(bundle: Bundle) {
  const ctx = makeCtx(bundle);
  const last = bundle.drafts.length - 1;
  const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const essay = $("#essay")!;
  const assetBase = "";

  // ---- theme ----
  const root = document.documentElement;
  $(".theme-toggle")?.addEventListener("click", () => {
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try {
      localStorage.setItem("margins-theme", root.dataset.theme);
    } catch {
      /* private mode */
    }
  });

  // ---- cards (notes, sources, history) ----
  const card = $(".card")!;
  const cardBody = $(".card-body", card)!;
  let openMarker: HTMLElement | null = null;
  let pinned = false;
  let hoverTimer = 0;

  const unlight = () => $$(".lit").forEach((el) => el.classList.remove("lit"));
  const light = (attr: "notes" | "sources", ids: string[], scope: ParentNode = essay) => {
    for (const id of ids) $$(`[data-${attr}~="${CSS.escape(id)}"]`, scope).forEach((el) => !el.classList.contains("marker") && el.classList.add("lit"));
  };

  function show(marker: HTMLElement, pin: boolean) {
    const src = document.getElementById(marker.getAttribute("aria-controls") || "");
    if (!src) return;
    if (openMarker && openMarker !== marker) openMarker.setAttribute("aria-expanded", "false");
    openMarker = marker;
    pinned = pin;
    marker.setAttribute("aria-expanded", "true");
    cardBody.innerHTML = src.innerHTML;
    card.hidden = false;
    card.dataset.kind = [...marker.classList].find((c) => c.startsWith("m-"))?.slice(2) ?? "";
    unlight();
    const para = marker.closest(".para");
    if (marker.dataset.notes) light("notes", marker.dataset.notes.split(" "), para ?? essay);
    if (marker.dataset.sources) light("sources", marker.dataset.sources.split(" "), para ?? essay);
    position(marker);
    if (pin && isSheet()) (card.querySelector(".card-close") as HTMLElement).focus();
  }

  function hide() {
    if (!openMarker) return;
    openMarker.setAttribute("aria-expanded", "false");
    const m = openMarker;
    openMarker = null;
    pinned = false;
    card.hidden = true;
    unlight();
    if (isSheet() && document.activeElement && card.contains(document.activeElement)) m.focus();
  }

  const isSheet = () => window.matchMedia("(max-width: 899px)").matches;

  function position(marker: HTMLElement) {
    if (isSheet()) {
      card.classList.add("sheet");
      card.style.top = card.style.left = "";
      return;
    }
    card.classList.remove("sheet");
    const r = marker.getBoundingClientRect();
    const w = card.offsetWidth;
    let left = r.left + window.scrollX;
    if (left + w > window.scrollX + document.documentElement.clientWidth - 16) left = window.scrollX + document.documentElement.clientWidth - w - 16;
    card.style.left = `${Math.max(16, left)}px`;
    card.style.top = `${r.bottom + window.scrollY + 8}px`;
  }

  document.addEventListener("click", (ev) => {
    const t = ev.target as HTMLElement;
    const marker = t.closest<HTMLElement>(".marker");
    if (marker) {
      if (openMarker === marker && pinned) hide();
      else show(marker, true);
      return;
    }
    if (t.closest(".card-close")) return hide();
    const anchor = t.closest<HTMLElement>("#essay .anchor, #essay .cited");
    if (anchor) {
      // Clicking marked text opens its marker.
      const para = anchor.closest(".para");
      const id = anchor.dataset.notes?.split(" ")[0];
      const sid = anchor.dataset.sources?.split(" ")[0];
      const m = para && (id ? $(`.marker[data-notes="${CSS.escape(id)}"]`, para) : sid ? $(`.marker[data-sources="${CSS.escape(sid)}"]`, para) : null);
      if (m) return show(m, true);
    }
    const passages = t.closest<HTMLElement>(".show-passages");
    if (passages) return showPassages(passages.dataset.sources!);
    if (!card.contains(t) && pinned) hide();
  });

  document.addEventListener("pointerover", (ev) => {
    if ((ev as PointerEvent).pointerType !== "mouse") return;
    const marker = (ev.target as HTMLElement).closest<HTMLElement>(".marker");
    clearTimeout(hoverTimer);
    if (marker && !pinned) hoverTimer = window.setTimeout(() => show(marker, false), 120);
    else if (!marker && !pinned && openMarker && !card.contains(ev.target as Node)) hoverTimer = window.setTimeout(hide, 200);
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && openMarker) {
      const m = openMarker;
      hide();
      m.focus();
    }
  });
  window.addEventListener("resize", () => openMarker && position(openMarker));

  // ---- sources: highlight passages in the final draft ----
  function showPassages(sourceId: string) {
    if (current !== last) go(last, { animate: false });
    unlight();
    light("sources", [sourceId]);
    const first = $(`#essay [data-sources~="${CSS.escape(sourceId)}"]:not(.marker)`);
    if (first) {
      first.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "center" });
      const m = first.closest(".para")?.querySelector<HTMLElement>(`.marker[data-sources~="${CSS.escape(sourceId)}"]`);
      if (m) window.setTimeout(() => show(m, true), reduceMotion() ? 0 : 450);
    }
  }

  // ---- scrubber ----
  const range = $<HTMLInputElement>(".scrubber .range");
  const play = $<HTMLButtonElement>(".scrubber .play");
  const status = $(".draft-status");
  let current = last;
  let animTimer = 0;
  let playTimer = 0;

  function renderDraft(i: number) {
    essay.innerHTML = draftHtml(ctx, i, { showChanges: i !== last, margins: true, assetBase, skipLeadingTitle: true });
  }

  function setStatus(i: number, from: number) {
    if (!status) return;
    const d = bundle.drafts[i]!;
    $(".ds-label", status)!.textContent = d.label;
    $(".ds-date", status)!.textContent = fmtDate(d.date);
    const delta = $(".ds-delta", status)!;
    if (i === from || i === 0) delta.innerHTML = i === 0 ? `<span>first draft</span>` : "";
    else {
      const { added, removed } = diffCounts(bundle.drafts[Math.min(i, from)]!, bundle.drafts[Math.max(i, from)]!);
      const fwd = i > from;
      delta.innerHTML = `<span class="plus">+${fwd ? added : removed}</span><span class="minus">−${fwd ? removed : added}</span><span class="vs">vs ${esc(bundle.drafts[from]!.label)}</span>`;
    }
    status.dataset.final = String(i === last);
  }

  function go(i: number, { animate = true } = {}) {
    if (i === current) return;
    hide();
    const from = current;
    current = i;
    if (range) {
      range.value = String(i);
      range.setAttribute("aria-valuetext", `${bundle.drafts[i]!.label}, ${fmtDate(bundle.drafts[i]!.date)}`);
    }
    $$(".ticks li").forEach((li, k) => li.classList.toggle("on", k === i));
    setStatus(i, from);
    clearTimeout(animTimer);
    if (!animate || reduceMotion()) return renderDraft(i);
    // Transition: show the word diff with additions fading in and cuts fading out, then settle.
    essay.innerHTML = draftDiffHtml(bundle.drafts[from]!, bundle.drafts[i]!, "transition");
    essay.classList.remove("animating");
    void essay.offsetWidth;
    essay.classList.add("animating");
    animTimer = window.setTimeout(() => {
      essay.classList.remove("animating");
      renderDraft(i);
    }, 1100);
  }

  range?.addEventListener("input", () => {
    stop();
    go(Number(range.value));
  });
  $$(".ticks li").forEach((li) => li.addEventListener("click", () => (stop(), go(Number(li.dataset.i)))));

  function stop() {
    clearTimeout(playTimer);
    if (play) {
      play.dataset.state = "paused";
      play.setAttribute("aria-label", "Play the drafts in order");
    }
  }
  function step() {
    if (current >= last) return stop();
    go(current + 1);
    playTimer = window.setTimeout(step, reduceMotion() ? 1400 : 2400);
  }
  play?.addEventListener("click", () => {
    if (play.dataset.state === "playing") return stop();
    play.dataset.state = "playing";
    play.setAttribute("aria-label", "Pause");
    if (current >= last) go(0, { animate: false });
    playTimer = window.setTimeout(step, 900);
  });

  if (range) $$(".ticks li")[last]?.classList.add("on");
  setStatus(last, last);

  // ---- compare ----
  const form = $<HTMLFormElement>(".compare-controls");
  const out = $(".compare-out");
  function renderCompare() {
    if (!form || !out) return;
    const a = bundle.drafts[Number((form.elements.namedItem("a") as HTMLSelectElement).value)]!;
    const b = bundle.drafts[Number((form.elements.namedItem("b") as HTMLSelectElement).value)]!;
    const layout = (form.querySelector('input[name="layout"]:checked') as HTMLInputElement).value;
    out.dataset.layout = layout;
    if (a === b) {
      out.innerHTML = `<p class="muted">Pick two different drafts.</p>`;
      return;
    }
    out.innerHTML =
      layout === "inline"
        ? draftDiffHtml(a, b, "inline")
        : `<div class="col"><p class="col-h">${esc(a.label)} · ${fmtDate(a.date)}</p>${draftDiffHtml(a, b, "left")}</div><div class="col"><p class="col-h">${esc(b.label)} · ${fmtDate(b.date)}</p>${draftDiffHtml(a, b, "right")}</div>`;
  }
  form?.addEventListener("change", renderCompare);
  form?.addEventListener("submit", (e) => e.preventDefault());

  document.body.classList.add("js");
}

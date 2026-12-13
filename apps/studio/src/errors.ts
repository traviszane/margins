// Plain-language explanations for errors shown in the studio. Every error gets a
// "What does this mean?" section with what happened and how to fix it.

import { esc } from "../../viewer/src/markup.js";

interface Explanation {
  what: string;
  fix: string[];
}

const SAFE = "Your document is untouched, and nothing was uploaded.";

const RULES: { test: RegExp; explain: Explanation }[] = [
  {
    test: /maximum call stack|too much recursion|stack overflow/i,
    explain: {
      what: `Your browser ran out of room for one step of the work. This happens with very large documents, such as a Doc that holds many essays or big photos. ${SAFE}`,
      fix: [
        "Reload this page and try again. Margins now handles much larger documents than before.",
        "Choose fewer versions on the first step.",
        "If the Doc has several tabs, choose only the tab with your essay. Or copy the essay into its own Doc.",
        "Still stuck? Tell us on GitHub what you were doing (don’t paste any of your writing).",
      ],
    },
  },
  {
    test: /out of memory|allocation failed|invalid (array|string) length|array buffer allocation/i,
    explain: {
      what: `The document is too large for your browser to process in one go. ${SAFE}`,
      fix: ["Choose fewer versions.", "If the Doc has several tabs, choose only the tab with your essay.", "Close other browser tabs to free up memory, then reload."],
    },
  },
  {
    test: /failed to fetch|networkerror|load failed|network request failed|couldn’t reach/i,
    explain: {
      what: `Margins couldn’t reach Google or the Margins site. Usually the connection dropped, or a VPN or ad blocker got in the way. ${SAFE}`,
      fix: ["Check your internet connection.", "If you use a VPN or content blocker, pause it for this site.", "Reload and try again."],
    },
  },
  {
    test: /\b(401|403)\b|permission|insufficient|forbidden|access denied|not authorized/i,
    explain: {
      what: "Google didn’t let Margins open this file. The sign-in may have expired, or the file belongs to someone who hasn’t shared its history with you.",
      fix: ["Click Connect Google Doc again and pick the file.", "Make sure you can edit the Doc (version history needs edit access).", "If it’s someone else’s Doc, ask them for edit access or a copy."],
    },
  },
  {
    test: /\b404\b|not found/i,
    explain: {
      what: "Google couldn’t find that file or version. It may have been deleted, moved to trash, or its old versions were cleared.",
      fix: ["Open the Doc in Google Docs to check it still exists.", "Connect it again and pick it in the picker."],
    },
  },
  {
    test: /\b429\b|rate limit|quota|too many/i,
    explain: {
      what: "Too many requests in a short time, so Google or Margins asked us to slow down.",
      fix: ["Wait a few minutes, then try again."],
    },
  },
  {
    test: /popup|closed by user|access_denied|user cancel/i,
    explain: {
      what: "The Google sign-in window was closed or blocked before it finished.",
      fix: ["Click Connect again and finish signing in.", "If nothing opens, allow pop-ups for this site."],
    },
  },
];

const GENERIC: Explanation = {
  what: `Something unexpected went wrong in this step. ${SAFE}`,
  fix: ["Reload the page and try again. Your cuts are saved in this browser.", "If it keeps happening, tell us on GitHub what you were doing (don’t paste any of your writing)."],
};

export function explain(message: string): Explanation {
  return RULES.find((r) => r.test.test(message))?.explain ?? GENERIC;
}

/** The error message plus an expandable plain-language explanation. */
export function errorHtml(message: string, lead = ""): string {
  const e = explain(message);
  return `${lead ? `<strong>${esc(lead)}</strong> ` : ""}<span class="err-msg">${esc(message)}</span>
    <details class="err-help"><summary>What does this mean?</summary><p>${esc(e.what)}</p><p><strong>How to fix it</strong></p><ul>${e.fix
      .map((f) => `<li>${f.includes("GitHub") ? esc(f).replace("GitHub", '<a href="https://github.com/traviszane/margins/issues" target="_blank" rel="noopener">GitHub</a>') : esc(f)}</li>`)
      .join("")}</ul></details>`;
}

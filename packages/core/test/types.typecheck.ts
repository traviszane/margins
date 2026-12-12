// Compile-time guarantees, checked by `npm run typecheck` (part of `make test`).
// If any @ts-expect-error line stops being an error, typecheck fails.
import { buildBundle } from "../src/bundle.js";
import { applyRedactions } from "../src/redact.js";
import type { ParsedProject, RedactedProject } from "../src/types.js";

declare const parsed: ParsedProject;

// @ts-expect-error — the bundle (and so stats, diffs, timeline, images) cannot take unredacted drafts.
buildBundle(parsed);

// @ts-expect-error — a RedactedProject can't be faked from a plain object.
const fake: RedactedProject = { drafts: [], people: [], sources: [], about: "", floor: [] };
void fake;

// The only way in:
buildBundle(applyRedactions(parsed, { version: 1, redactions: [], visibility: {} }, { slug: "s", title: "t" }));

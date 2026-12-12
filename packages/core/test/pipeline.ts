// Shared test helper: run the whole pipeline the way the studio will.
import { PeopleRegistry, parseDocx } from "../src/parse/docx.js";
import { parseSourcesFile } from "../src/parse/sources-file.js";
import { applyRedactions } from "../src/redact.js";
import { buildBundle, bundleOutputFiles } from "../src/bundle.js";
import type { Bundle, OutputFile, ParsedProject, RedactionFile } from "../src/types.js";
import { ABOUT, META, SOURCES_CSV, sampleDrafts } from "./fixtures/sample-essay.js";

export function parseSample(): ParsedProject {
  const people = new PeopleRegistry();
  const drafts = sampleDrafts().map((f) => parseDocx(f.bytes, { id: f.id, label: f.label, date: f.date, people }).draft);
  return { drafts, people: people.list(), sources: parseSourcesFile(SOURCES_CSV, "sources.csv"), about: ABOUT };
}

export function exportSample(file: RedactionFile, project = parseSample()): { bundle: Bundle; files: OutputFile[] } {
  const redacted = applyRedactions(project, file, META);
  const bundle = buildBundle(redacted);
  return { bundle, files: bundleOutputFiles(bundle) };
}

export const NO_REDACTIONS: RedactionFile = { version: 1, redactions: [], visibility: { stripEmails: false } };

// Google's Word export keeps comments but drops their replies. The Drive comments API has the
// replies, so we match each parsed comment to its Drive comment (same author, same text) and
// attach the replies. This runs at parse time, before redaction, so cuts apply to replies too.
// Only display names are requested from Google; email addresses are never asked for.

import type { Draft, Note } from "../types.js";
import { toDay } from "../text.js";
import type { PeopleRegistry } from "./docx.js";

export interface DriveReply {
  content?: string;
  author?: { displayName?: string };
  createdTime?: string;
  deleted?: boolean;
}

export interface DriveComment extends DriveReply {
  resolved?: boolean;
  replies?: DriveReply[];
}

const squish = (s: string) => s.replace(/\s+/g, " ").trim();

/** Returns new drafts with replies (and resolved state) filled in from Drive comments. */
export function mergeDriveReplies(drafts: Draft[], comments: DriveComment[], people: PeopleRegistry, names: Map<string, string>): Draft[] {
  const pool = comments.filter((c) => !c.deleted && squish(c.content ?? ""));
  const find = (n: Note): DriveComment | undefined => {
    const body = squish(n.body);
    const who = n.personId ? names.get(n.personId) : undefined;
    return (
      pool.find((c) => squish(c.content ?? "") === body && (!who || c.author?.displayName === who)) ??
      pool.find((c) => squish(c.content ?? "") === body)
    );
  };
  return drafts.map((d) => ({
    ...d,
    notes: d.notes.map((n) => {
      const c = find(n);
      if (!c) return n;
      const replies = n.replies.length
        ? n.replies
        : (c.replies ?? [])
            .filter((r) => !r.deleted && squish(r.content ?? ""))
            .map((r, i): Note => ({
              id: `${n.id}-r${i + 1}`,
              personId: people.idFor(r.author?.displayName),
              date: r.createdTime ? toDay(r.createdTime) : undefined,
              body: r.content!.trim(),
              resolved: false,
              replies: [],
            }));
      return { ...n, resolved: c.resolved ?? n.resolved, replies };
    }),
  }));
}

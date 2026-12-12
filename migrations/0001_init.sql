-- Writers who asked to host on Margins. Email is kept only to reply to the request; it is never
-- shown on any page.
CREATE TABLE writers (
  sub TEXT PRIMARY KEY,              -- Google account id
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  handle TEXT UNIQUE,                -- /@handle
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','blocked')),
  site TEXT, links TEXT, reason TEXT, -- request form (links: JSON array)
  note TEXT,                          -- Travis's note on approve/reject
  created TEXT NOT NULL, updated TEXT NOT NULL
);

CREATE TABLE pages (
  handle TEXT NOT NULL,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  html TEXT NOT NULL,                 -- rendered by the server from the validated bundle
  bundle TEXT NOT NULL,               -- process.json
  og BLOB, badge BLOB,
  published TEXT NOT NULL, updated TEXT NOT NULL,
  PRIMARY KEY (handle, slug)
);

CREATE TABLE media (
  handle TEXT NOT NULL, slug TEXT NOT NULL, path TEXT NOT NULL,
  type TEXT NOT NULL, bytes BLOB NOT NULL,
  PRIMARY KEY (handle, slug, path)
);

CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  handle TEXT NOT NULL, slug TEXT NOT NULL,
  reason TEXT NOT NULL,
  created TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0
);

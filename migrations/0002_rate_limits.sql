-- Rate limits. The key holds a hash of the route and visitor IP, never the IP itself; rows expire after a day.
CREATE TABLE hits (
  key TEXT NOT NULL,
  hour INTEGER NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key, hour)
);

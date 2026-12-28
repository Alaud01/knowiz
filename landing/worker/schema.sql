-- One row per day, version and file. No visitor information is stored.
CREATE TABLE IF NOT EXISTS downloads (
  day TEXT NOT NULL,
  version TEXT NOT NULL,
  file TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, version, file)
);

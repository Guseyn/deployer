-- A project can hold several copies of one library (e.g. web-app/ and desktop-app/)
DROP TABLE libraries;
CREATE TABLE libraries (
  project_id INTEGER NOT NULL,
  lib TEXT NOT NULL,
  path_in_project TEXT NOT NULL,
  source TEXT,
  sha TEXT,
  status TEXT,
  summary_json TEXT,
  checked_at TEXT,
  PRIMARY KEY (project_id, lib, path_in_project)
);

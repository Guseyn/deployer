-- v2: checklist setup, remote scripts with display names, runs history.
-- Environments keep their v1 columns; droplet_ip is the server IP.

ALTER TABLE projects ADD COLUMN display_name TEXT;

ALTER TABLE environments ADD COLUMN env_file TEXT;              -- path relative to the folder the app runs from
ALTER TABLE environments ADD COLUMN compose_file TEXT;          -- docker-compose.<env>.app.yml
ALTER TABLE environments ADD COLUMN container_name TEXT;        -- the app container (docker exec target)
ALTER TABLE environments ADD COLUMN certbot_compose_file TEXT;  -- docker-compose.<env>.certbot.yml
ALTER TABLE environments ADD COLUMN git_branch TEXT;

-- One row per setup item an environment has done (or that "Check Project" guessed from files).
CREATE TABLE checklist (
  env_id INTEGER NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  status TEXT NOT NULL,          -- todo | done
  data_json TEXT,                -- inputs typed in the item's dialog, check results, guessed: true
  updated_at TEXT NOT NULL,
  PRIMARY KEY (env_id, item)
);

-- remote-*.sh scripts of a project as commands (display names live here, not in the files).
CREATE TABLE scripts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  env_id INTEGER REFERENCES environments(id) ON DELETE CASCADE,  -- NULL: not tied to an environment
  file TEXT NOT NULL,            -- relative to the folder the app runs from
  display_name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'custom',  -- default | custom
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (project_id, file)
);

CREATE TABLE script_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  script_id INTEGER REFERENCES scripts(id) ON DELETE SET NULL,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  env_id INTEGER REFERENCES environments(id) ON DELETE CASCADE,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,    -- kept even if the script is removed later
  file TEXT NOT NULL,
  started_at TEXT NOT NULL
);
CREATE INDEX script_runs_by_project ON script_runs (project_id, started_at);

-- Keyword stats / ideas stay (Search Console queries and cached autocomplete); rank tracking is gone.

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  path TEXT NOT NULL UNIQUE,
  repo_url TEXT,
  branch TEXT,
  env_dir TEXT,
  detected_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE environments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  domain TEXT,
  le_email TEXT,
  droplet_id INTEGER,
  droplet_name TEXT,
  droplet_ip TEXT,
  region TEXT,
  size_slug TEXT,
  vcpus INTEGER,
  memory_mb INTEGER,
  disk_gb INTEGER,
  ssh_user TEXT DEFAULT 'root',
  ssh_key_path TEXT,
  ssh_port INTEGER DEFAULT 22,
  app_dir TEXT,
  extra_ports TEXT DEFAULT '',
  do_domain_ok INTEGER DEFAULT 0,
  ns_ok INTEGER DEFAULT 0,
  cert_valid_to TEXT,
  cert_issuer TEXT,
  postgres_enabled INTEGER DEFAULT 0,
  db_cluster_id TEXT,
  last_status_json TEXT,
  last_checked_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (project_id, name)
);

CREATE TABLE steps (
  env_id INTEGER NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  step TEXT NOT NULL,
  status TEXT NOT NULL,
  evidence_json TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (env_id, step)
);

CREATE TABLE jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  env_id INTEGER REFERENCES environments(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  title TEXT,
  status TEXT NOT NULL,
  exit_code INTEGER,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  log_path TEXT NOT NULL
);
CREATE INDEX jobs_env ON jobs(env_id, started_at);
CREATE INDEX jobs_project ON jobs(project_id, started_at);

CREATE TABLE libraries (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  lib TEXT NOT NULL,
  path_in_project TEXT NOT NULL,
  source TEXT,
  sha TEXT,
  hash TEXT,
  status TEXT,
  checked_at TEXT,
  PRIMARY KEY (project_id, lib)
);

CREATE TABLE seo (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  env_id INTEGER REFERENCES environments(id) ON DELETE CASCADE,
  config_json TEXT,
  last_audit_json TEXT,
  last_audit_at TEXT,
  gsc_verified INTEGER DEFAULT 0,
  bing_verified INTEGER DEFAULT 0,
  indexnow_key TEXT,
  PRIMARY KEY (project_id)
);

CREATE TABLE keywords (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  keyword TEXT NOT NULL,
  target_url TEXT,
  role TEXT NOT NULL DEFAULT 'primary',
  volume_proxy INTEGER,
  volume_source TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (project_id, keyword, target_url)
);

CREATE TABLE keyword_stats (
  date TEXT NOT NULL,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  engine TEXT NOT NULL,
  query TEXT NOT NULL,
  page TEXT NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  ctr REAL,
  position REAL,
  PRIMARY KEY (date, project_id, engine, query, page)
);
CREATE INDEX keyword_stats_query ON keyword_stats(project_id, query);

CREATE TABLE keyword_ideas (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seed TEXT NOT NULL,
  idea TEXT NOT NULL,
  source TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (project_id, seed, idea, source)
);

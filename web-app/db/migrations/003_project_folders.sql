-- A project is a folder inside a git repo (not necessarily the repo root), so one repo can hold
-- several deployable apps. projects.path stays the folder the user picked (unique per project).
--   root_path  where the app runs from (its package.json): the folder itself, or a parent of it
--   git_root   the repository's top folder
ALTER TABLE projects ADD COLUMN root_path TEXT;
ALTER TABLE projects ADD COLUMN git_root TEXT;

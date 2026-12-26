# deployer

A local-only web app for running nodes + EHTML + e-ui projects (InstruxMusic, e-pages, …) on DigitalOcean droplets. It gives you instructions, generates self-contained `remote-<env>-*.sh` scripts, runs them with live logs, and shows each server's logs, processes, certificates and databases. It never calls the DigitalOcean API: you click in DigitalOcean and GoDaddy, it tells you exactly where.

```sh
npm start            # https://127.0.0.1:4300 (self-signed certificate; it only listens on 127.0.0.1)
npm run restart      # reload workers after code changes
npm test
```

Needs Node 24+ (it uses `node:sqlite`) and one npm dependency, `pg`, for the PostgreSQL DB page. It calls the system `git`, `ssh`, `scp` and `openssl`, plus `osascript` for the native Finder dialogs on macOS and, optionally, `gh` (GitHub CLI). State lives in `data/` (gitignored): `deployer.sqlite` and one log file per job.

## Pages

**Projects** (`/`) shows one card per project, with each environment's setup progress. **Add project** opens Finder's folder picker; you can also type a path.
- The folder can be inside a repository (for example `~/my-projects/MuSemantiQ/docs`). The app runs from the nearest folder with a `package.json`.
- Adding a project runs **Check Project**.

**Inside a project**, a sidebar (Material icons, collapsible, e-ui `e-sidebar`) leads to the pages below. Above every page is an environment bar: environments are stored in SQLite, and **+ Environment** creates one.
- It picks the env file with a native Save dialog (default `web-app/env/<name>.json`), previews the file and the `.gitignore` line, and writes both.

**Check Project** scans env files, `docker-compose.<env>.(app|certbot).yml` and existing `remote-<env>-*.sh` scripts. It fills the environments (IP, key, app folder, branch, container, compose files, domain), lists every script under its own name, and marks checklist items that look done as "found in the project". Everything stays editable.

| Page | What it does |
|---|---|
| **Setup** | A 7-item checklist per environment. Each item opens a dialog with exact steps and links, a few inputs, and buttons that check or run something: (1) droplet (Docker 1-click image), test SSH and generate the remote scripts; (2) GoDaddy nameservers → DigitalOcean, with a DNS check; (3) SSH key via script (the root password is used once, never stored); (4) GitHub deploy key on the server (`gh` or by hand) and the clone; (5) compose files + `certbot-entry.sh`; (6) first run; (7) Let's Encrypt certificate + renewal cron. There's also a server-details editor and an env file editor. |
| **Remote scripts** | Default scripts (git pull, restart, rebuild + run, certificate, droplet SSH key, GitHub key) plus any script you add, each with a display name. ▶ runs a script as a job with a live log; the **Runs** tab keeps the history. |
| **Logs** | `output.log` (on the server, else inside the container). Lines, search, errors only, auto-refresh. If there's no log file, it offers a script plus the compose mount to create one. |
| **PostgreSQL DB** | Instructions for a DigitalOcean managed PostgreSQL. Paste the connection string, test it through an SSH tunnel over the droplet, and save it to the env file (and the CA file). Read-only tables with paging and a filter. Migrations status, and "Init migration system" (a small runner + `db/migrations/*.sql`). |
| **SQLite DB** | Save the path to the data folder on the server (absolute, or relative to where the app runs; the env file's `db.file` is suggested). Lists the SQLite files in it, their tables and rows, read-only, with paging and a filter. The droplet's own `python3` reads them, so nothing is installed or copied. |
| **Processes** | Primary and workers in the app container, the droplet's CPU, memory, disk and uptime, and its containers. |
| **Certificate** | The certificate served live, certbot's files on the server, the renewal cron, and Renew now. |
| **SEO** | Guide (what works, labelled proven / likely / unproven, including AI answers and social previews), Checker (raw-HTML audit), Keywords (per-page keyword, on-page check, autocomplete ideas, Search Console opportunities), Head and social (head/JSON-LD editor, Facebook/X/Slack preview cards, og:image check), Sitemap and robots (pages, changefreq/priority, AI crawler policy, llms.txt), Prerender and engines (snapshots for crawlers, Search Console/Bing DNS verification, IndexNow). |
| **Libraries** | Vendored nodes / EHTML / e-ui / e-dev copies versus their sources; update or copy edits back. `/html/libraries.html` covers all projects at once. |

## Safety

- Every request that changes something must come from the deployer's own pages (an `x-deployer` header, plus an Origin check).
- Nothing is written into a project without a diff preview. Hand-written scripts are never replaced. An existing compose file is only replaced if you tick it after seeing the diff.
- Droplet passwords go to one script run (through `SSH_ASKPASS`) and are masked in its log. Database passwords live only in the gitignored env file.
- Nothing talks to a server until you press a button. Read-only pages (logs, processes, certificate, tables) make one SSH call per refresh.

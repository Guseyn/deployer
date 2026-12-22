import fs from 'fs'
import path from 'path'

import { HttpError } from '#web-app/lib/http.js'
import { diffText } from '#web-app/lib/diff.js'
import { collapseHome } from '#web-app/lib/exec.js'
import { parseRepoUrl } from '#web-app/lib/detect.js'
import {
  defaultAppDir, defaultKeyPath, envFileOf, appRootOfEnv, readEnvConfig, detectedOf, inApp
} from '#web-app/lib/state.js'
import { DEFAULT_SCRIPTS, scriptFileName, isGenerated } from '#web-app/lib/scripts.js'

// Self-contained remote scripts in the InstruxMusic style: each one is a plain bash file with the
// server's address, key and folders written at the top, so it runs the same from a terminal and
// from the deployer. Nothing secret goes into them (the key stays in ~/.ssh).

// GitHub's published ed25519 host key fingerprint (docs.github.com, "GitHub's SSH key fingerprints")
const GITHUB_ED25519_FINGERPRINT = 'SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU'

const SAFE = /^[A-Za-z0-9@%+=:,./~_-]*$/

function readPackageScripts(projectPath) {
  try {
    return JSON.parse(fs.readFileSync(path.join(projectPath, 'package.json'), 'utf-8')).scripts || {}
  } catch {
    return {}
  }
}

/** Everything the templates need, from SQLite + the project's files. Throws on unsafe values. */
/** The branch an environment deploys when it has none of its own */
export const DEFAULT_BRANCH = 'main'

export function scriptContext(project, env) {
  const detected = detectedOf(project) || {}
  const config = readEnvConfig(project, env) || {}
  const npm = readPackageScripts(project.path)
  const repo = parseRepoUrl(project.repo_url) || detected.repo || null
  const appRoot = appRootOfEnv(project, env)
  // the folder with web-app/ (docs in a monorepo, '' at the root): the Docker
  // files sit there, next to the app, while commands run from package.json's folder
  const deployDir = appRoot && path.posix.dirname(appRoot) !== '.' ? path.posix.dirname(appRoot) : ''
  const inDeployDir = name => deployDir ? `${deployDir}/${name}` : name
  const ctx = {
    envName: env.name,
    host: env.droplet_ip || '',
    user: env.ssh_user || 'root',
    keyPath: env.ssh_key_path || defaultKeyPath(env.droplet_ip) || '',
    appDir: env.app_dir || defaultAppDir(project),
    workDir: project.work_dir || '',
    sub: project.sub || '',
    // every environment deploys main unless its own branch is set (Setup → server details),
    // whatever branch the local checkout happens to be on
    branch: env.git_branch || DEFAULT_BRANCH,
    envFile: envFileOf(project, env),
    appRoot,
    deployDir,
    certbotEntry: inDeployDir('certbot-entry.sh'),
    container: env.container_name || `${(project.display_name || project.name).toLowerCase().replace(/[^a-z0-9.-]+/g, '-')}-${env.name}`,
    composeFile: env.compose_file || inDeployDir(`docker-compose.${env.name}.app.yml`),
    certbotComposeFile: env.certbot_compose_file || inDeployDir(`docker-compose.${env.name}.certbot.yml`),
    domain: env.domain || config.domain || '',
    leEmail: env.le_email || '',
    tmpKey: (config.tmpKey || `./${appRoot ? appRoot + '/' : ''}ssl/key.tmp.pem`).replace(/^\.\//, ''),
    tmpCert: (config.tmpCert || `./${appRoot ? appRoot + '/' : ''}ssl/cert.tmp.pem`).replace(/^\.\//, ''),
    pullCmd: npm[`pull:${env.name}`] ? `npm run pull:${env.name}` : '',
    restartCmd: npm[`restart:${env.name}`] ? `npm run restart:${env.name}` : '',
    repoPath: repo ? repo.path : '',
    repoName: repo ? repo.repo : path.basename(project.git_root || project.path)
  }
  for (const [k, v] of Object.entries(ctx)) {
    if (typeof v === 'string' && !SAFE.test(v) && !['pullCmd', 'restartCmd'].includes(k)) {
      throw new HttpError(400, `Unsupported characters in ${k}: ${v}`)
    }
  }
  return ctx
}

function header(ctx, displayName, what) {
  const up = ctx.sub ? ctx.sub.split('/').map(() => '..').join('/') : '.'
  return `#!/usr/bin/env bash
# display: ${displayName}
# generated-by: deployer (environment "${ctx.envName}"); regenerate it on the deployer's Setup page.
# ${what}
set -euo pipefail
cd "$(dirname "$0")/${up}"  # run from the folder with package.json

HOST="${ctx.host}"
SSH_USER="${ctx.user}"
KEY="${ctx.keyPath.replace(/^~\//, '$HOME/')}"
APP_DIR="${ctx.appDir}"          # repository checkout on the server (relative to ~)
${ctx.workDir ? `WORK_DIR="${ctx.workDir}"         # where the app runs inside the checkout\n` : ''}BRANCH="${ctx.branch}"

SSH_OPTS=(-i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30)
`
}

/** Exports values into the remote shell, then runs the quoted heredoc that follows */
function remoteStart(vars) {
  const assigns = vars.map(([k, v]) => `${k}='${v}'`).join(' ')
  return `ssh "\${SSH_OPTS[@]}" "$SSH_USER@$HOST" "${assigns} bash -s" <<'REMOTE'
set -euo pipefail
cd ~ && cd "$APP_DIR"`
}

function uploadEnv(ctx) {
  return `echo "📤 Uploading ${ctx.envFile}…"
scp "\${SSH_OPTS[@]}" "${ctx.envFile}" "$SSH_USER@$HOST:$APP_DIR/${ctx.workDir ? '$WORK_DIR/' : ''}${ctx.envFile}"
`
}

const gitUpdate = `
echo "🌐 Fetching origin/\${BRANCH}…"
git fetch -q origin "$BRANCH"
git reset -q --hard "origin/$BRANCH"
echo "📌 Now at $(git log -1 --format='%h %s')"`

function cdWork(ctx) {
  return ctx.workDir ? '\ncd "$WORK_DIR"' : ''
}

function restartLine(ctx) {
  return ctx.restartCmd
    ? `echo "🔁 Restarting workers one by one…"
docker exec "$CONTAINER" ${ctx.restartCmd}`
    : `echo "🔁 Restarting the container (no restart:${ctx.envName} npm script for a zero-downtime restart)…"
docker restart "$CONTAINER"`
}

const TEMPLATES = {
  'git-pull': (ctx, d) => `${header(ctx, d.displayName, d.what)}
${uploadEnv(ctx)}
${remoteStart([['APP_DIR', ctx.appDir], ['WORK_DIR', ctx.workDir], ['BRANCH', ctx.branch], ['CONTAINER', ctx.container]])}
${gitUpdate}${cdWork(ctx)}
${ctx.pullCmd ? `echo "🔁 Refreshing the app (${ctx.pullCmd})…"\ndocker exec "$CONTAINER" ${ctx.pullCmd}` : 'echo "ℹ Static files are served from disk, so they are live now (code changes need a restart)."'}
echo "✅ Done"
REMOTE
`,

  'rerun-app': (ctx, d) => `${header(ctx, d.displayName, d.what)}
${uploadEnv(ctx)}
${remoteStart([['APP_DIR', ctx.appDir], ['WORK_DIR', ctx.workDir], ['BRANCH', ctx.branch], ['CONTAINER', ctx.container]])}
${gitUpdate}${cdWork(ctx)}
${restartLine(ctx)}
echo "✅ Done"
REMOTE
`,

  'run-app': (ctx, d) => `${header(ctx, d.displayName, d.what)}
${uploadEnv(ctx)}
${remoteStart([['APP_DIR', ctx.appDir], ['WORK_DIR', ctx.workDir], ['BRANCH', ctx.branch], ['CONTAINER', ctx.container], ['COMPOSE_FILE', ctx.composeFile], ['TMP_KEY', ctx.tmpKey], ['TMP_CERT', ctx.tmpCert]])}
${gitUpdate}${cdWork(ctx)}
# The app starts on the temporary certificate until Let's Encrypt issues the real one
if [ ! -f "$TMP_KEY" ] || [ ! -f "$TMP_CERT" ]; then
  echo "🔑 Creating the temporary self-signed certificate…"
  mkdir -p "$(dirname "$TMP_KEY")" "$(dirname "$TMP_CERT")"
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=localhost" -keyout "$TMP_KEY" -out "$TMP_CERT" 2>/dev/null
fi
touch output.log
echo "🚢 Building and starting \${CONTAINER}…"
docker compose -f "$COMPOSE_FILE" up --build -d --remove-orphans
docker image prune -f >/dev/null
docker compose -f "$COMPOSE_FILE" ps
echo "✅ Done"
REMOTE
`,

  'run-certbot': (ctx, d) => {
    if (!ctx.domain || !ctx.leEmail) {
      throw new HttpError(400, "Set the domain and the Let's Encrypt email first (setup step 2)")
    }
    const root = ctx.appRoot ? `${ctx.appRoot}/` : ''
    return `${header(ctx, d.displayName, d.what)}
# Wildcard certificate (*.domain, DNS challenge at DigitalOcean): CERTBOT_MODE=generate-wildcard ./${path.posix.basename(scriptFileName(ctx.envName, 'run-certbot'))}
${remoteStart([['APP_DIR', ctx.appDir], ['WORK_DIR', ctx.workDir], ['CONTAINER', ctx.container], ['CERTBOT_COMPOSE_FILE', ctx.certbotComposeFile], ['DOMAIN', ctx.domain], ['DOMAIN_EMAIL', ctx.leEmail], ['CERTBOT_MODE', '${CERTBOT_MODE:-generate}'], ['APP_ROOT', root]])}${cdWork(ctx)}
mkdir -p "\${APP_ROOT}.well-known/acme-challenge" "\${APP_ROOT}ssl"
chmod +x ${ctx.certbotEntry}
export DOMAIN DOMAIN_EMAIL CERTBOT_MODE

echo "🔐 Requesting the certificate ($CERTBOT_MODE) for \${DOMAIN}…"
docker compose -f "$CERTBOT_COMPOSE_FILE" run --rm certbot
docker compose -f "$CERTBOT_COMPOSE_FILE" run --rm --entrypoint certbot certbot certificates || true

echo "⏰ Installing the daily renewal…"
mkdir -p ~/.deployer
RENEW=~/.deployer/renew-certificate-$CONTAINER.sh
cat > "$RENEW" <<RENEWSCRIPT
#!/bin/sh
# Renews the certificate when it's due, and restarts the app only if it changed (written by deployer)
cd "$(pwd)" || exit 1
CERT="\${APP_ROOT}ssl/live/$DOMAIN/fullchain.pem"
BEFORE=\\$(stat -c %Y "\\$CERT" 2>/dev/null || echo 0)
DOMAIN=$DOMAIN DOMAIN_EMAIL=$DOMAIN_EMAIL CERTBOT_MODE=renew docker compose -f $CERTBOT_COMPOSE_FILE run --rm certbot
AFTER=\\$(stat -c %Y "\\$CERT" 2>/dev/null || echo 0)
[ "\\$BEFORE" != "\\$AFTER" ] && ${ctx.restartCmd ? `docker exec $CONTAINER ${ctx.restartCmd}` : 'docker restart $CONTAINER'}
exit 0
RENEWSCRIPT
chmod +x "$RENEW"
( crontab -l 2>/dev/null | grep -vF "$RENEW" || true; echo "17 3 * * * PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin $RENEW >> /var/log/certbot-renew.log 2>&1" ) | crontab -
crontab -l | grep -F "$RENEW" | sed 's/^/  /'

${ctx.restartCmd ? `echo "🔁 Restarting workers to load the certificate…"\ndocker exec "$CONTAINER" ${ctx.restartCmd}` : 'echo "🔁 Restarting the app to load the certificate…"\ndocker restart "$CONTAINER"'}
echo "✅ Done"
REMOTE
`
  },

  'setup-droplet-ssh': (ctx, d) => `${header(ctx, d.displayName, d.what)}
KEY_COMMENT="deployer ${ctx.envName} $HOST"

if [ ! -f "$KEY" ]; then
  echo "🔑 Creating \${KEY}…"
  mkdir -p "$(dirname "$KEY")" && chmod 700 "$(dirname "$KEY")"
  ssh-keygen -q -t ed25519 -N "" -C "$KEY_COMMENT" -f "$KEY"
fi

if ssh "\${SSH_OPTS[@]}" -o BatchMode=yes -o ConnectTimeout=15 "$SSH_USER@$HOST" true 2>/dev/null; then
  echo "✅ The key already works for $SSH_USER@$HOST"
  exit 0
fi

# The root password is used once, to install the key. The deployer passes it in
# DEPLOYER_SSH_PASSWORD (never stored); from a terminal, ssh just asks for it.
if [ -n "\${DEPLOYER_SSH_PASSWORD:-}" ]; then
  ASKPASS="$(mktemp)"
  trap 'rm -f "$ASKPASS"' EXIT
  printf '#!/bin/sh\\nprintf "%%s\\\\n" "$DEPLOYER_SSH_PASSWORD"\\n' > "$ASKPASS"
  chmod 700 "$ASKPASS"
  export SSH_ASKPASS="$ASKPASS" SSH_ASKPASS_REQUIRE=force DISPLAY="\${DISPLAY:-:0}"
fi

echo "📤 Installing the public key on $SSH_USER@$HOST (password login, once)…"
ssh -o StrictHostKeyChecking=accept-new -o PubkeyAuthentication=no \\
  -o PreferredAuthentications=password,keyboard-interactive -o NumberOfPasswordPrompts=1 \\
  "$SSH_USER@$HOST" 'umask 077; mkdir -p ~/.ssh; touch ~/.ssh/authorized_keys; key="$(cat)"; grep -qxF "$key" ~/.ssh/authorized_keys || echo "$key" >> ~/.ssh/authorized_keys' < "$KEY.pub"

if ssh "\${SSH_OPTS[@]}" -o BatchMode=yes "$SSH_USER@$HOST" 'echo "Logged in to $(hostname) with the key"'; then
  echo "✅ Done: scripts now log in with $KEY"
else
  echo "✖ The key was sent but key login still fails" >&2
  exit 1
fi
`,

  'setup-git': (ctx, d) => {
    if (!ctx.repoPath) {
      throw new HttpError(400, 'The project has no GitHub remote (git remote get-url origin)')
    }
    const alias = `github.com-${ctx.repoName.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`
    const keyName = `${ctx.repoName.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}_deploy_key`
    return `${header(ctx, d.displayName, d.what)}
REPO_PATH="${ctx.repoPath}"
${remoteStart([['APP_DIR', ctx.appDir], ['BRANCH', ctx.branch], ['REPO_PATH', ctx.repoPath], ['ALIAS', alias], ['KEY_NAME', keyName], ['GITHUB_FP', GITHUB_ED25519_FINGERPRINT]]).replace(/\ncd ~ && cd "\$APP_DIR"$/, '\ncd ~')}

if ! command -v git >/dev/null; then
  echo "📦 Installing git…"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq && apt-get install -y -qq git >/dev/null
fi
echo "✓ $(git --version)"

mkdir -p ~/.ssh && chmod 700 ~/.ssh
if [ ! -f ~/.ssh/"$KEY_NAME" ]; then
  echo "🔑 Creating the deploy key ~/.ssh/\${KEY_NAME}…"
  ssh-keygen -q -t ed25519 -N '' -C "$KEY_NAME@$(hostname)" -f ~/.ssh/"$KEY_NAME"
fi

# A host alias, so this key is used only for this repository
touch ~/.ssh/config && chmod 600 ~/.ssh/config
awk -v a="$ALIAS" '$0 == "# >>> " a " >>>" {skip=1} !skip {print} $0 == "# <<< " a " <<<" {skip=0}' ~/.ssh/config > ~/.ssh/config.tmp
cat >> ~/.ssh/config.tmp <<SSHCONFIG
# >>> $ALIAS >>>
Host $ALIAS
  HostName github.com
  User git
  IdentityFile ~/.ssh/$KEY_NAME
  IdentitiesOnly yes
# <<< $ALIAS <<<
SSHCONFIG
mv ~/.ssh/config.tmp ~/.ssh/config

if ! ssh-keygen -F github.com >/dev/null 2>&1; then
  ssh-keyscan -t ed25519 github.com 2>/dev/null > /tmp/github_host_key
  if ssh-keygen -lf /tmp/github_host_key | grep -qF "$GITHUB_FP"; then
    cat /tmp/github_host_key >> ~/.ssh/known_hosts
  else
    echo "✖ github.com's host key doesn't match GitHub's published fingerprint" >&2
    exit 1
  fi
fi

echo "@@PUBKEY $(cat ~/.ssh/$KEY_NAME.pub)"
if ! git ls-remote "git@$ALIAS:$REPO_PATH.git" >/dev/null 2>&1; then
  echo "⚠ GitHub doesn't accept this key yet. Add the key above as a deploy key (read-only):"
  echo "   https://github.com/$REPO_PATH/settings/keys/new"
  echo "   Then run this script again."
  exit 3
fi
echo "@@ACCESS ok"

if git -C "$APP_DIR" rev-parse --git-dir >/dev/null 2>&1; then
  echo "🔄 $APP_DIR exists: fetching \${BRANCH}…"
  cd "$APP_DIR"
  git remote set-url origin "git@$ALIAS:$REPO_PATH.git"
else
  echo "📥 Cloning into ~/\${APP_DIR}…"
  mkdir -p "$APP_DIR" && cd "$APP_DIR"
  git init -q
  git remote add origin "git@$ALIAS:$REPO_PATH.git"
fi
git fetch -q origin "$BRANCH"
git checkout -q -f -B "$BRANCH" "origin/$BRANCH"
echo "@@CHECKOUT $(git log -1 --format='%h %s')"
echo "✅ Done"
REMOTE
`
  },

  'setup-logs': (ctx) => `${header(ctx, 'Set up log file', 'Create output.log on the server (the compose file mounts it into the container)')}
${remoteStart([['APP_DIR', ctx.appDir], ['WORK_DIR', ctx.workDir]])}${cdWork(ctx)}
touch output.log
echo "✓ $(pwd)/output.log"
echo "ℹ The app writes to it after the next rebuild (Rebuild and run app), once the compose file mounts it."
REMOTE
`
}

/** Text of one generated script */
export function renderScript(ctx, action) {
  const def = DEFAULT_SCRIPTS.find(d => d.action === action) || { action, displayName: action, what: '' }
  const template = TEMPLATES[action]
  if (!template) {
    throw new HttpError(400, `No template for ${action}`)
  }
  if (!ctx.host) {
    throw new HttpError(400, 'Enter the droplet IP first (setup step 1)')
  }
  return template(ctx, def)
}

/**
 * Plans writing scripts for an environment: one entry per file with its status
 *   new | same | changed (a deployer script that would change) | hand-written (yours: not selected by default)
 */
export function planScripts(project, env, actions) {
  const ctx = scriptContext(project, env)
  // the default set skips (as "waiting") scripts whose inputs come in a later step, like the
  // certificate script before the domain is known; scripts asked for by name must render
  const explicit = Array.isArray(actions) && actions.length > 0
  const list = explicit ? actions : DEFAULT_SCRIPTS.map(d => d.action)
  return list.map(action => {
    const rel = inApp(project, scriptFileName(env.name, action))
    const abs = path.join(project.path, rel)
    const displayName = (DEFAULT_SCRIPTS.find(d => d.action === action) || {}).displayName || action
    let content
    try {
      content = renderScript(ctx, action)
    } catch (error) {
      if (explicit || error.status !== 400) throw error
      return { path: rel, action, displayName, status: 'waiting', why: error.message, selected: false, executable: true, content: '', diff: '' }
    }
    const old = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf-8') : null
    let status = 'new'
    if (old !== null) {
      status = old === content ? 'same' : (isGenerated(old) ? 'changed' : 'hand-written')
    }
    return {
      path: rel,
      action,
      displayName,
      status,
      selected: status === 'new' || status === 'changed',
      executable: true,
      content,
      diff: status === 'same' ? '' : diffText(old || '', content)
    }
  })
}

/** Writes the selected planned files (paths relative to project.path). */
export function writePlanned(projectPath, files, selectedPaths) {
  const selected = new Set(selectedPaths)
  const written = []
  for (const file of files) {
    // new files and changes; 'yours' (an existing compose file) only when you tick it after seeing the diff;
    // hand-written scripts and unchanged files are never written
    if (!selected.has(file.path) || !['new', 'changed', 'yours'].includes(file.status)) continue
    const abs = path.join(projectPath, file.path)
    if (!abs.startsWith(projectPath + path.sep)) {
      throw new HttpError(400, `Refusing to write outside the project: ${file.path}`)
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, file.content, { mode: file.executable ? 0o755 : 0o644 })
    if (file.executable) fs.chmodSync(abs, 0o755)
    written.push(file.path)
  }
  return written
}

export function keyPathForDisplay(ctx) {
  return collapseHome(ctx.keyPath)
}

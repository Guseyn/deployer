import { q } from '#web-app/lib/ssh.js'

// Bash scripts for setup steps that run on the server (through ssh.remoteArgs).
// Ported from e-pages' bootstrap.sh; every step checks what's already done, so re-running is safe.

const RESOLVE_APP_DIR = (appDir) => `
APP_DIR=${q(appDir)}
case "$APP_DIR" in /*) ;; *) APP_DIR="$HOME/$APP_DIR" ;; esac
`

/* ── Step 3: prepare server ─────────────────────────────────────── */
export function prepareServerScript({ appDir, ports }) {
  return `
${RESOLVE_APP_DIR(appDir)}
. /etc/os-release
echo "OS: \${PRETTY_NAME:-$ID}"
echo "Memory: $(awk '/MemTotal/ {printf "%d MB", $2/1024}' /proc/meminfo)"

if command -v apt-get >/dev/null; then
  echo "→ Installing base packages (git, curl, cron, logrotate, unattended-upgrades)…"
  apt-get -o DPkg::Lock::Timeout=600 update -qq
  apt-get -o DPkg::Lock::Timeout=600 install -y -qq ca-certificates curl git openssh-client cron logrotate unattended-upgrades >/dev/null
  cat > /etc/apt/apt.conf.d/20auto-upgrades <<EOF
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
  systemctl enable --now cron >/dev/null 2>&1 || true
  echo "✓ Base packages + automatic security updates"
else
  echo "⚠ Not a Debian/Ubuntu server: install git, curl and cron yourself"
fi

# Swap: npm ci in docker build runs out of memory on 1-2 GB machines
mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
if [ "$(tail -n +2 /proc/swaps | wc -l)" -eq 0 ] && [ "$mem_mb" -lt 2048 ]; then
  fallocate -l 2048M /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q "^/swapfile " /etc/fstab || echo "/swapfile none swap sw 0 0" >> /etc/fstab
  echo "✓ Added 2 GB swap"
else
  echo "✓ Swap: not needed or already there"
fi

# Docker (the DigitalOcean Docker image already has it)
if ! command -v docker >/dev/null; then
  echo "→ Installing Docker…"
  curl -fsSL https://get.docker.com | sh >/dev/null
fi
systemctl enable --now docker >/dev/null 2>&1 || true
docker compose version >/dev/null 2>&1 || { echo "✖ docker compose plugin is missing" >&2; exit 1; }
echo "✓ $(docker --version), compose $(docker compose version --short)"
if [ ! -f /etc/docker/daemon.json ]; then
  mkdir -p /etc/docker
  cat > /etc/docker/daemon.json <<EOF
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" }
}
EOF
  # Restarting Docker stops every container, and containers without a restart policy stay down:
  # only restart it on a server that runs nothing yet
  if [ -z "$(docker ps -q)" ]; then
    systemctl restart docker >/dev/null 2>&1 || true
    echo "✓ Docker log rotation"
  else
    echo "✓ Docker log rotation configured (applies to containers created after the next Docker restart; Docker was not restarted because containers are running)"
  fi
fi

# Firewall
ports=${q(ports.join(' '))}
if command -v ufw >/dev/null; then
  for p in $ports; do ufw allow $p/tcp >/dev/null; done
  ufw --force enable >/dev/null
  echo "✓ ufw allows: $ports"
else
  echo "⚠ No ufw: make sure the provider firewall allows $ports"
fi
echo "  (ports published by Docker bypass ufw, so only publish ports the app uses)"

# logrotate for the app log
mkdir -p "$APP_DIR"
cat > /etc/logrotate.d/deployer-$(basename "$APP_DIR") <<EOF
$APP_DIR/output.log $APP_DIR/certbot-renew.log {
  weekly
  rotate 8
  compress
  missingok
  notifempty
  copytruncate
}
EOF
echo "✓ logrotate for $APP_DIR/output.log"
`
}

/* ── Step 5: Let's Encrypt ──────────────────────────────────────── */
// certbot standalone binds port 80 itself: used before the app runs (fresh server).
// certbot webroot writes the challenge into <appRoot>/.well-known, served by the app's proxy on port 80.
export function certbotScript({ appDir, appRoot, domain, email, staging, mode }) {
  const root = appRoot ? `${appRoot}/` : ''
  const domainArgs = `-d ${q(domain)} -d ${q('www.' + domain)}`
  const stagingArg = staging ? '--staging' : ''
  return `
${RESOLVE_APP_DIR(appDir)}
mkdir -p "$APP_DIR/${root}ssl" "$APP_DIR/${root}.well-known/acme-challenge"
MODE=${q(mode)}
if [ "$MODE" = auto ]; then
  if (ss -ltn 2>/dev/null || netstat -ltn 2>/dev/null) | grep -qE '[:.]80\\s'; then MODE=webroot; else MODE=standalone; fi
  echo "→ Port 80 is $([ "$MODE" = webroot ] && echo 'used by the app: webroot mode' || echo 'free: standalone mode')"
fi
if [ -f "$APP_DIR/${root}ssl/live/${domain}/fullchain.pem" ] && [ -z ${q(stagingArg)} ] && \\
   ! openssl x509 -issuer -noout -in "$APP_DIR/${root}ssl/live/${domain}/cert.pem" 2>/dev/null | grep -qi staging; then
  echo "✓ Certificate for ${domain} already exists (renewal keeps it fresh)"
  KEEP="--keep-until-expiring"
else
  KEEP="--force-renewal"
fi
if [ "$MODE" = standalone ]; then
  docker run --rm -p 80:80 -v "$APP_DIR/${root}ssl:/etc/letsencrypt" certbot/certbot certonly --standalone \\
    --non-interactive --agree-tos -m ${q(email)} --cert-name ${q(domain)} ${domainArgs} ${stagingArg} $KEEP
else
  docker run --rm -v "$APP_DIR/${root}ssl:/etc/letsencrypt" -v "$APP_DIR/${root}.well-known/acme-challenge:/var/www/html/.well-known/acme-challenge" \\
    certbot/certbot certonly --webroot -w /var/www/html \\
    --non-interactive --agree-tos -m ${q(email)} --cert-name ${q(domain)} ${domainArgs} ${stagingArg} $KEEP
fi
# certbot writes files as root; the app may run as another user
OWNER=$(stat -c '%u:%g' "$APP_DIR" 2>/dev/null || echo 0:0)
chown -R "$OWNER" "$APP_DIR/${root}ssl" 2>/dev/null || true
echo "✓ Certificates:"
openssl x509 -enddate -issuer -noout -in "$APP_DIR/${root}ssl/live/${domain}/cert.pem"
`
}

export function certbotCertificatesScript({ appDir, appRoot }) {
  const root = appRoot ? `${appRoot}/` : ''
  return `
${RESOLVE_APP_DIR(appDir)}
docker run --rm -v "$APP_DIR/${root}ssl:/etc/letsencrypt" certbot/certbot certificates
`
}

/* ── Step 6: git ────────────────────────────────────────────────── */
// GitHub's published ed25519 host key fingerprint
const GITHUB_ED25519_FINGERPRINT = 'SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU'

export function gitKeyScript({ keyName, alias, gitHost, comment }) {
  return `
command -v git >/dev/null || { apt-get -o DPkg::Lock::Timeout=600 update -qq && apt-get -o DPkg::Lock::Timeout=600 install -y -qq git >/dev/null; }
mkdir -p ~/.ssh && chmod 700 ~/.ssh
[ -f ~/.ssh/${keyName} ] || ssh-keygen -q -t ed25519 -N '' -C ${q(comment)} -f ~/.ssh/${keyName}
touch ~/.ssh/config && chmod 600 ~/.ssh/config
awk '/^# >>> ${alias} >>>/{skip=1} !skip{print} /^# <<< ${alias} <<</{skip=0}' ~/.ssh/config > ~/.ssh/config.tmp
cat >> ~/.ssh/config.tmp <<EOF
# >>> ${alias} >>>
Host ${alias}
  HostName ${gitHost}
  User git
  IdentityFile ~/.ssh/${keyName}
  IdentitiesOnly yes
# <<< ${alias} <<<
EOF
mv ~/.ssh/config.tmp ~/.ssh/config
touch ~/.ssh/known_hosts
if ! ssh-keygen -F ${q(gitHost)} >/dev/null; then
  ssh-keyscan -t ed25519 ${q(gitHost)} 2>/dev/null > /tmp/deployer-host-key
  if [ ${q(gitHost)} = github.com ]; then
    fp=$(ssh-keygen -lf /tmp/deployer-host-key | awk '{print $2}')
    [ "$fp" = '${GITHUB_ED25519_FINGERPRINT}' ] || { echo "github.com host key fingerprint mismatch: $fp" >&2; exit 1; }
  fi
  cat /tmp/deployer-host-key >> ~/.ssh/known_hosts
  rm -f /tmp/deployer-host-key
fi
echo "@@PUBKEY $(cat ~/.ssh/${keyName}.pub)"
`
}

export function gitAccessScript({ serverRepoUrl }) {
  return `
if GIT_SSH_COMMAND='ssh -o BatchMode=yes' timeout 20 git ls-remote ${q(serverRepoUrl)} >/dev/null 2>&1; then echo ACCESS_OK; else echo ACCESS_NO; fi
`
}

// git init + fetch + checkout works in a non-empty folder (step 5 may have created <appRoot>/ssl already)
export function cloneScript({ appDir, serverRepoUrl, branch }) {
  return `
${RESOLVE_APP_DIR(appDir)}
mkdir -p "$APP_DIR"
cd "$APP_DIR"
if [ ! -d .git ]; then
  git init -q
  git remote add origin ${q(serverRepoUrl)}
  echo "✓ Initialized repository in $APP_DIR"
else
  git remote set-url origin ${q(serverRepoUrl)}
fi
git fetch -q origin ${q(branch)}
git checkout -q -f -B ${q(branch)} ${q('origin/' + branch)}
git branch -q --set-upstream-to=${q('origin/' + branch)} ${q(branch)} 2>/dev/null || true
echo "✓ $APP_DIR is at $(git log -1 --format='%h %s')"
`
}

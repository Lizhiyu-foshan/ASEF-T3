#!/usr/bin/env bash
# ============================================================================
# ASEF x T3 Code - production deployment script (Linux: Ubuntu / CentOS)
# ============================================================================
# Usage:
#   sudo bash scripts/deploy/production.sh [--update] [--skip-server] [--skip-tests]
#
# Supported: Ubuntu 20.04+/22.04+/24.04 LTS, CentOS Stream 8/9, Rocky Linux 8/9
# Prerequisites (installed by this script if missing):
#   Node.js >= 22, git, curl
# Optional (checked, not auto-installed):
#   gh CLI (GitHub remote ops), T3 CLI (npm i -g t3)
#
# This script is idempotent: safe to re-run.
# All state lives under $ASEF_DATA_DIR (default /opt/asef-t3/data).
# ============================================================================
set -euo pipefail

# -- defaults --
ASEF_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ASEF_DATA_DIR="${ASEF_DATA_DIR:-/opt/asef-t3/data}"
ASEF_USER="${ASEF_USER:-asef}"
SKIP_SERVER=false
SKIP_TESTS=false
UPDATE_ONLY=false

# -- arg parsing --
while [[ $# -gt 0 ]]; do
  case "$1" in
    --update)      UPDATE_ONLY=true; shift ;;
    --skip-server) SKIP_SERVER=true; shift ;;
    --skip-tests)  SKIP_TESTS=true; shift ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

# -- colors --
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
ok()   { echo -e "  [${GREEN}OK${NC}] $1"; }
warn() { echo -e "  [${YELLOW}WARN${NC}] $1"; }
fail() { echo -e "  [${RED}FAIL${NC}] $1"; exit 1; }

echo "===== ASEF-T3 production deploy ====="
echo "  root: $ASEF_ROOT"
echo "  data: $ASEF_DATA_DIR"
echo ""

# -- [0] detect OS --
if [ -f /etc/os-release ]; then
  . /etc/os-release
  echo "[0] OS: $ID $VERSION_ID"
else
  echo "[0] WARNING: /etc/os-release not found"
fi

# -- [0.1] check Node.js --
NODE_MAJOR=0
if command -v node &>/dev/null; then
  NODE_MAJOR=$(node --version | sed 's/v\([0-9]*\).*/\1/')
fi
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "  [WARN] Node.js >= 22 required (found: $(node --version 2>/dev/null || echo 'not installed'))"
  echo "  Installing Node.js 22.x ..."
  if command -v apt-get &>/dev/null; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
  elif command -v yum &>/dev/null || command -v dnf &>/dev/null; then
    curl -fsSL https://rpm.nodesource.com/setup_22.x | bash -
    yum install -y nodejs || dnf install -y nodejs
  else
    fail "Cannot install Node.js - unsupported package manager"
  fi
fi
if ! command -v node &>/dev/null; then
  fail "Node.js is unavailable after installation"
fi
NODE_BIN="$(command -v node)"
ok "Node.js $(node --version)"

# -- [0.2] check git --
if ! command -v git &>/dev/null; then
  echo "  [WARN] git not found"
  if command -v apt-get &>/dev/null; then apt-get install -y git;
  elif command -v yum &>/dev/null; then yum install -y git; fi
fi
if ! command -v git &>/dev/null; then
  fail "git is unavailable after installation"
fi
ok "git $(git --version)"

# -- [1] data directories --
for d in "$ASEF_DATA_DIR" "$ASEF_DATA_DIR/t3" "$ASEF_DATA_DIR/t3/workflows" "$ASEF_DATA_DIR/backups" "$ASEF_DATA_DIR/logs"; do
  mkdir -p "$d"
done
ok "Data directories created: $ASEF_DATA_DIR"

# -- [2] npm install (workspace dependencies) --
cd "$ASEF_ROOT"
if [ -f package-lock.json ]; then
  if ! npm ci --no-audit --no-fund 2>/dev/null; then
    fail "npm dependency installation failed (npm ci)"
  fi
else
  if ! npm install --no-audit --no-fund; then
    fail "npm dependency installation failed (npm install)"
  fi
fi
ok "npm dependencies installed"

# -- [3] typecheck --
if ! $SKIP_TESTS; then
  FAIL=0
  for cfg in packages/*/tsconfig.json; do
    npx tsc -p "$cfg" --noEmit 2>/dev/null || FAIL=$((FAIL+1))
  done
  if [ "$FAIL" -gt 0 ]; then
    fail "typecheck: $FAIL package(s) with errors"
  fi
  ok "typecheck: 0 errors"
fi

# -- [4] tests (optional) --
if ! $SKIP_TESTS; then
  if npx vitest run 2>/dev/null; then
    ok "test suite: ALL PASS"
  else
    fail "test suite: failures detected"
  fi
fi

# -- [5] preflight and systemd service (T3 server) --
T3_MJS=""
if [ "$SKIP_SERVER" != true ]; then
  for dir in /usr/lib/node_modules /usr/local/lib/node_modules; do
    if [ -d "$dir" ]; then
      T3_MJS="$(find "$dir" -path '*/t3/bin/t3.mjs' -print -quit 2>/dev/null)"
      if [ -n "$T3_MJS" ]; then break; fi
    fi
  done
  if [ -z "$T3_MJS" ] || [ ! -r "$T3_MJS" ]; then
    fail "T3 launcher t3.mjs is not resolvable; install T3 before starting the service"
  fi
  if ! "$NODE_BIN" --check "$T3_MJS" >/dev/null 2>&1; then
    fail "T3 launcher is not parseable by Node.js: $T3_MJS"
  fi
  ok "T3 launcher: $T3_MJS"
fi

if [ "$SKIP_SERVER" = true ]; then
  echo "  [SKIP] server"
else
  cat > /tmp/asef-t3.service << EOF
[Unit]
Description=ASEF T3 Code Server
After=network.target

[Service]
Type=simple
User=$USER
WorkingDirectory=$ASEF_ROOT
Environment=T3CODE_HOME=$ASEF_DATA_DIR/t3
Environment=T3CODE_WORKFLOWS=$ASEF_DATA_DIR/t3/workflows
Environment=NODE_ENV=production
ExecStart=$NODE_BIN $T3_MJS serve --no-browser --port 3773
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF
  if [ -w /etc/systemd/system ]; then
    cp /tmp/asef-t3.service /etc/systemd/system/asef-t3.service
    systemctl daemon-reload
    systemctl enable asef-t3.service
    systemctl start asef-t3.service
    sleep 5
    if systemctl is-active --quiet asef-t3.service; then
      ok "systemd: asef-t3.service active"
    else
      fail "systemd: asef-t3.service failed"
    fi
  else
    warn "systemd dir not writable - service file at /tmp/asef-t3.service (manual install: sudo cp)"
  fi
fi

# -- [6] summary --
echo ""
echo "===== DEPLOY COMPLETE ====="
echo "  Data dir:  $ASEF_DATA_DIR"
echo "  Repo root: $ASEF_ROOT"
echo "  Logs:      $ASEF_DATA_DIR/logs"
echo "  Next steps:"
echo "    1. Copy config/project.example.json -> config/project.config.json"
echo "    2. Edit project.config.json for your project settings"
echo "    3. Review docs/09-Deployment-Wiki.md for usage guide"
echo "  Verification: curl http://127.0.0.1:3773/health (T3 server)"
echo "==========================="

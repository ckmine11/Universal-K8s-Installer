#!/usr/bin/env bash
# KubeEZ Gateway Agent installer (Linux / macOS)
#
#   curl -sfL "<kubeez>/agent-install.sh" | bash -s -- --token T --agent-id A --server wss://…
#
# Installs to ~/.kubeez-agent, saves the connection settings there (config.json,
# readable only by you) and runs the agent as a SERVICE, so it comes back after
# reboots and crashes — no new token needed:
#   Linux, root or passwordless sudo  → systemd service "kubeez-agent" (starts at boot)
#   Linux, no sudo                    → systemd user service (+ linger when allowed)
#   macOS                             → launchd agent
#   anything else                     → background process + cron (@reboot, every 5 min)
# Safe to run again: it replaces the running agent — never two copies.
set -euo pipefail
# Started from the file the KubeEZ command downloaded with mktemp: remove it (bash keeps
# reading the open file)
case "$0" in */tmp.*) rm -f -- "$0" ;; esac

TOKEN=""; AGENT_ID=""; SERVER=""; INSECURE=false; PROXY=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --token) TOKEN="${2:-}"; shift 2 ;;
    --agent-id) AGENT_ID="${2:-}"; shift 2 ;;
    --server) SERVER="${2:-}"; shift 2 ;;
    --allow-insecure) [ "${2:-}" = yes ] && INSECURE=true; shift 2 ;;   # KubeEZ without HTTPS (labs only)
    --proxy) PROXY="${2:-}"; shift 2 ;;   # http://[user:password@]proxy:port (else HTTPS_PROXY / HTTP_PROXY)
    *) shift ;;
  esac
done
if [ -z "$TOKEN" ] || [ -z "$AGENT_ID" ] || [ -z "$SERVER" ]; then
  echo "ERROR: missing --token, --agent-id or --server (copy the full command from the KubeEZ Gateway agents page)"
  exit 1
fi

say() { echo "[KubeEZ Gateway] $*"; }
AGENT_DIR="$HOME/.kubeez-agent"
SERVICE=kubeez-agent
mkdir -p "$AGENT_DIR"; chmod 700 "$AGENT_DIR"; cd "$AGENT_DIR"

# ── Node.js: a supported release (system node ≥ 22 that can trust the system's ──
#    certificates — see --use-system-ca below — otherwise a portable copy)
# Older Node lines are end-of-life and no longer get security fixes. The portable
# copy is pinned and checked against its official SHA-256 (nodejs.org
# SHASUMS256.txt); an older portable copy from an earlier install is replaced.
NODE_MIN=22
NODE_VER=v24.22.3
node_major() { "$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
NODE_BIN="$(command -v node 2>/dev/null || true)"
if [ -n "$NODE_BIN" ] && { [ "$(node_major "$NODE_BIN")" -lt "$NODE_MIN" ] || ! "$NODE_BIN" --use-system-ca -e 0 >/dev/null 2>&1; }; then NODE_BIN=""; fi
if [ -z "$NODE_BIN" ]; then
  if [ ! -x "$AGENT_DIR/bin/node" ] || [ "$("$AGENT_DIR/bin/node" -v 2>/dev/null)" != "$NODE_VER" ]; then
    say "Downloading Node.js $NODE_VER (portable, for the agent only)..."
    OS=$(uname -s | tr '[:upper:]' '[:lower:]'); ARCH=$(uname -m)
    case "$ARCH" in x86_64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; esac
    case "$OS-$ARCH" in
      linux-x64)    NODE_SHA=061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2 ;;
      linux-arm64)  NODE_SHA=261af2af250dfd7e9f25cf151d1b2713a0adf8f10a9ad116c4947f68627affe8 ;;
      darwin-x64)   NODE_SHA=977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7 ;;
      darwin-arm64) NODE_SHA=ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd ;;
      *) echo "ERROR: no Node.js for $OS-$ARCH — install Node.js $NODE_MIN or newer, then run this again"; exit 1 ;;
    esac
    NODE_DIR="node-$NODE_VER-$OS-$ARCH"
    curl -sfL -o node.tar.gz "https://nodejs.org/dist/$NODE_VER/$NODE_DIR.tar.gz" || { echo "ERROR: could not download Node.js for $OS-$ARCH"; exit 1; }
    GOT=$( (sha256sum node.tar.gz 2>/dev/null || shasum -a 256 node.tar.gz) | awk '{print $1}')
    [ "$GOT" = "$NODE_SHA" ] || { rm -f node.tar.gz; echo "ERROR: the Node.js download does not match its official checksum — not installed"; exit 1; }
    tar -xzf node.tar.gz && mkdir -p bin && mv -f "$NODE_DIR/bin/node" bin/node && rm -rf "$NODE_DIR" node.tar.gz
  fi
  NODE_BIN="$AGENT_DIR/bin/node"
  # Node.js $NODE_VER needs glibc 2.28+: RHEL / CentOS 7, Amazon Linux 2 and the like are too old
  if ! "$NODE_BIN" -v >/dev/null 2>&1; then
    echo "ERROR: Node.js $NODE_VER does not run on this system:"
    { "$NODE_BIN" -v 2>&1 || true; } | head -3 | sed 's/^/   /'
    echo "It needs glibc 2.28 or newer (RHEL / Rocky / Alma 8+, Ubuntu 20.04+, Debian 10+, Amazon Linux 2023)."
    echo "Install the agent on a newer machine in the same network - it only needs to reach the servers over SSH."
    exit 1
  fi
fi

# ── Agent + settings ─────────────────────────────────────────────────────────
HOST_URL=$(echo "$SERVER" | sed 's|^wss|https|; s|^ws|http|')
curl -sfL "$HOST_URL/agent-bundle.js" -o agent-bundle.js.new || { echo "ERROR: could not download the agent from $HOST_URL"; exit 1; }
mv -f agent-bundle.js.new agent-bundle.js
# The bundle is CommonJS — pin it, so a package.json with "type":"module" in a
# parent folder (e.g. $HOME) cannot make Node load it as an ES module.
echo '{"type":"commonjs"}' > package.json
json() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
# The proxy this was run with (a service does not get this shell's environment): saved
# for the agent, which tunnels through it. NO_PROXY too.
case "$SERVER" in wss://*) PROXY="${PROXY:-${HTTPS_PROXY:-${https_proxy:-${HTTP_PROXY:-${http_proxy:-}}}}}" ;;
                  *)       PROXY="${PROXY:-${HTTP_PROXY:-${http_proxy:-${HTTPS_PROXY:-${https_proxy:-}}}}}" ;; esac
NOPROXY="${NO_PROXY:-${no_proxy:-}}"
EXTRA=""
P_SHOW="${PROXY#*://}"; P_SHOW="${P_SHOW##*@}"; P_SHOW="${P_SHOW%%/*}"   # host:port, never the login
[ -n "$PROXY" ] && EXTRA="$EXTRA,\"proxy\":\"$(json "$PROXY")\"" && say "Using the proxy $P_SHOW"
[ -n "$PROXY" ] && [ -n "$NOPROXY" ] && EXTRA="$EXTRA,\"noProxy\":\"$(json "$NOPROXY")\""
rm -f revoked   # installed again: a removed agent's mark no longer applies
( umask 077; printf '{"token":"%s","agentId":"%s","server":"%s","allowInsecure":%s%s}\n' "$(json "$TOKEN")" "$(json "$AGENT_ID")" "$(json "$SERVER")" "$INSECURE" "$EXTRA" > config.json )
# Trust the system's certificates too: a company network that inspects HTTPS re-signs
# KubeEZ's certificate with its own CA, which Node's built-in list does not have
# (Node >= 22.15; an older one does not know the option and keeps its own list)
NODE_FLAGS=""; "$NODE_BIN" --use-system-ca -e 0 >/dev/null 2>&1 && NODE_FLAGS="--use-system-ca"
RUN_ARGS="${NODE_FLAGS:+$NODE_FLAGS }$AGENT_DIR/agent-bundle.js --config $AGENT_DIR/config.json"

# ── Stop any earlier copy (re-install / upgrade) ─────────────────────────────
SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then SUDO="sudo"; fi
CAN_ROOT=false; { [ "$(id -u)" -eq 0 ] || [ -n "$SUDO" ]; } && CAN_ROOT=true
if command -v systemctl >/dev/null 2>&1; then
  $CAN_ROOT && $SUDO systemctl stop "$SERVICE" 2>/dev/null || true
  systemctl --user stop "$SERVICE" 2>/dev/null || true
fi
[ "$(uname -s)" = Darwin ] && launchctl unload "$HOME/Library/LaunchAgents/com.kubeez.agent.plist" 2>/dev/null || true
[ -f agent.pid ] && kill "$(cat agent.pid)" 2>/dev/null || true
pkill -f "$AGENT_DIR/agent-bundle.js" 2>/dev/null || true
sleep 1

MODE=""
# ── macOS: launchd ───────────────────────────────────────────────────────────
if [ "$(uname -s)" = Darwin ]; then
  PLIST="$HOME/Library/LaunchAgents/com.kubeez.agent.plist"; mkdir -p "$(dirname "$PLIST")"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.kubeez.agent</string>
  <key>ProgramArguments</key><array>
    <string>$NODE_BIN</string>${NODE_FLAGS:+<string>$NODE_FLAGS</string>}<string>$AGENT_DIR/agent-bundle.js</string>
    <string>--config</string><string>$AGENT_DIR/config.json</string>
  </array>
  <key>RunAtLoad</key><true/>
  <!-- restarted after a crash only: a removed agent (or one replaced by another copy)
       exits 0 and stays stopped - launchd cannot spare one exit code like systemd's 78 -->
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>EnvironmentVariables</key><dict><key>KUBEEZ_AGENT_REVOKED_EXIT</key><string>0</string></dict>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>StandardOutPath</key><string>$AGENT_DIR/agent.log</string>
  <key>StandardErrorPath</key><string>$AGENT_DIR/agent.log</string>
</dict></plist>
EOF
  launchctl load -w "$PLIST" && MODE=launchd
fi

# ── Linux: systemd ───────────────────────────────────────────────────────────
UNIT="[Unit]
Description=KubeEZ Gateway Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=$NODE_BIN $RUN_ARGS
Restart=always
RestartSec=5
# 78 = removed in KubeEZ: do not restart a revoked agent
RestartPreventExitStatus=78"
if [ -z "$MODE" ] && [ -d /run/systemd/system ]; then
  if $CAN_ROOT; then
    printf '%s\nUser=%s\n\n[Install]\nWantedBy=multi-user.target\n' "$UNIT" "$(id -un)" | $SUDO tee /etc/systemd/system/$SERVICE.service >/dev/null
    $SUDO systemctl daemon-reload && $SUDO systemctl enable --now "$SERVICE" >/dev/null 2>&1 && MODE=systemd
  elif systemctl --user show-environment >/dev/null 2>&1; then
    mkdir -p "$HOME/.config/systemd/user"
    printf '%s\n\n[Install]\nWantedBy=default.target\n' "$UNIT" > "$HOME/.config/systemd/user/$SERVICE.service"
    systemctl --user daemon-reload && systemctl --user enable --now "$SERVICE" >/dev/null 2>&1 && MODE=systemd-user
    loginctl enable-linger "$(id -un)" 2>/dev/null || LINGER_WARN=1
  fi
fi

# ── A service that was set up but never started the agent ────────────────────
# (launchd from an SSH session without a desktop login, a user manager that does not
# run, a unit the system refuses...): take it away again and use the fallback below
agent_up() { pgrep -f "$AGENT_DIR/agent-bundle.js" >/dev/null; }
# started = seen, and still there 3 seconds later (one that exits at once was only "seen")
wait_agent() { for _ in $(seq 1 "$1"); do sleep 1; agent_up && { sleep 3; agent_up; return; }; done; return 1; }
if [ -n "$MODE" ] && ! wait_agent 10; then
  echo "The $MODE service did not start the agent - starting it in the background instead."
  case "$MODE" in
    launchd)      launchctl unload -w "$PLIST" 2>/dev/null; rm -f "$PLIST" ;;
    systemd)      $SUDO systemctl disable --now "$SERVICE" >/dev/null 2>&1 ;;
    systemd-user) systemctl --user disable --now "$SERVICE" >/dev/null 2>&1 ;;
  esac
  SVC_FAILED=$MODE; MODE=""
fi

# ── Anything else: background process + cron watchdog ────────────────────────
if [ -z "$MODE" ]; then
  # [a]gent: the pattern must not match this cron command line itself
  # a removed agent leaves 'revoked' behind: cron does not start it again
  START="[ -e '$AGENT_DIR/revoked' ] || pgrep -f '$AGENT_DIR/[a]gent-bundle.js' >/dev/null || nohup $NODE_BIN $RUN_ARGS >> $AGENT_DIR/agent.log 2>&1 &"
  nohup $NODE_BIN $RUN_ARGS >> agent.log 2>&1 &
  echo $! > agent.pid
  MODE=background
  if command -v crontab >/dev/null 2>&1; then
    ( crontab -l 2>/dev/null | grep -v 'kubeez-agent' || true
      echo "@reboot $START # kubeez-agent"
      echo "*/5 * * * * $START # kubeez-agent" ) | crontab - && MODE=cron
  fi
fi

# ── Verify ───────────────────────────────────────────────────────────────────
if ! wait_agent 15; then
  echo "ERROR: the agent did not start."
  if [ -s "$AGENT_DIR/agent.log" ]; then
    echo "Last log lines:"; tail -15 "$AGENT_DIR/agent.log" | sed 's/^/   /'
  else
    case "${SVC_FAILED:-$MODE}" in   # systemd keeps the agent's output in its journal
      systemd)      echo "Last log lines:"; $SUDO journalctl -u "$SERVICE" -n 15 --no-pager 2>/dev/null | sed 's/^/   /' ;;
      systemd-user) echo "Last log lines:"; journalctl --user -u "$SERVICE" -n 15 --no-pager 2>/dev/null | sed 's/^/   /' ;;
      *)            echo "It wrote no log - it never ran." ;;
    esac
  fi
  echo "Run it in this terminal to see why:"
  echo "   cd \"$AGENT_DIR\" && $NODE_BIN $RUN_ARGS"
  exit 1
fi

echo "=========================================================="
echo " [SUCCESS] KubeEZ Gateway Agent is running ($MODE)"
case "$MODE" in
  systemd)      echo " Starts at boot and restarts by itself after a crash."
                echo " Logs:    journalctl -u $SERVICE -f"
                echo " Restart: sudo systemctl restart $SERVICE" ;;
  systemd-user) echo " Restarts by itself after a crash."
                [ -n "${LINGER_WARN:-}" ] && echo " To also start at boot (without logging in), an admin runs: sudo loginctl enable-linger $(id -un)"
                echo " Logs:    journalctl --user -u $SERVICE -f" ;;
  launchd)      echo " Starts at login and restarts by itself after a crash."
                echo " Logs:    tail -f $AGENT_DIR/agent.log" ;;
  cron)         echo " Started again at boot and checked every 5 minutes (cron)."
                echo " Logs:    tail -f $AGENT_DIR/agent.log" ;;
  *)            echo " WARNING: no service manager found — it will NOT start after a reboot."
                echo " Run this installer with sudo for a boot-time service."
                echo " Logs:    tail -f $AGENT_DIR/agent.log" ;;
esac
echo " Running this command again is safe (it replaces the agent)."
echo "=========================================================="

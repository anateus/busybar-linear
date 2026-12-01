#!/usr/bin/env bash
set -euo pipefail

# Installs, inspects, or uninstalls the macOS launchd socket-activated one-shot
# opener for busybar-linear (zero resident process when idle).

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC_HANDLER="$ROOT/tools/linear-opener.pl"
MANIFEST="$ROOT/src/appmeta/manifest.json"

LABEL="app.mkatsevman.busybar-linear-opener"
SUPPORT_DIR="${HOME}/Library/Application Support/busybar-linear"
INSTALLED_HANDLER="${SUPPORT_DIR}/linear-opener.pl"
TOKEN_FILE="${SUPPORT_DIR}/opener.token"
ERR_LOG="${SUPPORT_DIR}/opener.err.log"
PLIST_DIR="${HOME}/Library/LaunchAgents"
PLIST_PATH="${PLIST_DIR}/${LABEL}.plist"

PORT="47821"
BIND_ADDR=""
ROTATE_TOKEN=0
CONFIGURE_BAR=0
OPENER_URL_OVERRIDE=""
BUSY_ADDR="${BUSY_ADDR:-10.0.4.20}"
BUSY_PASSWORD="${BUSY_PASSWORD:-}"
CMD="install"

usage() {
  cat <<'EOF'
Usage: tools/install-opener.sh [install|status|uninstall] [options]

Sets up macOS launchd socket activation (inetdCompatibility) so clicking the
BUSY Bar scroll wheel opens linear://<workspace>/issue/<id> on this Mac with
no resident background process.

Commands:
  install            Install or update the LaunchAgent and verify /health (default)
  status             Show LaunchAgent status, live /health check, and URLs
  uninstall          Unload and remove the LaunchAgent, script, and token
  print-plist        Print the generated LaunchAgent plist XML to stdout and exit

Options:
  --port <port>      TCP port to listen on (default: 47821)
  --bind <ip>        Restrict launchd socket to one IPv4 address (default: all IPv4)
  --rotate-token     Generate a new shared secret token instead of reusing existing
  --configure-bar    Also write Opener URL + token into the connected BUSY Bar's settings
  --opener-url <u>   Explicit Opener URL to write when using --configure-bar
  -h, --help         Show this help text

Environment:
  BUSY_ADDR          BUSY Bar address for --configure-bar (default: 10.0.4.20)
  BUSY_PASSWORD      BUSY Bar HTTP access password when configuring over Wi-Fi
EOF
}

if [[ $# -gt 0 ]]; then
  case "$1" in
    install|status|uninstall|print-plist)
      CMD="$1"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
  esac
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port)
      PORT="${2:-}"
      shift 2
      ;;
    --bind)
      BIND_ADDR="${2:-}"
      shift 2
      ;;
    --rotate-token)
      ROTATE_TOKEN=1
      shift
      ;;
    --configure-bar)
      CONFIGURE_BAR=1
      shift
      ;;
    --opener-url)
      OPENER_URL_OVERRIDE="${2:-}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

validate_port() {
  if ! [[ "$PORT" =~ ^[0-9]+$ ]] || (( PORT < 1024 || PORT > 65535 )); then
    echo "Invalid --port '$PORT' (expected integer 1024..65535)" >&2
    exit 2
  fi
}

validate_bind() {
  if [[ -n "$BIND_ADDR" ]] && ! [[ "$BIND_ADDR" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "Invalid --bind '$BIND_ADDR' (expected IPv4 address)" >&2
    exit 2
  fi
}

detect_usb_ip() {
  # BUSY Bar uses 10.0.4.20 over USB-Ethernet and assigns the Mac another 10.0.4.x address.
  /sbin/ifconfig 2>/dev/null | /usr/bin/awk '
    /inet 10\.0\.4\./ {
      if ($2 != "10.0.4.20") { print $2; exit }
    }
  '
}

detect_lan_ip() {
  local iface ip
  for iface in en0 en1 en2 en3; do
    ip="$(/usr/sbin/ipconfig getifaddr "$iface" 2>/dev/null || true)"
    if [[ -n "$ip" && "$ip" != 10.0.4.* ]]; then
      echo "$ip"
      return 0
    fi
  done
  return 0
}

plist_port() {
  if [[ -f "$PLIST_PATH" ]]; then
    /usr/libexec/PlistBuddy -c "Print :Sockets:Listeners:SockServiceName" "$PLIST_PATH" 2>/dev/null || echo "$PORT"
  else
    echo "$PORT"
  fi
}

plist_bind() {
  if [[ -f "$PLIST_PATH" ]]; then
    /usr/libexec/PlistBuddy -c "Print :Sockets:Listeners:SockNodeName" "$PLIST_PATH" 2>/dev/null || true
  fi
}

print_connection_info() {
  local active_port="$1"
  local active_bind="$2"
  local token="$3"
  local usb_ip lan_ip
  usb_ip="$(detect_usb_ip || true)"
  lan_ip="$(detect_lan_ip || true)"

  echo ""
  echo "BUSY Bar settings (Apps -> Linear -> Open on Computer):"
  if [[ -n "$active_bind" ]]; then
    echo "  Opener URL   : http://${active_bind}:${active_port}/open"
  else
    if [[ -n "$usb_ip" ]]; then
      echo "  Opener URL (USB)   : http://${usb_ip}:${active_port}/open"
    else
      echo "  Opener URL (USB)   : (plug in BUSY Bar via USB to detect your 10.0.4.x Mac IP)"
    fi
    if [[ -n "$lan_ip" ]]; then
      echo "  Opener URL (Wi-Fi) : http://${lan_ip}:${active_port}/open"
    fi
  fi
  echo "  Opener token : ${token}"
}

configure_bar() {
  local opener_url="$1"
  local token="$2"
  local app_id
  app_id="$(/usr/bin/perl -MJSON::PP -e 'local $/; my $d = decode_json(<>); print $d->{id}' "$MANIFEST")"

  local base="http://${BUSY_ADDR}/api"
  local auth_args=()
  if [[ -n "$BUSY_PASSWORD" ]]; then
    auth_args=(-H "X-API-Token: ${BUSY_PASSWORD}")
  fi

  echo ""
  echo "Updating settings for ${app_id} on ${BUSY_ADDR} -> ${opener_url} ..."
  local current
  current="$(/usr/bin/curl -fsS --max-time 5 ${auth_args[@]+"${auth_args[@]}"} \
    "${base}/apps/settings?app_id=${app_id}")"

  local updated
  updated="$(OPENER_URL="$opener_url" OPENER_TOKEN="$token" /usr/bin/perl -MJSON::PP -e '
    local $/;
    my $doc = decode_json(<>);
    $doc->{values} ||= {};
    $doc->{values}{computer} ||= {};
    $doc->{values}{computer}{opener_url}   = $ENV{OPENER_URL};
    $doc->{values}{computer}{opener_token} = $ENV{OPENER_TOKEN};
    print encode_json($doc);
  ' <<<"$current")"

  /usr/bin/curl -fsS --max-time 5 ${auth_args[@]+"${auth_args[@]}"} \
    -X PUT \
    -H "Content-Type: application/json" \
    --data "$updated" \
    "${base}/apps/settings?app_id=${app_id}" >/dev/null
  echo "BUSY Bar settings updated."
}

render_plist() {
  local bind_xml=""
  if [[ -n "$BIND_ADDR" ]]; then
    bind_xml="      <key>SockNodeName</key>
      <string>${BIND_ADDR}</string>"
  fi

  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/perl</string>
    <string>${INSTALLED_HANDLER}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>LINEAR_OPENER_TOKEN_FILE</key>
    <string>${TOKEN_FILE}</string>
  </dict>
  <key>Sockets</key>
  <dict>
    <key>Listeners</key>
    <dict>
      <key>SockFamily</key>
      <string>IPv4</string>
      <key>SockType</key>
      <string>stream</string>
      <key>SockServiceName</key>
      <string>${PORT}</string>
${bind_xml}
    </dict>
  </dict>
  <key>inetdCompatibility</key>
  <dict>
    <key>Wait</key>
    <false/>
  </dict>
  <key>StandardErrorPath</key>
  <string>${ERR_LOG}</string>
</dict>
</plist>
EOF
}

do_install() {
  validate_port
  validate_bind

  if [[ "$(uname -s)" != "Darwin" ]]; then
    echo "This installer requires macOS (launchd)." >&2
    exit 1
  fi
  if [[ ! -f "$SRC_HANDLER" ]]; then
    echo "Handler script missing: $SRC_HANDLER" >&2
    exit 1
  fi

  mkdir -p "$SUPPORT_DIR" "$PLIST_DIR"
  chmod 700 "$SUPPORT_DIR"

  cp "$SRC_HANDLER" "$INSTALLED_HANDLER"
  chmod 700 "$INSTALLED_HANDLER"

  local token
  if [[ "$ROTATE_TOKEN" -eq 0 && -f "$TOKEN_FILE" ]]; then
    token="$(tr -d '[:space:]' < "$TOKEN_FILE")"
  else
    token=""
  fi
  if [[ -z "$token" ]]; then
    token="$(/usr/bin/openssl rand -hex 16)"
    (umask 077 && printf '%s\n' "$token" > "$TOKEN_FILE")
    chmod 600 "$TOKEN_FILE"
  fi

  render_plist > "$PLIST_PATH"
  chmod 644 "$PLIST_PATH"

  local domain="gui/$(id -u)"
  /bin/launchctl bootout "${domain}/${LABEL}" 2>/dev/null || true
  /bin/launchctl bootstrap "${domain}" "$PLIST_PATH"

  local test_host="${BIND_ADDR:-127.0.0.1}"
  echo "Installed LaunchAgent ${LABEL} on ${BIND_ADDR:-0.0.0.0}:${PORT} (socket-activated, zero idle process)."
  if /usr/bin/curl -fsS --max-time 3 "http://${test_host}:${PORT}/health" | grep -q '"ok":true'; then
    echo "Health check passed: http://${test_host}:${PORT}/health"
  else
    echo "Warning: health check at http://${test_host}:${PORT}/health did not return ok." >&2
    exit 1
  fi

  print_connection_info "$PORT" "$BIND_ADDR" "$token"

  if [[ "$CONFIGURE_BAR" -eq 1 ]]; then
    local chosen_url="$OPENER_URL_OVERRIDE"
    if [[ -z "$chosen_url" ]]; then
      if [[ -n "$BIND_ADDR" ]]; then
        chosen_url="http://${BIND_ADDR}:${PORT}/open"
      elif [[ "$BUSY_ADDR" == 10.0.4.* ]]; then
        local usb_ip
        usb_ip="$(detect_usb_ip || true)"
        if [[ -n "$usb_ip" ]]; then
          chosen_url="http://${usb_ip}:${PORT}/open"
        fi
      fi
      if [[ -z "$chosen_url" ]]; then
        local lan_ip
        lan_ip="$(detect_lan_ip || true)"
        if [[ -n "$lan_ip" ]]; then
          chosen_url="http://${lan_ip}:${PORT}/open"
        fi
      fi
    fi
    if [[ -z "$chosen_url" ]]; then
      echo "Could not auto-detect Mac IP for --configure-bar; pass --opener-url http://<mac-ip>:${PORT}/open" >&2
      exit 1
    fi
    configure_bar "$chosen_url" "$token"
  fi
}

do_uninstall() {
  local domain="gui/$(id -u)"
  /bin/launchctl bootout "${domain}/${LABEL}" 2>/dev/null || true
  rm -f "$PLIST_PATH" "$INSTALLED_HANDLER" "$TOKEN_FILE" "$ERR_LOG"
  rmdir "$SUPPORT_DIR" 2>/dev/null || true
  echo "Uninstalled ${LABEL}."
}

do_status() {
  local domain="gui/$(id -u)"
  if [[ ! -f "$PLIST_PATH" ]]; then
    echo "Not installed (${PLIST_PATH} not found)."
    exit 1
  fi
  local active_port active_bind test_host token
  active_port="$(plist_port)"
  active_bind="$(plist_bind)"
  test_host="${active_bind:-127.0.0.1}"

  echo "Plist  : ${PLIST_PATH}"
  echo "Listen : ${active_bind:-0.0.0.0}:${active_port}"
  if /bin/launchctl print "${domain}/${LABEL}" >/dev/null 2>&1; then
    echo "Agent  : loaded"
  else
    echo "Agent  : NOT loaded"
  fi
  if /usr/bin/curl -fsS --max-time 3 "http://${test_host}:${active_port}/health" >/dev/null 2>&1; then
    echo "Health : OK (http://${test_host}:${active_port}/health)"
  else
    echo "Health : FAILED (http://${test_host}:${active_port}/health)"
  fi
  if [[ -f "$TOKEN_FILE" ]]; then
    token="$(tr -d '[:space:]' < "$TOKEN_FILE")"
    print_connection_info "$active_port" "$active_bind" "$token"
  fi
}

case "$CMD" in
  install)     do_install ;;
  uninstall)   do_uninstall ;;
  status)      do_status ;;
  print-plist) validate_port; validate_bind; render_plist ;;
esac

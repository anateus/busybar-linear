#!/usr/bin/env bash
set -euo pipefail

# Deploy/control the BUSY Bar app over USB (or Wi-Fi via BUSY_ADDR / BUSY_PASSWORD)
# using Apple's /usr/bin/curl so macOS Local Network Privacy does not block Node.

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_ID="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).id)" "$ROOT/src/appmeta/manifest.json")"
PKG="$ROOT/dist/${APP_ID}.tgz"
ADDR="${BUSY_ADDR:-10.0.4.20}"
BASE="http://${ADDR}/api"

AUTH_ARGS=()
if [[ -n "${BUSY_PASSWORD:-}" ]]; then
  AUTH_ARGS=(-H "X-API-Token: ${BUSY_PASSWORD}")
fi

CMD="${1:-deploy}"

install_pkg() {
  if [[ ! -f "$PKG" ]]; then
    echo "Package not found: $PKG (run 'pnpm run build' first)" >&2
    exit 1
  fi
  echo "Staging $APP_ID on $ADDR..."
  local stage_json
  stage_json="$(/usr/bin/curl -fsS ${AUTH_ARGS[@]+"${AUTH_ARGS[@]}"} -X POST \
    -H "Content-Type: application/gzip" \
    --data-binary "@${PKG}" \
    "${BASE}/apps/stage")"
  local key
  key="$(node -e "const r=JSON.parse(process.argv[1]); if(r.install_key==null) process.exit(1); console.log(r.install_key)" "$stage_json")"
  echo "Installing $APP_ID (key $key)..."
  /usr/bin/curl -fsS ${AUTH_ARGS[@]+"${AUTH_ARGS[@]}"} -X POST "${BASE}/apps/install?install_key=${key}" >/dev/null
  echo "Installed $APP_ID."
}

run_app() {
  echo "Launching $APP_ID on $ADDR..."
  /usr/bin/curl -fsS ${AUTH_ARGS[@]+"${AUTH_ARGS[@]}"} -X POST "${BASE}/apps/launch?app_id=${APP_ID}" >/dev/null
  echo "Launched $APP_ID."
}

stop_app() {
  echo "Stopping running app on $ADDR..."
  /usr/bin/curl -fsS ${AUTH_ARGS[@]+"${AUTH_ARGS[@]}"} -X POST "${BASE}/apps/quit" >/dev/null
  echo "Stopped."
}

case "$CMD" in
  install)
    install_pkg
    ;;
  run)
    run_app
    ;;
  stop)
    stop_app
    ;;
  deploy)
    install_pkg
    run_app
    ;;
  *)
    echo "Usage: $0 [deploy|install|run|stop]" >&2
    exit 2
    ;;
esac

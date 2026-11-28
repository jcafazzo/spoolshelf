#!/bin/bash
# Start the SpoolShelf auth proxy (background) and publish it through Tailscale Funnel on port 10000.
set -u
DIR="$(cd "$(dirname "$0")/.." && pwd)"
CONF="$HOME/.spoolshelf"
NODE=/opt/homebrew/opt/node@22/bin/node   # Homebrew node 25 is broken on this Mac
PORT=18787
[ -f "$CONF/proxy-secret.txt" ] || { echo "Missing $CONF/proxy-secret.txt"; exit 1; }

if lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
  echo "proxy already listening on 127.0.0.1:$PORT"
else
  nohup "$NODE" "$DIR/proxy/proxy.mjs" >> "$CONF/proxy.log" 2>&1 &
  echo $! > "$CONF/proxy.pid"
  sleep 1
  lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1 && echo "proxy started (pid $(cat "$CONF/proxy.pid"))" || { echo "proxy failed, see $CONF/proxy.log"; exit 1; }
fi

# Public HTTPS URL on your tailnet name, port 10000 only. Does not touch the existing 443 / 8443 entries.
tailscale funnel --bg --https=10000 http://127.0.0.1:$PORT 2>&1 | grep -v 'client version'
"$DIR/scripts/status.sh"

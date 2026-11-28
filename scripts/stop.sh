#!/bin/bash
# Stop the proxy and close the public Funnel on port 10000. Splash itself is left running.
CONF="$HOME/.spoolshelf"
tailscale funnel --https=10000 off 2>&1 | grep -v 'client version'
if [ -f "$CONF/proxy.pid" ] && kill -0 "$(cat "$CONF/proxy.pid")" 2>/dev/null; then kill "$(cat "$CONF/proxy.pid")"; fi
PID=$(lsof -nP -iTCP:18787 -sTCP:LISTEN -t 2>/dev/null); [ -n "$PID" ] && kill $PID
rm -f "$CONF/proxy.pid"
echo "stopped"

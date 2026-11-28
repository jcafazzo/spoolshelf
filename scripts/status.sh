#!/bin/bash
CONF="$HOME/.spoolshelf"
echo "--- proxy"; lsof -nP -iTCP:18787 -sTCP:LISTEN | tail -n +2 || true
echo "--- splash"; curl -s -m3 http://127.0.0.1:8000/ready; echo
echo "--- funnel"; tailscale funnel status 2>&1 | grep -v 'client version'
echo "--- public URL: $(python3 -c "import json;print(json.load(open('$CONF/config.json')).get('publicUrl',''))" 2>/dev/null)"
echo "--- last proxy log"; tail -n 5 "$CONF/proxy.log" 2>/dev/null

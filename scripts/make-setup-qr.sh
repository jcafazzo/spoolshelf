#!/bin/bash
# Build the one-time setup QR for the iPhone. It contains the proxy URL + secret (+ Sheet URL), so it is
# written to ~/.spoolshelf (not the repo) and never printed. Scan it with the iPhone camera from your Mac screen.
#   usage: make-setup-qr.sh [apps-script-exec-url]
set -e
CONF="$HOME/.spoolshelf"
[ -n "$1" ] && python3 - "$1" <<'PY'
import json,os,sys
p=os.path.expanduser('~/.spoolshelf/config.json'); c=json.load(open(p)); c['sheetUrl']=sys.argv[1].strip(); json.dump(c,open(p,'w'),indent=2)
PY
python3 - <<'PY'
import json,os,base64,subprocess
d=os.path.expanduser('~/.spoolshelf'); c=json.load(open(d+'/config.json'))
secret=open(d+'/proxy-secret.txt').read().strip()
payload={'p':c['publicUrl'],'k':secret}
if c.get('sheetUrl'): payload['s']=c['sheetUrl']
b=base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip('=')
url=c['pagesUrl'].rstrip('/')+'/#setup='+b
open(d+'/setup-link.txt','w').write(url+'\n'); os.chmod(d+'/setup-link.txt',0o600)
subprocess.check_call(['/opt/homebrew/bin/qrencode','-o',d+'/setup-qr.png','-s','8','-m','2',url])
os.chmod(d+'/setup-qr.png',0o600)
print('wrote', d+'/setup-qr.png', '(includes Sheet URL)' if c.get('sheetUrl') else '(no Sheet URL yet)')
PY

#!/usr/bin/env node
// Make a one-time pairing code for the phone (valid 15 minutes, one use).
// Asks the local SpoolShelf proxy; the proxy reads the setup values itself, and
// this script never sees or prints the proxy URL, secret or Sheet URL.
//   usage: node scripts/pair-code.mjs
import http from 'node:http';

const PORT = +(process.env.SPOOLSHELF_PROXY_PORT || 18787);
const TZ = 'America/Toronto';

function post() {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: '/pair/create',
      headers: { 'Content-Type': 'application/json', 'Content-Length': 2 }, timeout: 10000 }, res => {
      let s = ''; res.on('data', c => s += c);
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(s) }); } catch { resolve({ status: res.statusCode, body: {} }); } });
    });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', reject);
    r.end('{}');
  });
}

let out;
try { out = await post(); }
catch {
  console.error(`The SpoolShelf proxy is not running on 127.0.0.1:${PORT}.`);
  console.error('Start it with: scripts/start.sh   (then run this again)');
  process.exit(2);
}
if (out.status === 404) {
  console.error('The running proxy has no pairing support yet. Restart it from this repo: scripts/stop.sh && scripts/start.sh');
  process.exit(3);
}
if (out.status !== 200 || !out.body.ok || !out.body.code) {
  console.error(`Could not make a code (HTTP ${out.status}${out.body.error ? ': ' + out.body.error : ''}).`);
  process.exit(1);
}
const exp = new Date(out.body.expires_at);
const mins = Math.max(0, Math.round((exp - Date.now()) / 60000));
const t = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(exp);
console.log(`Pairing code: ${out.body.code}`);
console.log(`Expires: ${t} ${TZ} (in ${mins} minutes)`);
console.log('On the phone: open SpoolShelf → Settings → Pair with code → type the code.');
console.log('It works once. Making a new code cancels this one.');

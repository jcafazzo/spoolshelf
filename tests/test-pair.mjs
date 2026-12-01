// Pairing codes: unit tests for proxy/pair.mjs, then a throwaway proxy on a high
// 127.0.0.1 port with a temp config dir and DUMMY p/k/s (never the real ~/.spoolshelf).
//   node tests/test-pair.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ALPHABET, CODE_LEN, genCode, normalizeCode, formatCode, createStore, createLimiter, isLocalCreate } from '../proxy/pair.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-pair-'));
const DUMMY = { p: 'https://dummy-mac.example.ts.net:10000', k: 'DUMMYSECRET_' + 'x'.repeat(40), s: 'https://script.google.com/macros/s/DUMMYEXEC/exec' };
const leaks = s => [DUMMY.k, DUMMY.s, 'DUMMYEXEC', 'DUMMYSECRET'].some(x => s.includes(x));
let n = 0; const ok = m => { n++; console.log('ok', n, m); };

// ---------- unit ----------
assert.equal(ALPHABET.length, 31);
for (const bad of '01OIL') assert(!ALPHABET.includes(bad), bad);
assert.equal(new Set(ALPHABET).size, ALPHABET.length);
const seen = new Set(), counts = {};
for (let i = 0; i < 4000; i++) { const c = genCode(); assert.equal(c.length, CODE_LEN); for (const ch of c) { assert(ALPHABET.includes(ch)); counts[ch] = (counts[ch] || 0) + 1; } seen.add(c); }
assert.equal(seen.size, 4000, 'no repeats in 4000 codes');
assert.equal(Object.keys(counts).length, 31, 'every symbol used');
assert(CODE_LEN * Math.log2(ALPHABET.length) > 39, 'about 40 bits');
ok('code format / alphabet / entropy');

assert.equal(formatCode('AB3KT9RQ'), 'AB3K-T9RQ');
assert.equal(normalizeCode(' ab3k-t9rq '), 'AB3KT9RQ');
assert.equal(normalizeCode('AB3KT9R0'), null); assert.equal(normalizeCode('AB3K'), null); assert.equal(normalizeCode(null), null);
ok('normalize');

{
  let t = 1_000_000;
  const f = path.join(tmp, 'unit.json');
  const st = createStore({ file: f, now: () => t });
  const { code, expires_at } = st.create(DUMMY);
  assert.equal(new Date(expires_at).getTime(), t + 15 * 60 * 1000);
  assert.equal(fs.statSync(f).mode & 0o777, 0o600, 'file is 0600');
  const raw = fs.readFileSync(f, 'utf8');
  assert(!raw.includes(code) && !leaks(raw) && !raw.includes(DUMMY.p), 'no raw code or payload on disk');
  t += 15 * 60 * 1000 + 1;
  assert.equal(st.redeem(code), null, 'expired');
  assert(!fs.existsSync(f), 'expired code burned');
  t = 2_000_000;
  const a = st.create(DUMMY);
  t += 14 * 60 * 1000;
  assert.deepEqual(st.redeem(formatCode(a.code).toLowerCase()), DUMMY, 'redeem within TTL, case/dash insensitive');
  assert.equal(st.redeem(a.code), null, 'one-time');
  const b = st.create(DUMMY); const c2 = st.create(DUMMY);
  assert.equal(st.redeem(b.code), null, 'new create replaces old');
  assert.deepEqual(st.redeem(c2.code), DUMMY);
  const d = st.create(DUMMY);
  for (let i = 0; i < 3; i++) assert.equal(st.redeem('ZZZZZZZZ'), null);
  assert.equal(st.redeem(d.code), null, 'burned after 3 failures');
  const e = st.create(DUMMY);
  st.redeem('ZZZZZZZZ'); st.redeem('garbage');
  assert.deepEqual(st.redeem(e.code), DUMMY, '2 failures do not burn');
  ok('store: expiry, one-time, replace, burn after 3 failures, 0600, no plaintext');
}
{
  let t = 0; const L = createLimiter({ max: 5, windowMs: 1000, now: () => t });
  for (let i = 0; i < 5; i++) { assert(!L.blocked('a')); L.note('a'); }
  assert(L.blocked('a')); assert(!L.blocked('b'));
  t = 1001; assert(!L.blocked('a'));
  ok('limiter');
}
{
  const H = { host: '127.0.0.1:18787' };
  assert(isLocalCreate({ remoteAddress: '127.0.0.1', headers: H }));
  assert(isLocalCreate({ remoteAddress: '::1', headers: { host: 'localhost:18787' } }));
  assert(!isLocalCreate({ remoteAddress: '100.64.1.2', headers: { ...H, 'x-forwarded-for': '127.0.0.1' } }), 'spoofed XFF from non-local socket');
  assert(!isLocalCreate({ remoteAddress: '192.168.1.5', headers: H }), 'non-local socket');
  assert(!isLocalCreate({ remoteAddress: '127.0.0.1', headers: { ...H, 'x-forwarded-for': '203.0.113.9' } }), 'funnel XFF');
  assert(!isLocalCreate({ remoteAddress: '127.0.0.1', headers: { ...H, 'tailscale-funnel-request': '?1' } }), 'funnel marker');
  assert(!isLocalCreate({ remoteAddress: '127.0.0.1', headers: { host: 'dummy-mac.example.ts.net:10000' } }), 'funnel Host');
  assert(!isLocalCreate({ remoteAddress: '127.0.0.1', headers: { ...H, origin: 'https://evil.example' } }), 'browser Origin');
  ok('isLocalCreate');
}

// ---------- integration: throwaway proxy ----------
const port = 40000 + Math.floor(Math.random() * 20000);
const dir = path.join(tmp, 'conf'); fs.mkdirSync(dir);
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ publicUrl: DUMMY.p, pagesUrl: 'https://jcafazzo.github.io/spoolshelf/', proxy: { listenHost: '127.0.0.1', listenPort: port, splashPort: 1 } }));
fs.writeFileSync(path.join(dir, 'proxy-secret.txt'), DUMMY.k);
fs.writeFileSync(path.join(dir, 'exec-url.txt'), DUMMY.s);
let logs = '';
const proc = spawn(process.execPath, [path.join(ROOT, 'proxy/proxy.mjs')], { env: { ...process.env, SPOOLSHELF_DIR: dir, SPOOLSHELF_SECRET_FILE: path.join(dir, 'proxy-secret.txt') } });
proc.stdout.on('data', d => logs += d); proc.stderr.on('data', d => logs += d);
const cleanup = () => { try { proc.kill(); } catch {} fs.rmSync(tmp, { recursive: true, force: true }); };
process.on('exit', cleanup);

function req(method, p, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...headers } }, res => {
      let s = ''; res.on('data', c => s += c); res.on('end', () => { let j = null; try { j = JSON.parse(s); } catch {} resolve({ status: res.statusCode, headers: res.headers, text: s, json: j }); });
    });
    r.on('error', reject); r.end(data || undefined);
  });
}
for (let i = 0; ; i++) { try { await req('GET', '/nope'); break; } catch { if (i > 50) throw new Error('proxy did not start:\n' + logs); await new Promise(r => setTimeout(r, 100)); } }

const ORIGIN = 'https://jcafazzo.github.io';
const fwd = ip => ({ 'X-Forwarded-For': ip, Origin: ORIGIN });   // what the phone looks like through Funnel
const create = () => req('POST', '/pair/create', { body: {} });

try {
  // existing routes unchanged
  assert.equal((await req('GET', '/health')).status, 401);
  assert.equal((await req('GET', '/health', { headers: { Authorization: 'Bearer ' + DUMMY.k } })).status, 200);
  assert.equal((await req('POST', '/v1/chat/completions', { body: {} })).status, 401);
  assert.equal((await req('GET', '/pair')).status, 404);
  ok('existing routes still authenticated');

  const pre = await req('OPTIONS', '/pair', { headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
  assert.equal(pre.status, 204); assert.equal(pre.headers['access-control-allow-origin'], ORIGIN);
  assert.match(pre.headers['access-control-allow-headers'], /Content-Type/i);
  ok('CORS preflight for /pair');

  // localhost-only create
  for (const h of [{ 'X-Forwarded-For': '127.0.0.1' }, { 'X-Forwarded-For': '203.0.113.7' }, { 'Tailscale-Funnel-Request': '?1' }, { Host: 'dummy-mac.example.ts.net:10000' }, { Origin: ORIGIN }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    const r = await req('POST', '/pair/create', { body: {}, headers: h });
    assert.equal(r.status, 403, JSON.stringify(h)); assert(!r.json?.code);
  }
  ok('create refused via forwarded / funnel / browser requests');

  let r = await create();
  assert.equal(r.status, 200); assert.equal(r.json.ok, true);
  assert.match(r.json.code, new RegExp(`^[${ALPHABET}]{4}-[${ALPHABET}]{4}$`));
  const exp = new Date(r.json.expires_at).getTime();
  assert(Math.abs(exp - (Date.now() + 15 * 60 * 1000)) < 5000, 'expires in 15 min');
  assert(!leaks(r.text) && !r.text.includes(DUMMY.p), 'create reply has no setup fields');
  const pf = path.join(dir, 'pair-pending.json');
  assert.equal(fs.statSync(pf).mode & 0o777, 0o600);
  assert(!fs.readFileSync(pf, 'utf8').includes(r.json.code.replace('-', '')) && !leaks(fs.readFileSync(pf, 'utf8')));
  ok('create: format, expiry, 0600 hashed/encrypted file');
  const code1 = r.json.code;

  // generic errors
  const wrong = await req('POST', '/pair', { body: { code: 'ZZZZ-ZZZZ' }, headers: fwd('198.51.100.1') });
  assert.equal(wrong.status, 404); assert(!leaks(wrong.text));
  assert.equal(wrong.headers['access-control-allow-origin'], ORIGIN);

  r = await req('POST', '/pair', { body: { code: code1.toLowerCase() }, headers: fwd('198.51.100.2') });
  assert.equal(r.status, 200); assert.deepEqual(r.json.setup, DUMMY);
  assert.equal(r.headers['access-control-allow-origin'], ORIGIN);
  assert(!fs.existsSync(pf), 'burned after use');
  ok('redeem without Bearer returns {p,k,s}');

  const used = await req('POST', '/pair', { body: { code: code1 }, headers: fwd('198.51.100.3') });
  assert.equal(used.status, 404); assert.equal(used.text, wrong.text, 'used == unknown');
  const garbage = await req('POST', '/pair', { body: 'not json', headers: fwd('198.51.100.3') });
  assert.equal(garbage.status, 404); assert.equal(garbage.text, wrong.text);
  ok('one-time; unknown/used/garbage give the same body, no secrets');

  // burn after 3 failures (3 different clients so the per-client limit is not what stops it)
  r = await create(); const code2 = r.json.code;
  for (const ip of ['198.51.100.10', '198.51.100.11', '198.51.100.12']) assert.equal((await req('POST', '/pair', { body: { code: 'ZZZZ-ZZZZ' }, headers: fwd(ip) })).status, 404);
  const burned = await req('POST', '/pair', { body: { code: code2 }, headers: fwd('198.51.100.13') });
  assert.equal(burned.status, 404); assert.equal(burned.text, wrong.text);
  ok('burn after 3 failures');

  // per-client rate limit: 5 failures in 15 min, then 429 even with the right code
  const ip = '198.51.100.50';
  for (let i = 0; i < 5; i++) { r = await create(); assert.equal((await req('POST', '/pair', { body: { code: 'ZZZZ-ZZZZ' }, headers: fwd(ip) })).status, 404); }
  r = await create(); const code3 = r.json.code;
  const limited = await req('POST', '/pair', { body: { code: code3 }, headers: fwd(ip) });
  assert.equal(limited.status, 429); assert(!leaks(limited.text));
  // the spoofed first XFF hop does not change the client key (tunnel appends the real one last)
  assert.equal((await req('POST', '/pair', { body: { code: code3 }, headers: fwd('1.2.3.4, ' + ip) })).status, 429);
  r = await req('POST', '/pair', { body: { code: code3 }, headers: fwd('198.51.100.51') });
  assert.equal(r.status, 200, 'other client unaffected; the code survived the rate-limited tries');
  ok('rate limit per client');

  // CLI: prints a code, no setup fields; non-zero when the proxy is down
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts/pair-code.mjs')], { env: { ...process.env, SPOOLSHELF_PROXY_PORT: String(port) }, encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /Pairing code: [A-Z2-9]{4}-[A-Z2-9]{4}\nExpires: \d{1,2}:\d\d [AP]M America\/Toronto \(in 1[45] minutes\)/);
  assert(!leaks(cli.stdout + cli.stderr) && !(cli.stdout + cli.stderr).includes(DUMMY.p));
  const down = spawnSync(process.execPath, [path.join(ROOT, 'scripts/pair-code.mjs')], { env: { ...process.env, SPOOLSHELF_PROXY_PORT: '1' }, encoding: 'utf8' });
  assert.notEqual(down.status, 0); assert.match(down.stderr, /start\.sh/);
  ok('CLI');

  // log: events only, no codes, no setup fields
  await new Promise(r => setTimeout(r, 100));
  assert(/pair create/.test(logs) && /pair ok/.test(logs) && /pair fail/.test(logs), logs);
  assert(!leaks(logs) && !logs.includes(DUMMY.p) && !logs.includes(code1) && !logs.includes(code1.replace('-', '')), 'log is clean');
  ok('log has no codes or secrets');
} catch (e) { console.error(logs); throw e; }
console.log(`all ${n} pairing tests passed`);
process.exit(0);

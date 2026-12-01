// SpoolShelf auth proxy: a tiny gate in front of Splash (Inkling 2 Mini).
// Reachable from outside: POST /v1/chat/completions and GET /health (both need the
// shared secret), and POST /pair (no secret: redeems a one-time pairing code).
// POST /pair/create is loopback-only (the Mac's own CLI). Everything else is 404. No npm dependencies.
//
// Run with node@22:  /opt/homebrew/opt/node@22/bin/node proxy.mjs
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createStore, createLimiter, isLocalCreate, formatCode } from './pair.mjs';

const HOME = os.homedir();
const CONFIG_DIR = process.env.SPOOLSHELF_DIR || path.join(HOME, '.spoolshelf');
const SECRET_FILE = process.env.SPOOLSHELF_SECRET_FILE || path.join(CONFIG_DIR, 'proxy-secret.txt');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const EXEC_URL_FILE = path.join(CONFIG_DIR, 'exec-url.txt');
const PAIR_FILE = path.join(CONFIG_DIR, 'pair-pending.json');

const cfg = {
  listenHost: '127.0.0.1',
  listenPort: 18787,
  splashHost: '127.0.0.1',
  splashPort: 8000,
  model: 'unsloth/Inkling-2-Mini-GGUF:UD-Q4_K_M',
  allowedOrigins: ['https://jcafazzo.github.io'],
  maxBodyBytes: 8 * 1024 * 1024,
  maxTokensCap: 4000,
  upstreamTimeoutMs: 240000,
  warmupWaitMs: 90000, // Splash answers 503 while it (re)loads the model
  ...(fs.existsSync(CONFIG_FILE) ? JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')).proxy || {} : {}),
};

const secret = fs.readFileSync(SECRET_FILE, 'utf8').trim();
if (secret.length < 24) { console.error('secret too short'); process.exit(1); }
const secretHash = crypto.createHash('sha256').update(secret).digest();

const log = (...a) => console.log(new Date().toISOString(), ...a);

function authOk(req) {
  const h = req.headers['authorization'] || '';
  const m = /^Bearer (.+)$/.exec(h);
  if (!m) return false;
  const given = crypto.createHash('sha256').update(m[1].trim()).digest();
  return crypto.timingSafeEqual(given, secretHash);
}

// Failed-auth throttle (per client address as seen via the tunnel headers).
const fails = new Map();
function clientKey(req) {
  // the tunnel appends the real client address as the LAST entry; earlier entries are client-supplied
  return (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '?').split(',').pop().trim();
}
function throttled(key) {
  const now = Date.now();
  const arr = (fails.get(key) || []).filter(t => now - t < 60000);
  fails.set(key, arr);
  return arr.length >= 10;
}
function noteFail(key) { const a = fails.get(key) || []; a.push(Date.now()); fails.set(key, a); }

function corsHeaders(origin) {
  const h = { 'Vary': 'Origin' };
  if (origin && cfg.allowedOrigins.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    h['Access-Control-Allow-Methods'] = 'POST, GET, OPTIONS';
    h['Access-Control-Max-Age'] = '600';
  }
  return h;
}

function send(res, status, obj, extra = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', ...extra });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Accept only a vision request: text + data: URL images. Rebuild the body from
// an allowlist so callers cannot change model, streaming, tools, or fetch URLs.
function sanitize(body) {
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 4) throw new Error('bad messages');
  let images = 0;
  const messages = body.messages.map(m => {
    if (!['system', 'user'].includes(m.role)) throw new Error('bad role');
    if (typeof m.content === 'string') return { role: m.role, content: m.content.slice(0, 8000) };
    if (!Array.isArray(m.content)) throw new Error('bad content');
    return {
      role: m.role,
      content: m.content.map(p => {
        if (p.type === 'text') return { type: 'text', text: String(p.text).slice(0, 8000) };
        if (p.type === 'image_url') {
          const url = p.image_url && p.image_url.url;
          if (typeof url !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(url)) throw new Error('images must be data: URLs');
          if (++images > 2) throw new Error('too many images');
          return { type: 'image_url', image_url: { url } };
        }
        throw new Error('bad part');
      }),
    };
  });
  return {
    model: cfg.model,
    messages,
    stream: false,
    temperature: typeof body.temperature === 'number' ? Math.min(Math.max(body.temperature, 0), 1) : 0.1,
    max_tokens: Math.min(Math.max(parseInt(body.max_tokens, 10) || 2500, 512), cfg.maxTokensCap),
    reasoning_effort: ['minimal', 'low'].includes(body.reasoning_effort) ? body.reasoning_effort : 'low',
  };
}

function callSplash(payload) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(payload));
    const r = http.request({ host: cfg.splashHost, port: cfg.splashPort, method: 'POST', path: '/v1/chat/completions',
      headers: { 'Content-Type': 'application/json', 'Content-Length': data.length }, timeout: cfg.upstreamTimeoutMs }, up => {
      const chunks = []; up.on('data', c => chunks.push(c));
      up.on('end', () => resolve({ status: up.statusCode, body: Buffer.concat(chunks) }));
    });
    r.on('timeout', () => r.destroy(Object.assign(new Error('upstream timeout'), { status: 504 })));
    r.on('error', reject);
    r.end(data);
  });
}

// Splash returns 503 while it loads the model; wait for it instead of failing.
async function callSplashWithWarmup(payload) {
  const deadline = Date.now() + cfg.warmupWaitMs;
  for (;;) {
    const out = await callSplash(payload);
    if (out.status !== 503 || Date.now() > deadline) return out;
    await new Promise(r => setTimeout(r, 2000));
  }
}

// ---------- pairing ----------
const pairStore = createStore({ file: PAIR_FILE });
const pairFails = createLimiter({ max: 5, windowMs: 15 * 60 * 1000 });
const PAIR_FAIL = { error: 'invalid or expired code' }; // same for unknown / expired / used / wrong

// Same {p, k, s} as scripts/make-setup-qr.sh, read fresh from ~/.spoolshelf at create time.
function setupPayload() {
  const conf = fs.existsSync(CONFIG_FILE) ? JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) : {};
  if (!conf.publicUrl) throw Object.assign(new Error('publicUrl missing from config.json'), { status: 500 });
  const out = { p: conf.publicUrl, k: secret };
  let s = '';
  try { s = fs.readFileSync(EXEC_URL_FILE, 'utf8').trim(); } catch {}
  if (!s && conf.sheetUrl) s = String(conf.sheetUrl).trim();
  if (s) out.s = s;
  return out;
}

async function handlePair(req, res, url, cors, key) {
  if (url.pathname === '/pair/create') {
    if (!isLocalCreate({ remoteAddress: req.socket.remoteAddress, headers: req.headers })) {
      log('pair create refused', key);
      return send(res, 403, { error: 'forbidden' });
    }
    await readBody(req, 4096);
    const payload = setupPayload();
    const { code, expires_at } = pairStore.create(payload);
    log('pair create', 'expires', expires_at, payload.s ? '(with sheet)' : '(no sheet)');
    return send(res, 200, { ok: true, code: formatCode(code), expires_at });
  }
  // POST /pair: public, no Bearer.
  if (pairFails.blocked(key)) return send(res, 429, { error: 'too many tries, wait 15 minutes' }, cors);
  let code = '';
  try { code = String(JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}').code || ''); } catch {}
  const setup = pairStore.redeem(code);
  if (!setup) { pairFails.note(key); noteFail(key); log('pair fail', key); return send(res, 404, PAIR_FAIL, cors); }
  log('pair ok', key);
  return send(res, 200, { ok: true, setup }, cors);
}

let inflight = 0;
const MAX_INFLIGHT = 2;

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  const cors = corsHeaders(origin);
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'OPTIONS') { res.writeHead(cors['Access-Control-Allow-Origin'] ? 204 : 403, cors); return res.end(); }
    if (origin && !cors['Access-Control-Allow-Origin']) return send(res, 403, { error: 'origin not allowed' });

    const key = clientKey(req);
    if (throttled(key)) return send(res, 429, { error: 'too many failed attempts, wait a minute' }, cors);

    if (req.method === 'POST' && (url.pathname === '/pair' || url.pathname === '/pair/create')) return await handlePair(req, res, url, cors, key);

    const isHealth = req.method === 'GET' && url.pathname === '/health';
    const isChat = req.method === 'POST' && url.pathname === '/v1/chat/completions';
    if (!isHealth && !isChat) return send(res, 404, { error: 'not found' }, cors);

    if (!authOk(req)) { noteFail(key); log('auth fail', key, req.method, url.pathname); return send(res, 401, { error: 'unauthorized' }, cors); }

    if (isHealth) {
      let ready = 'unknown';
      try {
        ready = await new Promise(resolve => http.get({ host: cfg.splashHost, port: cfg.splashPort, path: '/ready', timeout: 3000 }, r => {
          let s = ''; r.on('data', c => s += c); r.on('end', () => { try { resolve(JSON.parse(s).status); } catch { resolve('unknown'); } });
        }).on('error', () => resolve('down')).on('timeout', function () { this.destroy(); resolve('down'); }));
      } catch { ready = 'down'; }
      return send(res, 200, { ok: true, splash: ready, model: cfg.model }, cors);
    }

    if (inflight >= MAX_INFLIGHT) return send(res, 429, { error: 'busy, try again in a few seconds' }, cors);
    inflight++;
    try {
      const raw = await readBody(req, cfg.maxBodyBytes);
      let payload; try { payload = sanitize(JSON.parse(raw.toString('utf8'))); } catch (e) { return send(res, 400, { error: 'bad request: ' + e.message }, cors); }
      const t0 = Date.now();
      const out = await callSplashWithWarmup(payload);
      log('chat', out.status, `${Date.now() - t0}ms`, `${Math.round(raw.length / 1024)}KB in`);
      res.writeHead(out.status, { 'Content-Type': 'application/json', 'Content-Length': out.body.length, 'Cache-Control': 'no-store', ...cors });
      return res.end(out.body);
    } finally { inflight--; }
  } catch (e) {
    log('error', e.message);
    if (!res.headersSent) send(res, e.status || 502, { error: e.message || 'proxy error' }, cors);
  }
});
server.requestTimeout = 0;
server.headersTimeout = 20000;
server.listen(cfg.listenPort, cfg.listenHost, () => log(`spoolshelf proxy on http://${cfg.listenHost}:${cfg.listenPort} -> splash ${cfg.splashHost}:${cfg.splashPort}; origins: ${cfg.allowedOrigins.join(', ')}`));

// SpoolShelf pairing codes: a short one-time code that hands the phone the same
// {p, k, s} the setup QR carries. Pure helpers + a tiny file-backed store, no deps.
//
// The outstanding code is never stored in the clear: the file holds a random salt,
// a verifier (HMAC under a scrypt key derived from the code) and the payload
// encrypted with AES-256-GCM under that same key. The file is mode 0600.
import fs from 'node:fs';
import crypto from 'node:crypto';

// 31 symbols: digits 2-9 and A-Z without I, L, O (no 0/O/1/I/L confusion).
export const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LEN = 8;
export const TTL_MS = 15 * 60 * 1000;
export const MAX_CODE_FAILS = 3;

export function genCode(len = CODE_LEN) {
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return s;
}
export const formatCode = c => c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
// Upper-case and drop spaces/dashes. Anything outside the alphabet makes it invalid.
export function normalizeCode(input) {
  const c = String(input ?? '').toUpperCase().replace(/[\s-]+/g, '');
  if (c.length !== CODE_LEN) return null;
  for (const ch of c) if (!ALPHABET.includes(ch)) return null;
  return c;
}

const kdf = (code, salt) => crypto.scryptSync(code, salt, 32, { N: 16384, r: 8, p: 1 });
const verifier = key => crypto.createHmac('sha256', key).update('spoolshelf-pair-verify').digest();

// Single outstanding code, persisted to `file` (0600). All operations are synchronous,
// so a check-then-burn can't interleave with another redeem.
export function createStore({ file, ttlMs = TTL_MS, maxFails = MAX_CODE_FAILS, now = () => Date.now() }) {
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  const burn = () => { try { fs.unlinkSync(file); } catch {} };
  const write = rec => {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, file);
  };
  return {
    // Replaces any earlier code.
    create(payload) {
      const code = genCode();
      const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
      const key = kdf(code, salt);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(JSON.stringify(payload), 'utf8'), c.final()]);
      const expires = now() + ttlMs;
      write({ v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'),
        ct: ct.toString('base64'), verify: verifier(key).toString('base64'), expires, fails: 0 });
      return { code, expires_at: new Date(expires).toISOString() };
    },
    // Returns the payload once, or null (unknown / expired / used / wrong). Burns on success,
    // on expiry, and after `maxFails` wrong guesses against the current code.
    redeem(input) {
      const rec = read();
      if (!rec) return null;
      if (now() > rec.expires) { burn(); return null; }
      const code = normalizeCode(input);
      let ok = false, key = null;
      if (code) {
        key = kdf(code, Buffer.from(rec.salt, 'base64'));
        const want = Buffer.from(rec.verify, 'base64'), got = verifier(key);
        ok = want.length === got.length && crypto.timingSafeEqual(want, got);
      }
      if (!ok) {
        rec.fails = (rec.fails || 0) + 1;
        if (rec.fails >= maxFails) burn(); else write(rec);
        return null;
      }
      burn();
      try {
        const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(rec.iv, 'base64'));
        d.setAuthTag(Buffer.from(rec.tag, 'base64'));
        return JSON.parse(Buffer.concat([d.update(Buffer.from(rec.ct, 'base64')), d.final()]).toString('utf8'));
      } catch { return null; }
    },
    pending: () => !!read(),
    burn,
  };
}

// Sliding-window counter per client key.
export function createLimiter({ max, windowMs, now = () => Date.now() }) {
  const m = new Map();
  const live = k => { const t = now(); const a = (m.get(k) || []).filter(x => t - x < windowMs); if (a.length) m.set(k, a); else m.delete(k); return a; };
  return { blocked: k => live(k).length >= max, note: k => { const a = live(k); a.push(now()); m.set(k, a); } };
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
// Headers any reverse proxy / Tailscale Serve/Funnel adds. Funnel traffic reaches us from
// 127.0.0.1 (tailscaled), so the socket address alone is not enough: we also refuse any
// forwarding header, a non-loopback Host (Funnel keeps the ts.net Host), and any browser
// request (Origin / Sec-Fetch-Site) so a web page on the Mac can't mint codes either.
const FORWARD_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'x-real-ip',
  'tailscale-funnel-request', 'tailscale-user-login', 'tailscale-user-name', 'tailscale-headers-info', 'origin', 'sec-fetch-site'];
export function isLocalCreate({ remoteAddress, headers }) {
  if (!LOOPBACK.has(String(remoteAddress || ''))) return false;
  for (const h of FORWARD_HEADERS) if (headers[h] !== undefined) return false;
  const host = String(headers.host || '').toLowerCase().replace(/:\d+$/, '');
  return ['127.0.0.1', 'localhost', '[::1]'].includes(host);
}

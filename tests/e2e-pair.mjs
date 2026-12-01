// "Pair with code" end to end on the Mac: headless Chrome + the real page + a throwaway proxy
// with DUMMY p/k/s on a high port (never the real ~/.spoolshelf, never the live Sheet).
// The page is served with PAIR_DEFAULT_URL rewritten to the throwaway proxy.
//   node tests/e2e-pair.mjs
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const sleep = ms => new Promise(r => setTimeout(r, ms)); let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-pair-e2e-'));
const PPORT = 40000 + Math.floor(Math.random() * 10000), SPORT = PPORT + 10000, CPORT = 9336;
const PAGE = `http://127.0.0.1:${SPORT}`;
const DUMMY = { p: 'https://dummy-mac.example.ts.net:10000', k: 'DUMMYSECRET_' + 'y'.repeat(40), s: 'https://script.google.com/macros/s/DUMMYEXEC/exec' }; // intercepted in Chrome, never sent

// throwaway proxy (allows the local page origin as well)
const dir = path.join(tmp, 'conf'); fs.mkdirSync(dir);
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ publicUrl: DUMMY.p, proxy: { listenHost: '127.0.0.1', listenPort: PPORT, splashPort: 1, allowedOrigins: ['https://jcafazzo.github.io', PAGE] } }));
fs.writeFileSync(path.join(dir, 'proxy-secret.txt'), DUMMY.k); fs.writeFileSync(path.join(dir, 'exec-url.txt'), DUMMY.s);
const proxy = spawn(process.execPath, [path.join(ROOT, 'proxy/proxy.mjs')], { env: { ...process.env, SPOOLSHELF_DIR: dir, SPOOLSHELF_SECRET_FILE: path.join(dir, 'proxy-secret.txt') }, stdio: 'ignore' });

// static page server
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = path.join(ROOT, decodeURIComponent(u.pathname).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (e, b) => {
    if (e) { res.writeHead(404); return res.end(); }
    if (p.endsWith('index.html')) b = Buffer.from(b.toString().replace(/const PAIR_DEFAULT_URL = '[^']*'/, `const PAIR_DEFAULT_URL = 'http://127.0.0.1:${PPORT}'`));
    res.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.json') ? 'application/json' : 'text/html', 'Cache-Control': 'no-store' }); res.end(b);
  });
});
await new Promise(r => srv.listen(SPORT, '127.0.0.1', r));

const prof = path.join(tmp, 'chrome');
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${CPORT}`, `--user-data-dir=${prof}`, '--no-first-run', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
const cleanup = () => { try { chrome.kill(); } catch {} try { proxy.kill(); } catch {} srv.close(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} };
let targets; for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${CPORT}/json`)).json(); if (targets.find(t => t.type === 'page')) break; } catch {} await sleep(300); }
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map(); const errors = [];
// Any request to Google is answered locally with an empty mock Sheet (the live Sheet is never called).
const MOCK = Buffer.from(JSON.stringify({ ok: true, version: 4, schema_ok: true, rows: [], products: [], offers: [], usage: [], weighings: [], settings: { default_low_g: 100 }, bot_token_set: true })).toString('base64');
ws.onmessage = m => { const j = JSON.parse(m.data); if (j.method === 'Fetch.requestPaused') cdp('Fetch.fulfillRequest', { requestId: j.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' }], body: MOCK }); if (j.id && pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } if (j.method === 'Runtime.exceptionThrown') errors.push(j.params.exceptionDetails.exception?.description || j.params.exceptionDetails.text); };
const cdp = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => { const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error('page error: ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text)); return r.result.result.value; };
const waitFor = async (expr, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ev(expr)) return true; } catch {} await sleep(150); } return false; };
await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Fetch.enable', { patterns: [{ urlPattern: '*google*' }] });
const shot = async name => { if (process.env.SHOTS) { const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from(s.result.data, 'base64')); } };
const HOOK = `window.__toasts=[];const __t=window.toast;window.toast=(m,...a)=>{window.__toasts.push(m);return __t(m,...a)};window.__confirms=0;window.confirm=()=>{window.__confirms++;return true};true`;
const typeCode = c => ev(`(()=>{const e=document.querySelector('#pcCode');e.value=${JSON.stringify(c)};e.dispatchEvent(new Event('input',{bubbles:true}));return e.value})()`);
const mkCode = () => { const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/pair-code.mjs')], { env: { ...process.env, SPOOLSHELF_PROXY_PORT: String(PPORT) }, encoding: 'utf8' }); return (/Pairing code: (\S+)/.exec(r.stdout) || [])[1]; };
const overflow = () => ev('document.documentElement.scrollWidth - innerWidth');
const smallTargets = () => ev(`[...document.querySelectorAll('#sheet[open] button, #sheet[open] input, #vSettings:not([hidden]) .pairCard button')].filter(e=>e.offsetParent&&e.getBoundingClientRect().height<44).map(e=>e.id||e.textContent).join(',')`);

try {
  for (const w of [390, 820]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: w === 390 ? 844 : 1180, deviceScaleFactor: 2, mobile: true });
    await cdp('Page.navigate', { url: PAGE + '/index.html' }); await sleep(300);
    await ev('localStorage.clear();localStorage.setItem("ss4.view",JSON.stringify("Settings"));true');
    await ev('window.__old=1;true'); await cdp('Page.navigate', { url: PAGE + '/index.html' });
    await waitFor('!window.__old && document.readyState==="complete" && !!document.querySelector("#sPair")'); await ev(HOOK);
    check(`${w}: first-visit toast offers Pair with code`, await waitFor(`[...document.querySelectorAll('.toast button')].some(b=>b.textContent==='Pair with code')`, 3000));
    check(`${w}: Settings has Pair with code`, await ev('!document.querySelector("#vSettings").hidden && document.querySelector("#sPair").offsetHeight>=44'));
    check(`${w}: no horizontal scroll (Settings)`, (await overflow()) <= 0, String(await overflow()));
    await ev('document.querySelector("#sPair").click();true');
    check(`${w}: pair sheet opens`, await waitFor('document.querySelector("#sheet").open && !!document.querySelector("#pcCode")'));
    check(`${w}: code field attrs`, await ev(`(()=>{const e=document.querySelector('#pcCode');return e.getAttribute('autocapitalize')==='characters'&&e.getAttribute('autocomplete')==='one-time-code'&&e.getAttribute('autocorrect')==='off'&&e.inputMode==='text'})()`));
    check(`${w}: formats as XXXX-XXXX`, (await typeCode('ab3k t9rq0o1il')) === 'AB3K-T9RQ');
    check(`${w}: 44px targets in sheet`, (await smallTargets()) === '', await smallTargets());
    check(`${w}: no horizontal scroll (sheet)`, (await overflow()) <= 0);
    await shot(`pair-${w}`);
    await ev('document.querySelector("#sheet").close();true');
  }

  // wrong code -> generic error, nothing saved
  await ev('document.querySelector("#sPair").click();true'); await waitFor('!!document.querySelector("#pcCode")');
  mkCode(); await typeCode('ZZZZZZZZ'); await ev('document.querySelector("#pcGo").click();true');
  check('wrong code: clear error', await waitFor(`/wrong, expired, or already used/.test(document.querySelector('#pcErr').textContent)`), await ev(`document.querySelector('#pcErr').textContent`));
  check('wrong code: nothing saved', await ev('!localStorage.getItem("spoolshelf.v2")'));

  // right code -> saved like #setup=, success toast, no secret in toast/DOM outside the settings fields
  const code = mkCode(); check('CLI made a code', !!code);
  await typeCode(code); await ev('document.querySelector("#pcGo").click();true');
  check('paired: sheet closes', await waitFor('!document.querySelector("#sheet").open'));
  const saved = await ev('JSON.parse(localStorage.getItem("spoolshelf.v2")||"{}")');
  check('paired: cfg saved {proxy,key,sheet}', saved.proxy === DUMMY.p && saved.key === DUMMY.k && saved.sheet === DUMMY.s);
  check('paired: success toast', await waitFor(`window.__toasts.includes('Paired. This phone is connected.')`), JSON.stringify(await ev('window.__toasts')));
  check('paired: no confirm on a fresh device', (await ev('window.__confirms')) === 0);
  check('paired: settings fields filled', await ev(`document.querySelector('#sKey').value===${JSON.stringify(DUMMY.k)}`));
  check('paired: secret not in toasts or page text', await ev(`!window.__toasts.join(' ').includes('DUMMYSECRET') && !document.body.innerText.includes('DUMMYSECRET') && !document.body.innerText.includes('DUMMYEXEC')`));

  // reuse -> generic error; already set up -> confirm
  await ev('document.querySelector("#sPair").click();true'); await waitFor('!!document.querySelector("#pcCode")');
  await typeCode(code); await ev('document.querySelector("#pcGo").click();true');
  check('re-used code: error', await waitFor(`/already used/.test(document.querySelector('#pcErr').textContent)`));
  check('already set up: asks to confirm', (await ev('window.__confirms')) === 1);

  // Mac unreachable
  proxy.kill(); await sleep(300);
  await typeCode('ABCDEFGH'); await ev('document.querySelector("#pcGo").click();true');
  check('proxy down: clear error', await waitFor(`/Can't reach your Mac/.test(document.querySelector('#pcErr').textContent)`));
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally { cleanup(); }
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);

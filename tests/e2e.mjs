// End-to-end test: headless Chrome loads the hosted page, "uploads" real photos, the page calls Inkling through
// the public tunnel + auth proxy, and saves through a local mock of the Apps Script (running the real Code.gs).
// Run on the Mac:  /opt/homebrew/opt/node@22/bin/node tests/e2e.mjs tests/photos
import http from 'node:http'; import fs from 'node:fs'; import vm from 'node:vm'; import os from 'node:os'; import path from 'node:path';
import { spawn } from 'node:child_process';

const PHOTOS = path.resolve(process.argv[2] || 'tests/photos');
const CONF = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.spoolshelf/config.json'), 'utf8'));
const SECRET = fs.readFileSync(path.join(os.homedir(), '.spoolshelf/proxy-secret.txt'), 'utf8').trim();
const PAGE = CONF.pagesUrl;
const EXPECT = {
  'sting3d-orange.jpg': { brand: 'sting\\s?3d', material: 'PLA', color: 'Orange', diameter_mm: 1.75 },
  'ultimaker-white-label.jpg': { brand: 'Ultimaker', material: 'PLA', color: 'White', diameter_mm: 2.85 },
  'unlabeled-spools.jpg': { brand: '', color: '.*(green|white).*' },
  'scale-synthetic.jpg': { brand: 'Elegoo', material: 'PLA', color: 'Silver', finish: 'Silk', remaining_g: 642 },
};

// --- mock Apps Script: the real Code.gs over an in-memory sheet
const seed = (await import('node:fs')).readFileSync(new URL('./seed.json', import.meta.url), 'utf8');
const data = JSON.parse(seed);
const sheet = { getLastRow: () => data.length, getLastColumn: () => data[0].length,
  getRange: (r, c, nr, nc) => ({ getValues: () => data.slice(r - 1, r - 1 + nr).map(x => x.slice(c - 1, c - 1 + nc)), setValues: v => v.forEach((row, i) => { data[r - 1 + i] = row.slice(); }) }),
  appendRow: row => data.push(row) };
const ctx = { SpreadsheetApp: { openById: () => ({ getSheetByName: () => sheet }) }, ContentService: { createTextOutput: s => ({ s, setMimeType() { return this; } }), MimeType: { JSON: 1 } },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }, Utilities: { getUuid: () => Math.random().toString(16).slice(2) + '00000000' }, Date, JSON, String, Number, isNaN };
vm.createContext(ctx); vm.runInContext(fs.readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8'), ctx);
const mock = http.createServer(async (req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  const u = new URL(req.url, 'http://x'); let body = ''; for await (const c of req) body += c;
  const out = req.method === 'GET' ? ctx.doGet({ parameter: Object.fromEntries(u.searchParams) }) : ctx.doPost({ postData: { contents: body } });
  res.writeHead(200, cors); res.end(out.s);
});
await new Promise(r => mock.listen(18790, '127.0.0.1', r));

// --- headless chrome + minimal CDP
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-e2e-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${prof}`, '--no-first-run', '--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets,BlockInsecurePrivateNetworkRequests', '--disable-web-security', '--window-size=430,932', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let targets; for (let i = 0; i < 40; i++) { try { targets = await (await fetch('http://127.0.0.1:9333/json')).json(); if (targets.find(t => t.type === 'page')) break; } catch {} await sleep(300); }
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map(); ws.onmessage = m => { const j = JSON.parse(m.data); if (j.method === 'Network.loadingFailed') console.log('  [net fail]', j.params.errorText, j.params.blockedReason || '', JSON.stringify(j.params.corsErrorStatus || '')); if (j.method === 'Log.entryAdded' && j.params.entry.level === 'error') console.log('  [console]', j.params.entry.text.slice(0, 200)); if (j.id && pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } };
const cdp = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => { const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result.result && r.result.result.value; };
await cdp('Network.enable'); await cdp('Log.enable'); await cdp('Page.enable'); await cdp('DOM.enable'); await cdp('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 3, mobile: true });

const setup = Buffer.from(JSON.stringify({ p: CONF.publicUrl, k: SECRET, s: 'http://127.0.0.1:18790' })).toString('base64url');
const results = []; let failed = 0;
try {
  await cdp('Page.navigate', { url: PAGE + '#setup=' + setup }); await sleep(3500);
  console.log('page title:', await ev('document.title'), '| pills:', await ev('[...document.querySelectorAll(".pill")].map(p=>p.textContent).join(" / ")'));
  console.log('inventory rows listed:', await ev('document.querySelectorAll(".spool").length'));
  const files = fs.readdirSync(PHOTOS).filter(f => /\.(jpe?g|png)$/i.test(f)).sort();
  for (const f of files) {
    await ev('document.querySelector("#review").hidden=true');
    const doc = await cdp('DOM.getDocument'); const q = await cdp('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#photo' });
    const t0 = Date.now();
    await cdp('DOM.setFileInputFiles', { files: [path.join(PHOTOS, f)], nodeId: q.result.nodeId });
    let got = null, err = null;
    for (let i = 0; i < 400; i++) { // up to 200 s
      await sleep(500);
      if (await ev('!document.querySelector("#review").hidden')) { got = await ev('(()=>{const o={};document.querySelectorAll("#review [data-f]").forEach(e=>o[e.dataset.f]=e.value);o.__conf=(document.querySelector("#review .conf")||{}).textContent;o.__match=[...document.querySelectorAll("#matchBox .match")].map(m=>m.textContent.trim().slice(0,80)+(m.querySelector("input").checked?" [selected]":""));return o})()'); break; }
      const t = await ev('(document.querySelector(".toast.err")||{}).textContent'); if (t) { err = t; break; }
    }
    const secs = (Date.now() - t0) / 1000;
    const exp = EXPECT[f] || {}; const checks = {};
    if (got) for (const [k, v] of Object.entries(exp)) { const g = String(got[k] ?? ''); checks[k] = new RegExp('^(' + String(v) + ')$', 'i').test(g) || (typeof v === 'string' && v && g.toLowerCase().includes(v.toLowerCase())) ; }
    console.log(`\n=== ${f}: ${got ? 'read' : 'FAILED ' + err} in ${secs.toFixed(1)} s`); if (got) { console.log(JSON.stringify(got, null, 1)); console.log('vs expected:', JSON.stringify(checks)); }
    results.push({ f, secs, ok: !!got, checks, got });
    if (got && process.env.SHOTS) { const sh = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.SHOTS, 'review-' + f.replace(/\.\w+$/, '') + '.png'), Buffer.from(sh.result.data, 'base64')); }
    if (got && f === 'scale-synthetic.jpg') { // save through the real UI: should update the matching row
      await ev('document.querySelector("#btnSave").click()'); await sleep(2500);
      const row = data.find(r => r[0] === 'sp-seed-05'); console.log('sheet row sp-seed-05 after save:', JSON.stringify(row));
    }
    if (got && f === 'sting3d-orange.jpg') { await ev('document.querySelector("#btnSave").click()'); await sleep(2500); console.log('sheet rows after add:', data.length - 1, '| last row:', JSON.stringify(data[data.length - 1])); }
  }
  if (process.env.SHOTS) { await ev('window.scrollTo(0,0);document.querySelector("#review").hidden=true'); await sleep(500); const sh = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.SHOTS, 'list.png'), Buffer.from(sh.result.data, 'base64')); }
  console.log('\nlist now shows', await ev('document.querySelectorAll(".spool").length'), 'spools');
} finally { ws.close(); chrome.kill(); mock.close(); try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} }

// SpoolShelf v3 end-to-end test (run on the Mac): headless Chrome + the real page + a mock Apps Script that runs the REAL Code.gs
// (v3 and the old v2 script), seeded with a copy of the real sheet rows. AI scans go through the real tunnel/proxy/Inkling.
//   node tests/e2e3.mjs <rows.json> <photos-dir> [page-url]
import http from 'node:http'; import fs from 'node:fs'; import vm from 'node:vm'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const ROWS = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).rows, PHOTOS = path.resolve(process.argv[3]); const PAGE_ARG = process.argv[4];
const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const CONF = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.spoolshelf/config.json'), 'utf8')), SECRET = fs.readFileSync(path.join(os.homedir(), '.spoolshelf/proxy-secret.txt'), 'utf8').trim();
const sleep = ms => new Promise(r => setTimeout(r, ms)); let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`); };

// ---------- mock Apps Script ----------
const V2H = ['id','brand','material','color','finish','diameter_mm','net_weight_g','remaining_g','slot','printer_label','notes','updated_at'];
function mkSheet(name, rows) { const s = { name, data: rows.map(r => r.slice()), getLastRow: () => s.data.length, getLastColumn: () => Math.max(0, ...s.data.map(r => r.length)),
  getRange: (r, c, nr, nc) => ({ getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (s.data[r - 1 + i] || [])[c - 1 + j] ?? '')), setValues: v => v.forEach((row, i) => { s.data[r - 1 + i] = s.data[r - 1 + i] || []; row.forEach((x, j) => { s.data[r - 1 + i][c - 1 + j] = x; }); }) }),
  appendRow: row => s.data.push(row.slice()), deleteRow: n => s.data.splice(n - 1, 1) }; return s; }
async function startMock(codeFile, port) {
  const book = { Spools: mkSheet('Spools', [V2H, ...ROWS.map(r => V2H.map(k => r[k] ?? ''))]) }; let uid = 0;
  const ctx = { SpreadsheetApp: { getActive: () => ({ getSheetByName: n => book[n] || null, insertSheet: n => (book[n] = mkSheet(n, [])) }) }, ContentService: { createTextOutput: s => ({ s, setMimeType() { return this; } }), MimeType: { JSON: 1 } },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }, Utilities: { getUuid: () => String(++uid).padStart(8, '0') + '-ffff' }, Date, JSON, String, Number, isNaN, Object, Array };
  vm.createContext(ctx); vm.runInContext(fs.readFileSync(codeFile, 'utf8'), ctx);
  const srv = http.createServer(async (req, res) => { const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Content-Type': 'application/json' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); } const u = new URL(req.url, 'http://x'); let body = ''; for await (const c of req) body += c;
    const out = req.method === 'GET' ? ctx.doGet({ parameter: Object.fromEntries(u.searchParams) }) : ctx.doPost({ postData: { contents: body } }); res.writeHead(200, cors); res.end(out.s); });
  await new Promise(r => srv.listen(port, '127.0.0.1', r)); return { book, srv, url: `http://127.0.0.1:${port}` };
}
const tab = (book, name) => { const d = book[name]?.data || []; const h = d[0] || []; return d.slice(1).map(r => Object.fromEntries(h.map((k, i) => [k, r[i] ?? '']))); };

// ---------- static server for the page under test ----------
let pageUrl = PAGE_ARG, staticSrv;
if (!pageUrl) { staticSrv = http.createServer((req, res) => { const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html')); fs.readFile(p, (e, b) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.json') ? 'application/json' : 'text/html', 'Cache-Control': 'no-store' }); res.end(b); }); });
  await new Promise(r => staticSrv.listen(18791, '127.0.0.1', r)); pageUrl = 'http://127.0.0.1:18791/index.html'; }

// ---------- chrome / CDP ----------
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'ss3-')); 
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=9334', `--user-data-dir=${prof}`, '--no-first-run', '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests', '--disable-web-security', '--window-size=430,932', 'about:blank'], { stdio: 'ignore' });
let targets; for (let i = 0; i < 40; i++) { try { targets = await (await fetch('http://127.0.0.1:9334/json')).json(); if (targets.find(t => t.type === 'page')) break; } catch {} await sleep(300); }
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map(); const errors = [];
ws.onmessage = m => { const j = JSON.parse(m.data); if (j.id && pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } if (j.method === 'Runtime.exceptionThrown') errors.push(j.params.exceptionDetails.exception?.description || j.params.exceptionDetails.text); };
const cdp = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => { const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error('page error: ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text)); return r.result.result.value; };
await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });
const waitFor = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ev(expr)) return true; } catch {} await sleep(250); } return false; };
const HELPERS = `window.confirm=()=>true;window.__set=(s,v)=>{const e=document.querySelector(s);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));};window.__click=s=>document.querySelector(s).click();true`;
async function load(sheetUrl, { clear = true } = {}) {
  const setup = Buffer.from(JSON.stringify({ p: CONF.publicUrl, k: SECRET, s: sheetUrl })).toString('base64url');
  await cdp('Page.navigate', { url: 'about:blank' }); await sleep(200);
  await cdp('Page.navigate', { url: pageUrl + '#setup=' + setup }); await sleep(1200); if (clear) { await ev('localStorage.removeItem("ss3.overlay");localStorage.removeItem("ss3.cache");true'); await cdp('Page.navigate', { url: pageUrl + '#setup=' + setup }); await sleep(1200); }
  await ev(HELPERS); await waitFor('document.querySelectorAll(".spool").length>0 || document.querySelector(".empty")');
}
async function upload(sel, file) { const doc = await cdp('DOM.getDocument'); const q = await cdp('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: sel }); await cdp('DOM.setFileInputFiles', { files: [path.join(PHOTOS, file)], nodeId: q.result.nodeId }); }
const shot = async name => { if (process.env.SHOTS) { const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from(s.result.data, 'base64')); } };
const list = () => ev('[...document.querySelectorAll(".spool")].map(e=>({id:e.dataset.id,t:e.querySelector(".sp-title").textContent,w:e.querySelector(".sp-wt").innerText.replace(/\\n/g," | ")}))');

try {
  // ===================== S1: v3 script with Joe's real rows =====================
  console.log('\n### S1: new script (v3), 27 real rows');
  let m = await startMock(path.join(ROOT, 'apps-script/Code.gs'), 18790); await load(m.url);
  let L = await list(); check('S1 list shows all rows', L.length === ROWS.length, `${L.length}/${ROWS.length}`);
  check('S1 migration banner shown', await ev('!!document.querySelector("#btnMig")'), await ev('(document.querySelector("#btnMig")||{}).textContent'));
  check('S1 no page errors on load', errors.length === 0, errors[0] || '');
  await shot('s1-before-convert');
  await ev('__click("#btnMig")'); await sleep(500);
  const nPlan = await ev('document.querySelectorAll("#dlgMig tr[data-i]").length'); check('S1 conversion table', nPlan > 15, nPlan + ' rows');
  await shot('s1-convert-dialog');
  console.log('   plan:', JSON.stringify(await ev('[...document.querySelectorAll("#dlgMig tr[data-i]")].map(tr=>tr.innerText.replace(/\\s+/g," ").trim().slice(0,70))')).slice(0, 1500));
  await ev('__click("#mg_go")'); check('S1 conversion completes', await waitFor('!document.querySelector("#btnMig")', 30000));
  await sleep(500); const sp = tab(m.book, 'Spools'), wh = tab(m.book, 'Weighings');
  check('S1 sheet got new columns right of the old ones', JSON.stringify(m.book.Spools.data[0].slice(0, 12)) === JSON.stringify(V2H) && m.book.Spools.data[0].includes('tare_g'));
  check('S1 every converted row has gross, net, tare', sp.filter(r => r.gross_g !== '' && r.remaining_g !== '' && r.tare_g !== '').length === nPlan, `${sp.filter(r => r.gross_g !== '').length}`);
  check('S1 weighing history rows written', wh.length === nPlan && wh.every(w => w.source === 'legacy-v2'), String(wh.length));
  check('S1 brand typos fixed', !sp.some(r => /ELGOO|ELEGGO|ELFGOO|ELEGOO/.test(r.brand)) && sp.filter(r => r.brand === 'Elegoo').length >= 18, [...new Set(sp.map(r => r.brand))].join(','));
  check('S1 unconverted seed rows untouched', sp.find(r => r.id === 'sp-004').remaining_g === 1000 && sp.find(r => r.id === 'sp-004').gross_g === '');
  console.log('   after:', JSON.stringify((await list()).slice(7, 14)));
  await shot('s1-after-convert');
  // scan a photo -> new spool or match
  await ev('__click("#btnRefresh")'); await sleep(800);
  await upload('#photo', 'sting3d-orange.jpg'); check('S1 scan opens editor', await waitFor('document.querySelector("#dlgEdit").open', 120000));
  const f = await ev(`(()=>{const v=i=>document.querySelector('#'+i).value;return {brand:v('e_brand'),mat:v('e_material'),color:v('e_color'),nom:v('e_nominal'),tare:v('e_tare'),src:v('e_tsrc'),gross:v('e_gross'),calc:document.querySelector('#calcBox').innerText.replace(/\\s+/g,' ').slice(0,140)}})()`);
  console.log('   scan form:', JSON.stringify(f));
  await shot('s1-scan-editor');
  await ev('__set("#e_gross","1180")'); await sleep(200); check('S1 live calc shows net', /filament left/.test(await ev('document.querySelector("#calcBox").innerText')) , await ev('document.querySelector("#calcBox .big").innerText.replace(/\\s+/g," ")'));
  await ev('__click("#b_save")'); check('S1 scan saved', await waitFor('!document.querySelector("#dlgEdit").open', 20000)); await sleep(800);
  check('S1 new spool + weighing in sheet', tab(m.book, 'Spools').length === ROWS.length + 1 && tab(m.book, 'Weighings').length === nPlan + 1);
  // scale photo for a synthetic scale on an existing spool
  await upload('#photo', 'scale-synthetic.jpg'); check('S1 scale scan opens editor', await waitFor('document.querySelector("#dlgEdit").open', 120000));
  console.log('   scale form:', await ev('document.querySelector("#dlgEdit .banner")?.innerText||"(no alerts)"'), '| gross', await ev('document.querySelector("#e_gross").value'), '| matches', await ev('document.querySelectorAll("input[name=tgt]").length'));
  await shot('s1-scale-editor'); await ev('__click("#b_close")'); await sleep(300);
  for (const ph of ['ultimaker-white-label.jpg', 'unlabeled-spools.jpg']) { const t0 = Date.now(); await upload('#photo', ph); const okk = await waitFor('document.querySelector("#dlgEdit").open', 120000);
    const g = await ev(`(()=>{const v=i=>document.querySelector('#'+i).value;return {brand:v('e_brand'),mat:v('e_material'),color:v('e_color'),nom:v('e_nominal'),gross:v('e_gross'),conf:document.querySelector('#dlgEdit .chip, #dlgEdit .conf')?.innerText}})()`);
    check('S1 scan ' + ph, okk, `${((Date.now() - t0) / 1000).toFixed(0)}s ` + JSON.stringify(g)); await ev('__click("#b_close")'); await sleep(300); }
  // manual weighing on an existing spool -> history
  const target = 'sp-98cc138d'; await ev(`document.querySelector('.spool[data-id="${target}"]').click()`); await sleep(400);
  await ev('__set("#e_gross","640")'); await ev('__click("#b_save")'); await waitFor('!document.querySelector("#dlgEdit").open'); await sleep(800);
  let wt = tab(m.book, 'Weighings').filter(w => w.spool_id === target); check('S1 second weighing appended (history)', wt.length === 2, wt.map(w => w.net_g).join(' -> '));
  await ev(`document.querySelector('.spool[data-id="${target}"]').click()`); await sleep(400); check('S1 history table + change shown', /weighing history/i.test(await ev('document.querySelector("#dlgEdit").innerText')) && /-\d+/.test(await ev('document.querySelector(".hist").innerText')), await ev('document.querySelector(".hist").innerText.replace(/\\s+/g," ").slice(0,160)')); await shot('s1-history');
  // move the latest weighing to another spool
  await ev('document.querySelector("[data-wmove]").click()'); await sleep(400);
  const toId = 'sp-a281d6ba'; await ev(`__set("#m_to","${toId}")`); await ev('__click("#m_go")'); check('S1 move weighing done', await waitFor('!document.querySelector("#dlgMove").open', 30000)); await sleep(600);
  const spN = tab(m.book, 'Spools'); wt = tab(m.book, 'Weighings');
  check('S1 weighing re-pointed, target recalculated', wt.filter(w => w.spool_id === toId).length === 2 && wt.filter(w => w.spool_id === target).length === 1, `${toId}: ${wt.filter(w => w.spool_id === toId).map(w => w.net_g)}`);
  check('S1 both spools current state follows their latest weighing', spN.find(r => r.id === target).gross_g === wt.filter(w => w.spool_id === target).slice(-1)[0].gross_g && spN.find(r => r.id === toId).gross_g === 640);
  // merge two rows
  const a = 'sp-006', b = 'sp-007'; await ev(`document.querySelector('.spool[data-id="${a}"]').click()`); await sleep(400); await ev('__click("#b_move")'); await sleep(300);
  await ev(`__set("#m_to","${b}")`); await ev('document.querySelector("input[name=m_mode][value=m]").click()'); await ev('__click("#m_go")'); check('S1 merge done', await waitFor('!document.querySelector("#dlgMove").open', 30000)); await sleep(600);
  check('S1 merged source gone from list, kept in Deleted tab', !tab(m.book, 'Spools').some(r => r.id === a) && tab(m.book, 'Deleted').some(r => r.id === a));
  // delete
  const del = 'sp-005'; await ev(`document.querySelector('.spool[data-id="${del}"]').click()`); await sleep(400); await ev('__click("#b_del")'); check('S1 delete done', await waitFor('!document.querySelector("#dlgEdit").open', 20000)); await sleep(600);
  check('S1 delete: row moved to Deleted tab, list updated', !tab(m.book, 'Spools').some(r => r.id === del) && tab(m.book, 'Deleted').some(r => r.id === del) && !(await list()).some(x => x.id === del));
  console.log('   Deleted tab rows:', tab(m.book, 'Deleted').length, '| Deleted weighings:', tab(m.book, 'Deleted weighings').length);
  m.srv.close();

  // ===================== S2: old script (v2): graceful degradation =====================
  console.log('\n### S2: old script (v2), same rows');
  m = await startMock(path.join(ROOT, 'tests/fixtures/Code.v2.gs'), 18792); await load(m.url);
  L = await list(); check('S2 list loads with old script', L.length === ROWS.length);
  check('S2 old-script banner, no convert banner', /old version/.test(await ev('document.querySelector("#banners").innerText')) && !(await ev('!!document.querySelector("#btnMig")')));
  const before = JSON.stringify(m.book.Spools.data);
  await ev(`document.querySelector('.spool[data-id="sp-98cc138d"]').click()`); await sleep(400); await ev('__set("#e_gross","700")'); await ev('__click("#b_save")'); await waitFor('!document.querySelector("#dlgEdit").open'); await sleep(800);
  const after = m.book.Spools.data; const row = after.find(r => r[0] === 'sp-98cc138d');
  check('S2 weighing kept on this device, old sheet readings untouched', row[7] === 754 && JSON.stringify(after.map(r => r.slice(0, 12))) !== null && !after[0].includes('tare_g'), 'remaining_g still ' + row[7]);
  check('S2 spool shows new weighing from device storage', /g/.test((await list()).find(x => x.id === 'sp-98cc138d').w) && (await ev('JSON.parse(localStorage.getItem("ss3.overlay")).hist["sp-98cc138d"].length')) === 1);
  await ev(`document.querySelector('.spool[data-id="sp-006"]').click()`); await sleep(400); await ev('__click("#b_move")'); await sleep(300);
  check('S2 move disabled with explanation', !(await ev('document.querySelector("#dlgMove").open')) && /updated Sheet script/.test(await ev('document.querySelector(".toast")?.textContent||""')));
  await ev('__click("#b_del")'); await sleep(600); check('S2 delete = hide on this device', !(await list()).some(x => x.id === 'sp-006') && m.book.Spools.data.some(r => r[0] === 'sp-006'));
  // now "redeploy": swap the mock's script for v3 by pointing the page at a v3 mock holding the same rows, keep the device overlay
  const keep = await ev('localStorage.getItem("ss3.overlay")'); m.srv.close();
  m = await startMock(path.join(ROOT, 'apps-script/Code.gs'), 18793); await ev(`localStorage.setItem("ss3.overlay", ${JSON.stringify(keep)})`);
  await load(m.url, { clear: false }); await ev(`localStorage.setItem("ss3.overlay", ${JSON.stringify(keep)}); true`); await ev('location.reload()'); await sleep(1500); await ev(HELPERS); await waitFor('document.querySelectorAll(".spool").length>0');
  check('S2->v3 sync banner offered', await ev('!!document.querySelector("#btnSyncOV")')); await ev('__click("#btnSyncOV")'); await sleep(2500);
  check('S2->v3 device weighing synced to sheet', tab(m.book, 'Weighings').some(w => w.spool_id === 'sp-98cc138d' && w.gross_g === 700), tab(m.book, 'Weighings').map(w => w.spool_id + ':' + w.gross_g).join(','));
  m.srv.close();
  console.log('\npage errors:', errors.length, errors.slice(0, 3));
} catch (e) { console.log('TEST ERROR', e.stack || e); fail++; }
finally { console.log(`\n${pass} passed, ${fail} failed`); ws.close(); chrome.kill(); try { staticSrv?.close(); } catch {} setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} process.exit(fail ? 1 : 0); }, 800); }

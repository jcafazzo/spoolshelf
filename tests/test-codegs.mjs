import fs from 'node:fs'; import vm from 'node:vm'; import assert from 'node:assert';
const code = fs.readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
// --- tiny spreadsheet mock with several tabs; starts as Joe's v2 sheet (12 columns)
const V2 = ['id','brand','material','color','finish','diameter_mm','net_weight_g','remaining_g','slot','printer_label','notes','updated_at'];
function mkSheet(name, rows) { const s = { name, data: rows.map(r => r.slice()),
  getLastRow: () => s.data.length, getLastColumn: () => Math.max(0, ...s.data.map(r => r.length)),
  getRange: (r, c, nr, nc) => ({ getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (s.data[r - 1 + i] || [])[c - 1 + j] ?? '')),
    setValues: v => v.forEach((row, i) => { s.data[r - 1 + i] = s.data[r - 1 + i] || []; row.forEach((x, j) => { s.data[r - 1 + i][c - 1 + j] = x; }); }) }),
  appendRow: row => s.data.push(row.slice()), deleteRow: n => s.data.splice(n - 1, 1) }; return s; }
const book = { Spools: mkSheet('Spools', [V2, ['sp-1','Elegoo','PLA','Red','Silk',1.75,1000,'','CANVAS 4','Elegoo PLA Red Copper','keep me','x'], ['sp-2','','PLA','Blue','',1.75,250,325,'','','','2026-11-29T02:00:00Z']]) };
let uid = 0; const props = { BOT_TOKEN: null }; // test-only token, set below; the real one lives in Script properties
const ctx = { SpreadsheetApp: { getActive: () => ({ getSheetByName: n => book[n] || null, insertSheet: n => (book[n] = mkSheet(n, [])) }) },
  ContentService: { createTextOutput: s => ({ s, setMimeType() { return this; } }), MimeType: { JSON: 1 } },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k === 'BOT_TOKEN' ? props.BOT_TOKEN : null) }) }, Utilities: { getUuid: () => String(++uid).padStart(8, '0') + '-ffff' }, Date, JSON, String, Number, isNaN, Object, Array };
vm.createContext(ctx); vm.runInContext(code, ctx);
const get = p => JSON.parse(ctx.doGet({ parameter: p }).s), post = o => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(o) } }).s);

// v2-shaped reads keep working, version advertised
assert.equal(get({ action: 'ping' }).version, 4);
let r = get({}); assert(r.ok && r.rows.length === 2 && r.rows[0].notes === 'keep me'); assert(!('_row' in r.rows[0]));
// migrate adds columns on the right, keeps old data
r = post({ action: 'migrate' }); assert(r.ok && r.added.includes('tare_g'));
assert.deepEqual(book.Spools.data[0].slice(0, 12), V2); assert.equal(book.Spools.data[1][10], 'keep me'); assert(book.Weighings);
assert.equal(post({ action: 'migrate' }).added.length, 0); // idempotent
// upsert add + update keeps untouched fields
r = post({ action: 'upsert', spool: { brand: 'Prusament', material: 'PETG', color: 'Orange', diameter_mm: '1.75', net_weight_g: '1000', tare_g: '193', tare_source: 'table' } }); assert(r.ok && r.mode === 'added'); const newId = r.id;
r = post({ action: 'upsert', spool: { id: 'sp-1', tare_g: 154, spool_type: 'cardboard' } }); assert(r.mode === 'updated');
let rows = get({}).rows; const sp1 = rows.find(x => x.id === 'sp-1'); assert.equal(sp1.tare_g, 154); assert.equal(sp1.slot, 'CANVAS 4'); assert.equal(sp1.notes, 'keep me');
// weigh: history row + spool state
r = post({ action: 'weigh', spool_id: 'sp-1', weighing: { gross_g: 1100, tare_g: 154, packaging_g: 0, net_g: 946, pct: 94.6, metres: 317.2, source: 'manual' }, spool: { gross_g: 1100, remaining_g: 946, remaining_pct: 94.6, remaining_m: 317.2, last_weighed_at: '2026-11-29T03:00:00Z' } });
assert(r.ok && r.weighing_id.startsWith('w-')); assert.equal(get({ action: 'weighings', spool_id: 'sp-1' }).weighings.length, 1);
post({ action: 'weigh', spool_id: 'sp-2', weighing: { gross_g: 325, tare_g: 60, net_g: 265, source: 'scale-photo' }, spool: { remaining_g: 265 } });
assert.equal(post({ action: 'weigh', spool_id: 'nope', weighing: { gross_g: 1 } }).ok, false);
// move: weighing + fill empty + merge (delete source)
const w2 = get({ action: 'weighings', spool_id: 'sp-2' }).weighings[0].id;
r = post({ action: 'reassign_weighing', weighing_id: w2, to_id: 'sp-1', patch: { tare_g: 154, net_g: 171 } }); assert(r.ok);
assert.equal(get({ action: 'weighings', spool_id: 'sp-1' }).weighings.length, 2); assert.equal(get({ action: 'weighings', spool_id: 'sp-2' }).weighings.length, 0);
r = post({ action: 'move', from_id: 'sp-2', to_id: 'sp-1', fields: ['remaining_g'], fill_empty: true, weighings: 'all', delete_from: true }); assert(r.ok && r.deleted_from);
rows = get({}).rows; assert(!rows.find(x => x.id === 'sp-2')); assert.equal(rows.find(x => x.id === 'sp-1').remaining_g, 265); assert.equal(rows.find(x => x.id === 'sp-1').notes, 'keep me');
assert.equal(book.Deleted.data.length, 2); assert.equal(book.Deleted.data[1][0], 'sp-2'); assert(book.Deleted.data[0].includes('deleted_at'));
assert.equal(post({ action: 'move', from_id: 'sp-1', to_id: 'sp-1' }).ok, false);
// delete: moves spool + weighings to trash
r = post({ action: 'delete', id: 'sp-1' }); assert(r.ok && r.weighings === 2); rows = get({}).rows; assert.equal(rows.length, 1); assert.equal(rows[0].id, newId);
assert.equal(get({ action: 'weighings' }).weighings.length, 0); assert.equal(book['Deleted weighings'].data.length, 3);
assert.equal(post({ action: 'delete', id: 'sp-1' }).ok, false);
// batch + bad input
r = post({ action: 'batch', ops: [{ action: 'upsert', spool: { id: newId, notes: 'batched' } }, { action: 'bogus' }] }); assert(r.ok && r.results[0].ok && !r.results[1].ok);
assert.equal(ctx.doPost({ postData: { contents: '{bad' } }).s.includes('"ok":false'), true);
console.log('Code.gs v3 regression tests passed (on v4 script)');
await import('./test-codegs-v4.mjs').then(m => m.run({ ctx, book, get, post, props }));

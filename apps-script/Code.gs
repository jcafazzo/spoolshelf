/**
 * SpoolShelf v3 - Google Apps Script web app (bound to the SpoolShelf spreadsheet).
 *
 * Tabs: "Spools" (one row per spool), "Weighings" (history), "Deleted" and "Deleted weighings" (a trash can).
 * Deploy / update: Deploy > Manage deployments > pencil > Version: New version > Deploy (keeps the /exec URL).
 * The /exec URL is the only credential: treat it like a password.
 *
 * Backwards compatible with v2: the first 12 columns are unchanged, new columns are appended on the right.
 */
var SHEET_ID = ''; // empty = the spreadsheet this script is bound to
var VERSION = 3;
var TAB = 'Spools', TAB_W = 'Weighings', TAB_D = 'Deleted', TAB_DW = 'Deleted weighings';
var COLUMNS = ['id', 'brand', 'material', 'color', 'finish', 'diameter_mm', 'net_weight_g',
               'remaining_g', 'slot', 'printer_label', 'notes', 'updated_at',
               // v3 (appended, never reordered)
               'tare_g', 'tare_source', 'spool_type', 'packaging_g', 'gross_g', 'remaining_pct',
               'remaining_m', 'last_weighed_at', 'density', 'migrated_v3'];
var W_COLUMNS = ['id', 'spool_id', 'ts', 'gross_g', 'tare_g', 'packaging_g', 'net_g', 'pct', 'metres', 'source', 'note'];
var NUMERIC = { diameter_mm: 1, net_weight_g: 1, remaining_g: 1, tare_g: 1, packaging_g: 1, gross_g: 1,
                remaining_pct: 1, remaining_m: 1, density: 1 };
var W_NUMERIC = { gross_g: 1, tare_g: 1, packaging_g: 1, net_g: 1, pct: 1, metres: 1 };
var NO_COPY = { id: 1, updated_at: 1, migrated_v3: 1 };

function ss_() { return SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActive(); }
function json_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
function nowIso_() { return new Date().toISOString(); }

function tab_(name, cols, create) {
  var ss = ss_(), sh = ss.getSheetByName(name);
  if (!sh) { if (!create) return null; sh = ss.insertSheet(name); }
  if (create && sh.getLastRow() === 0) sh.getRange(1, 1, 1, cols.length).setValues([cols]);
  return sh;
}
function headers_(sh) { return sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String); }

/** Add any missing columns to the right of the existing header. Existing columns and rows are never touched. */
function ensureSchema_() {
  var sp = tab_(TAB, COLUMNS, true), h = headers_(sp), added = [];
  COLUMNS.forEach(function (c) { if (h.indexOf(c) < 0) { sp.getRange(1, h.length + 1, 1, 1).setValues([[c]]); h.push(c); added.push(c); } });
  var w = tab_(TAB_W, W_COLUMNS, true), wh = headers_(w);
  W_COLUMNS.forEach(function (c) { if (wh.indexOf(c) < 0) { w.getRange(1, wh.length + 1, 1, 1).setValues([[c]]); wh.push(c); added.push('Weighings.' + c); } });
  return added;
}

function readAll_(sh) {
  if (!sh) return [];
  var h = headers_(sh), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  var vals = sh.getRange(2, 1, n, h.length).getValues();
  return vals.map(function (r, i) {
    var o = { _row: i + 2 };
    h.forEach(function (k, j) { o[k] = r[j] instanceof Date ? r[j].toISOString() : r[j]; });
    return o;
  }).filter(function (o) { return o.id !== '' && o.id !== null; });
}
function strip_(o) { var c = {}; for (var k in o) if (k !== '_row') c[k] = o[k]; return c; }

function clean_(obj, cols, numeric) {
  var out = {};
  cols.forEach(function (k) {
    if (!(k in obj)) return;
    var v = obj[k];
    if (v === null || v === undefined) v = '';
    if (numeric[k]) { v = (v === '' ? '' : Number(v)); if (v !== '' && isNaN(v)) v = ''; }
    else v = String(v).slice(0, 1000);
    out[k] = v;
  });
  return out;
}

function findById_(sh, id) {
  var rows = readAll_(sh);
  for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === String(id)) return rows[i];
  return null;
}
function writeRow_(sh, rowNum, patch) {
  var h = headers_(sh), cur = sh.getRange(rowNum, 1, 1, h.length).getValues()[0];
  h.forEach(function (k, j) { if (k in patch) cur[j] = patch[k]; });
  sh.getRange(rowNum, 1, 1, h.length).setValues([cur]);
}
function appendObj_(sh, obj) { var h = headers_(sh); sh.appendRow(h.map(function (k) { return k in obj ? obj[k] : ''; })); }
function uid_(p) { return p + Utilities.getUuid().replace(/-/g, '').slice(0, 8); }

function upsert_(spool) {
  var sh = tab_(TAB, COLUMNS, true), s = clean_(spool, COLUMNS, NUMERIC);
  s.updated_at = nowIso_();
  var target = s.id ? findById_(sh, s.id) : null;
  if (target) { writeRow_(sh, target._row, s); return { mode: 'updated', id: s.id }; }
  if (!s.id) s.id = uid_('sp-');
  appendObj_(sh, s);
  return { mode: 'added', id: s.id };
}

function addWeighing_(w) {
  var sh = tab_(TAB_W, W_COLUMNS, true), o = clean_(w, W_COLUMNS, W_NUMERIC);
  if (!o.id) o.id = uid_('w-');
  if (!o.ts) o.ts = nowIso_();
  appendObj_(sh, o);
  return o.id;
}

/** Move rows (objects with _row) of a tab into its trash tab, then delete them from the source. */
function trash_(srcName, srcCols, dstName, rows) {
  if (!rows.length) return;
  var src = tab_(srcName, srcCols, true), dst = tab_(dstName, srcCols.concat(['deleted_at']), true), when = nowIso_();
  var dh = headers_(dst);
  if (dh.indexOf('deleted_at') < 0) { dst.getRange(1, dh.length + 1, 1, 1).setValues([['deleted_at']]); }
  rows.forEach(function (r) { var c = strip_(r); c.deleted_at = when; appendObj_(dst, c); });
  rows.map(function (r) { return r._row; }).sort(function (a, b) { return b - a; }).forEach(function (n) { src.deleteRow(n); });
}

function weighingsOf_(spoolId) {
  return readAll_(tab_(TAB_W, W_COLUMNS, false)).filter(function (w) { return String(w.spool_id) === String(spoolId); });
}

function op_(req) {
  var a = req.action;
  if (a === 'migrate') { return { added: ensureSchema_(), version: VERSION }; }
  if (a === 'upsert') {
    if (!req.spool) throw new Error('spool required');
    ensureSchema_();
    return upsert_(req.spool);
  }
  if (a === 'weigh') {
    if (!req.spool_id || !req.weighing) throw new Error('spool_id and weighing required');
    ensureSchema_();
    var sp = tab_(TAB, COLUMNS, true);
    if (!findById_(sp, req.spool_id)) throw new Error('unknown spool ' + req.spool_id);
    var w = req.weighing; w.spool_id = req.spool_id;
    var wid = addWeighing_(w);
    var patch = req.spool || {}; patch.id = req.spool_id;
    upsert_(patch);
    return { id: req.spool_id, weighing_id: wid };
  }
  if (a === 'delete') {
    ensureSchema_();
    var sh = tab_(TAB, COLUMNS, true), row = findById_(sh, req.id);
    if (!row) throw new Error('unknown spool ' + req.id);
    var ws = weighingsOf_(req.id);
    trash_(TAB_W, W_COLUMNS, TAB_DW, ws);
    trash_(TAB, COLUMNS, TAB_D, [row]);
    return { deleted: req.id, weighings: ws.length };
  }
  if (a === 'move') {
    ensureSchema_();
    var sh2 = tab_(TAB, COLUMNS, true), src = findById_(sh2, req.from_id), dst = findById_(sh2, req.to_id);
    if (!src || !dst) throw new Error('unknown spool');
    if (String(req.from_id) === String(req.to_id)) throw new Error('same spool');
    var patch2 = {}, moved = [];
    var fields = req.fields || [];
    fields.forEach(function (k) { if (COLUMNS.indexOf(k) >= 0 && !NO_COPY[k]) { patch2[k] = src[k]; moved.push(k); } });
    if (req.fill_empty) COLUMNS.forEach(function (k) {
      if (NO_COPY[k] || k in patch2) return;
      if ((dst[k] === '' || dst[k] === null) && src[k] !== '' && src[k] !== null) { patch2[k] = src[k]; moved.push(k); }
    });
    patch2.updated_at = nowIso_();
    writeRow_(sh2, dst._row, patch2);
    var wcount = 0;
    if (req.weighings) {
      var wsh = tab_(TAB_W, W_COLUMNS, true);
      readAll_(wsh).forEach(function (w) {
        var pick = String(w.spool_id) === String(req.from_id) && (req.weighings === 'all' || (req.weighings.indexOf && req.weighings.indexOf(w.id) >= 0));
        if (pick) { writeRow_(wsh, w._row, { spool_id: req.to_id }); wcount++; }
      });
    }
    var clear = {}; (req.clear_from || []).forEach(function (k) { if (COLUMNS.indexOf(k) >= 0 && !NO_COPY[k]) clear[k] = ''; });
    if (req.delete_from) {
      var left = weighingsOf_(req.from_id); trash_(TAB_W, W_COLUMNS, TAB_DW, left);
      trash_(TAB, COLUMNS, TAB_D, [findById_(sh2, req.from_id)]);
    } else if (Object.keys(clear).length) { clear.updated_at = nowIso_(); writeRow_(sh2, findById_(sh2, req.from_id)._row, clear); }
    return { to_id: req.to_id, moved_fields: moved, moved_weighings: wcount, deleted_from: !!req.delete_from };
  }
  if (a === 'reassign_weighing') {
    var wsh2 = tab_(TAB_W, W_COLUMNS, true), wrow = findById_(wsh2, req.weighing_id);
    if (!wrow) throw new Error('unknown weighing');
    if (!findById_(tab_(TAB, COLUMNS, true), req.to_id)) throw new Error('unknown spool');
    var wp = clean_(req.patch || {}, W_COLUMNS, W_NUMERIC); wp.spool_id = req.to_id; delete wp.id;
    writeRow_(wsh2, wrow._row, wp);
    return { weighing_id: req.weighing_id, to_id: req.to_id };
  }
  throw new Error('unknown action ' + a);
}

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) || 'list';
    if (action === 'ping') return json_({ ok: true, version: VERSION });
    if (action === 'list') {
      var sh = tab_(TAB, COLUMNS, false);
      return json_({ ok: true, version: VERSION, rows: readAll_(sh).map(strip_) });
    }
    if (action === 'weighings') {
      var all = readAll_(tab_(TAB_W, W_COLUMNS, false)).map(strip_), sid = e.parameter.spool_id;
      return json_({ ok: true, version: VERSION, weighings: sid ? all.filter(function (w) { return String(w.spool_id) === String(sid); }) : all });
    }
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) { return json_({ ok: false, error: String(err) }); }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    var req = JSON.parse(e.postData.contents);
    if (req.action === 'batch') {
      var results = (req.ops || []).slice(0, 200).map(function (o) { try { var r = op_(o); r.ok = true; return r; } catch (err) { return { ok: false, error: String(err) }; } });
      return json_({ ok: true, version: VERSION, results: results });
    }
    var out = op_(req); out.ok = true; out.version = VERSION;
    return json_(out);
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

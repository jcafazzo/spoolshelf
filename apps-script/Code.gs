/**
 * SpoolShelf - Google Apps Script web app.
 * Reads and writes the "Spools" tab of the SpoolShelf Inventory sheet.
 *
 * Deploy: Deploy > New deployment > Web app > Execute as: Me > Who has access: Anyone.
 * The /exec URL is the only credential: treat it like a password.
 */
var SHEET_ID = '1nGi1Aw1HCw1H5BUsLUpFQN5gxinin2LHGQbqEEfTMAw'; // used when the script is not bound to the sheet
var TAB = 'Spools';
var COLUMNS = ['id', 'brand', 'material', 'color', 'finish', 'diameter_mm', 'net_weight_g',
               'remaining_g', 'slot', 'printer_label', 'notes', 'updated_at'];
var NUMERIC = { diameter_mm: 1, net_weight_g: 1, remaining_g: 1 };

function getSheet_() {
  var ss = SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(TAB) || ss.insertSheet(TAB);
  if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]);
  return sh;
}

function headers_(sh) {
  return sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String);
}

function readAll_(sh) {
  var h = headers_(sh), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  var vals = sh.getRange(2, 1, n, h.length).getValues();
  return vals.map(function (r, i) {
    var o = { _row: i + 2 };
    h.forEach(function (k, j) { o[k] = r[j] instanceof Date ? r[j].toISOString() : r[j]; });
    return o;
  }).filter(function (o) { return o.id !== '' && o.id !== null; });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) || 'list';
    if (action === 'ping') return json_({ ok: true });
    if (action !== 'list') return json_({ ok: false, error: 'unknown action' });
    return json_({ ok: true, rows: readAll_(getSheet_()) });
  } catch (err) { return json_({ ok: false, error: String(err) }); }
}

function clean_(spool) {
  var out = {};
  COLUMNS.forEach(function (k) {
    if (!(k in spool)) return;
    var v = spool[k];
    if (v === null || v === undefined) v = '';
    if (NUMERIC[k]) { v = (v === '' ? '' : Number(v)); if (v !== '' && isNaN(v)) v = ''; }
    else v = String(v).slice(0, 500);
    out[k] = v;
  });
  return out;
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var req = JSON.parse(e.postData.contents);
    var sh = getSheet_(), h = headers_(sh);
    if (req.action !== 'upsert' || !req.spool) return json_({ ok: false, error: 'unknown action' });
    var s = clean_(req.spool), now = new Date().toISOString();
    s.updated_at = now;
    var rows = readAll_(sh), target = null;
    if (s.id) rows.forEach(function (r) { if (String(r.id) === String(s.id)) target = r; });
    var mode;
    if (target) {
      mode = 'updated';
      // Only overwrite the fields the page sent; keep the rest of the row.
      var cur = sh.getRange(target._row, 1, 1, h.length).getValues()[0];
      h.forEach(function (k, j) { if (k in s) cur[j] = s[k]; });
      sh.getRange(target._row, 1, 1, h.length).setValues([cur]);
      return json_({ ok: true, mode: mode, id: s.id });
    }
    mode = 'added';
    if (!s.id) s.id = 'sp-' + Utilities.getUuid().slice(0, 8);
    var row = h.map(function (k) { return k in s ? s[k] : ''; });
    sh.appendRow(row);
    return json_({ ok: true, mode: mode, id: s.id });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

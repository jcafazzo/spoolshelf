/**
 * SpoolShelf v4 - Google Apps Script web app (bound to the SpoolShelf spreadsheet).
 *
 * Tabs: "Spools" (one row per spool), "Usage" (one row per print deduction / manual adjustment),
 * "Products" (things Joe buys), "Offers" (saved sellers + last-checked prices), "Settings",
 * "Weighings" (v3 history, read-only now), "Deleted" and "Deleted weighings" (a trash can).
 *
 * Deploy / update: Deploy > Manage deployments > pencil > Version: New version > Deploy (keeps the /exec URL).
 * The /exec URL is the phone's credential: treat it like a password.
 * The Fabrication bot's actions (`usage`, `prices`) also need a token that lives in
 * Project Settings > Script properties > BOT_TOKEN. Nothing secret is stored in this file or the Sheet.
 *
 * Backwards compatible: existing columns are never renamed or reordered; new columns go on the right,
 * matched by header name, and ensureSchema_() adds them (idempotent).
 */
var SHEET_ID = ''; // empty = the spreadsheet this script is bound to
var VERSION = 4;
var DEFAULT_LOW_G = 100;
var TAB = 'Spools', TAB_W = 'Weighings', TAB_D = 'Deleted', TAB_DW = 'Deleted weighings';
var TAB_U = 'Usage', TAB_P = 'Products', TAB_O = 'Offers', TAB_S = 'Settings';
var COLUMNS = ['id', 'brand', 'material', 'color', 'finish', 'diameter_mm', 'net_weight_g',
               'remaining_g', 'slot', 'printer_label', 'notes', 'updated_at',
               // v3 (appended, never reordered)
               'tare_g', 'tare_source', 'spool_type', 'packaging_g', 'gross_g', 'remaining_pct',
               'remaining_m', 'last_weighed_at', 'density', 'migrated_v3',
               // v4
               'tray', 'status', 'emptied_at', 'est_source', 'last_used_at', 'hex', 'product_key',
               'low_threshold_g', 'suspect_note', 'pre_empty_g', 'reorder'];
var W_COLUMNS = ['id', 'spool_id', 'ts', 'gross_g', 'tare_g', 'packaging_g', 'net_g', 'pct', 'metres', 'source', 'note'];
var U_COLUMNS = ['id', 'job_id', 'tray', 'spool_id', 'grams', 'grams_source', 'outcome', 'job_name', 'started_at', 'ended_at',
                 'slicer_tool', 'source', 'status', 'note',
                 'created_at', 'fraction', 'sliced_grams', 'printer_hex', 'printer_material', 'prev_spool_id'];
var P_COLUMNS = ['product_key', 'label', 'asin', 'url', 'pack_g', 'pack_qty', 'low_threshold_g', 'note', 'last_restocked_at',
                 'snooze_until', 'ordered_at', 'updated_at'];
var O_COLUMNS = ['product_key', 'seller_key', 'seller_label', 'url', 'asin', 'pack_g', 'pack_qty', 'currency', 'price', 'shipping',
                 'shipping_known', 'total', 'in_stock', 'checked_at', 'source', 'note', 'ok', 'error',
                 'error_at', 'shipping_note', 'cad_total', 'fx_to_cad'];
var S_COLUMNS = ['key', 'value', 'note'];
var NUMERIC = { diameter_mm: 1, net_weight_g: 1, remaining_g: 1, tare_g: 1, packaging_g: 1, gross_g: 1,
                remaining_pct: 1, remaining_m: 1, density: 1, tray: 1, low_threshold_g: 1, pre_empty_g: 1 };
var W_NUMERIC = { gross_g: 1, tare_g: 1, packaging_g: 1, net_g: 1, pct: 1, metres: 1 };
var U_NUMERIC = { tray: 1, grams: 1, fraction: 1, sliced_grams: 1 };
var P_NUMERIC = { pack_g: 1, pack_qty: 1, low_threshold_g: 1 };
var O_NUMERIC = { pack_g: 1, pack_qty: 1, price: 1, shipping: 1, total: 1, cad_total: 1, fx_to_cad: 1 };
var NO_COPY = { id: 1, updated_at: 1, migrated_v3: 1, tray: 1, status: 1, emptied_at: 1, pre_empty_g: 1, reorder: 1 };
var SETTINGS_DEFAULTS = [['default_low_g', DEFAULT_LOW_G, 'Low-stock threshold in grams when neither the spool nor its product sets one']];
var SETTABLE = { default_low_g: 1 };

function ss_() { return SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActive(); }
function json_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
function nowIso_() { return new Date().toISOString(); }
function round_(n, p) { var k = Math.pow(10, p || 0); return Math.round(n * k) / k; }
function numOr_(v, d) { if (v === '' || v === null || v === undefined) return d; var n = Number(v); return isNaN(n) ? d : n; }
function truthy_(v) { return v === true || /^(true|1|yes|y)$/i.test(String(v === null || v === undefined ? '' : v).trim()); }
function errMsg_(err) { return err && err.message ? String(err.message) : String(err); }

function tab_(name, cols, create) {
  var ss = ss_(), sh = ss.getSheetByName(name);
  if (!sh) { if (!create) return null; sh = ss.insertSheet(name); }
  if (create && sh.getLastRow() === 0) sh.getRange(1, 1, 1, cols.length).setValues([cols]);
  return sh;
}
function headers_(sh) { return sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String); }

function addMissing_(sh, cols, prefix, added) {
  var h = headers_(sh);
  cols.forEach(function (c) { if (h.indexOf(c) < 0) { sh.getRange(1, h.length + 1, 1, 1).setValues([[c]]); h.push(c); added.push(prefix + c); } });
}
/** Add any missing columns to the right of the existing headers and any missing tabs. Existing columns and rows are never touched. */
function ensureSchema_() {
  var added = [];
  addMissing_(tab_(TAB, COLUMNS, true), COLUMNS, '', added);
  addMissing_(tab_(TAB_W, W_COLUMNS, true), W_COLUMNS, 'Weighings.', added);
  addMissing_(tab_(TAB_U, U_COLUMNS, true), U_COLUMNS, 'Usage.', added);
  addMissing_(tab_(TAB_P, P_COLUMNS, true), P_COLUMNS, 'Products.', added);
  addMissing_(tab_(TAB_O, O_COLUMNS, true), O_COLUMNS, 'Offers.', added);
  var st = tab_(TAB_S, S_COLUMNS, true); addMissing_(st, S_COLUMNS, 'Settings.', added);
  var have = readAll_(st, 'key').map(function (r) { return String(r.key); });
  SETTINGS_DEFAULTS.forEach(function (d) { if (have.indexOf(d[0]) < 0) { appendObj_(st, { key: d[0], value: d[1], note: d[2] }); added.push('Settings.' + d[0]); } });
  return added;
}
function schemaOk_() {
  var sp = tab_(TAB, COLUMNS, false); if (!sp) return false;
  var h = headers_(sp); if (COLUMNS.some(function (c) { return h.indexOf(c) < 0; })) return false;
  return [TAB_U, TAB_P, TAB_O, TAB_S].every(function (n) { return !!tab_(n, [], false); });
}

function readAll_(sh, keyCol) {
  if (!sh) return [];
  var k = keyCol || 'id', h = headers_(sh), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  var vals = sh.getRange(2, 1, n, h.length).getValues();
  return vals.map(function (r, i) {
    var o = { _row: i + 2 };
    h.forEach(function (key, j) { if (key) o[key] = r[j] instanceof Date ? r[j].toISOString() : r[j]; });
    return o;
  }).filter(function (o) { return o[k] !== '' && o[k] !== null && o[k] !== undefined; });
}
function strip_(o) { var c = {}; for (var k in o) if (k !== '_row') c[k] = o[k]; return c; }

function clean_(obj, cols, numeric) {
  var out = {};
  cols.forEach(function (k) {
    if (!(k in obj)) return;
    var v = obj[k];
    if (v === null || v === undefined) v = '';
    if (numeric[k]) { v = (v === '' ? '' : Number(v)); if (v !== '' && isNaN(v)) v = ''; }
    else if (typeof v === 'boolean') v = v;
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

// ---------- spools: state helpers ----------
function isActive_(s) { var st = String(s.status || '').toLowerCase(); return st === '' || st === 'active'; }
/** '' (no tray) or an integer 0-3. Throws on anything else. */
function parseTray_(v) {
  if (v === '' || v === null || v === undefined) return '';
  var n = Number(v);
  if (isNaN(n) || n !== Math.floor(n) || n < 0 || n > 3) throw new Error('tray must be 0-3 or blank');
  return n;
}
function trayOf_(s) { try { return parseTray_(s.tray); } catch (e) { return ''; } }
function estKind_(s) {
  var src = String(s.est_source || '').toLowerCase();
  if (src) return src;
  if (s.last_weighed_at) return 'legacy-weigh';
  if (s.remaining_g === '' || s.remaining_g === null || s.remaining_g === undefined) return 'unknown';
  if (s.net_weight_g !== '' && Number(s.remaining_g) === Number(s.net_weight_g)) return 'unknown';
  return 'rough';
}
function metres_(g, s) {
  if (!(g > 0)) return 0;
  var d = numOr_(s.density, 0) || 1.24, dia = numOr_(s.diameter_mm, 0) || 1.75;
  return round_(g / (d * Math.PI * Math.pow(dia / 20, 2) * 100), 1);
}
function settings_() {
  var out = { default_low_g: DEFAULT_LOW_G };
  readAll_(tab_(TAB_S, S_COLUMNS, false), 'key').forEach(function (r) { out[String(r.key)] = r.value; });
  out.default_low_g = numOr_(out.default_low_g, DEFAULT_LOW_G) > 0 ? numOr_(out.default_low_g, DEFAULT_LOW_G) : DEFAULT_LOW_G;
  return out;
}
function findProduct_(key) {
  if (!key) return null;
  var rows = readAll_(tab_(TAB_P, P_COLUMNS, false), 'product_key');
  for (var i = 0; i < rows.length; i++) if (String(rows[i].product_key) === String(key)) return rows[i];
  return null;
}
/** Spool override, then the product's threshold, then Settings.default_low_g (100). */
function threshold_(s) {
  var own = numOr_(s.low_threshold_g, 0); if (own > 0) return own;
  var p = findProduct_(s.product_key), pg = p ? numOr_(p.low_threshold_g, 0) : 0; if (pg > 0) return pg;
  return settings_().default_low_g;
}
/** Add `delta` grams to a spool's estimate (negative = used). remaining_g may go negative: the history stays honest. */
function applyDelta_(sh, s, delta, opts) {
  opts = opts || {};
  var fresh = findById_(sh, s.id) || s;
  var cur = numOr_(fresh.remaining_g, numOr_(fresh.net_weight_g, 0)), g = round_(cur + delta, 2), net = numOr_(fresh.net_weight_g, 0);
  var patch = { remaining_g: g, remaining_pct: net > 0 ? round_(g / net * 100, 1) : '', remaining_m: metres_(g, fresh), updated_at: nowIso_() };
  if (opts.est_source) patch.est_source = (estKind_(fresh) === 'unknown' && opts.est_source === 'printed') ? 'unknown' : opts.est_source;
  if (opts.last_used_at) patch.last_used_at = opts.last_used_at;
  if (opts.hex && !fresh.hex && /^#[0-9a-f]{6}$/i.test(opts.hex)) patch.hex = opts.hex.toUpperCase();
  writeRow_(sh, fresh._row, patch);
  var thr = threshold_(fresh);
  return { remaining_g: g, threshold_g: thr, low: g <= thr, below_zero: g < 0 };
}
/** Exclusive tray assignment: putting a spool in a tray moves the previous occupant back to the shelf. */
function assignTray_(id, tray) {
  var sh = tab_(TAB, COLUMNS, true), t = parseTray_(tray), s = findById_(sh, id);
  if (!s) throw new Error('unknown spool ' + id);
  if (t !== '' && !isActive_(s)) throw new Error('only active spools can go in a tray');
  var cleared = [];
  if (t !== '') readAll_(sh).forEach(function (o) {
    if (String(o.id) !== String(id) && trayOf_(o) !== '' && trayOf_(o) === t) { writeRow_(sh, o._row, { tray: '', updated_at: nowIso_() }); cleared.push(o.id); }
  });
  var patch = { tray: t, updated_at: nowIso_() };
  if (t !== '') patch.slot = ''; // the structured tray replaces the free-text slot on this spool
  writeRow_(sh, findById_(sh, id)._row, patch);
  return { id: id, tray: t, cleared: cleared };
}

function upsert_(spool) {
  var sh = tab_(TAB, COLUMNS, true), s = clean_(spool, COLUMNS, NUMERIC);
  var hasTray = 'tray' in s, tray = hasTray ? parseTray_(s.tray) : '';
  delete s.tray;
  s.updated_at = nowIso_();
  var target = s.id ? findById_(sh, s.id) : null, out;
  if (target) { writeRow_(sh, target._row, s); out = { mode: 'updated', id: s.id }; }
  else {
    if (!s.id) s.id = uid_('sp-');
    if (!s.status && headers_(sh).indexOf('status') >= 0) s.status = 'active';
    appendObj_(sh, s); out = { mode: 'added', id: s.id };
  }
  if (hasTray) assignTray_(out.id, tray);
  return out;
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
  addMissing_(dst, srcCols, '', []);
  rows.forEach(function (r) { var c = strip_(r); c.deleted_at = when; appendObj_(dst, c); });
  rows.map(function (r) { return r._row; }).sort(function (a, b) { return b - a; }).forEach(function (n) { src.deleteRow(n); });
}

function weighingsOf_(spoolId) {
  return readAll_(tab_(TAB_W, W_COLUMNS, false)).filter(function (w) { return String(w.spool_id) === String(spoolId); });
}

// ---------- bot auth ----------
function botToken_() {
  try { return String(PropertiesService.getScriptProperties().getProperty('BOT_TOKEN') || ''); } catch (e) { return ''; }
}
function requireBot_(req) {
  var t = botToken_(), given = typeof req.token === 'string' ? req.token : '';
  if (!t || given.length !== t.length) throw new Error('unauthorized');
  var diff = 0; for (var i = 0; i < t.length; i++) diff |= t.charCodeAt(i) ^ given.charCodeAt(i);
  if (diff !== 0) throw new Error('unauthorized');
}

// ---------- usage (print deductions) ----------
function famMaterial_(m) { return String(m || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function hexDist_(a, b) {
  var pa = /^#?([0-9a-f]{6})$/i.exec(String(a || '')), pb = /^#?([0-9a-f]{6})$/i.exec(String(b || ''));
  if (!pa || !pb) return null;
  var x = parseInt(pa[1], 16), y = parseInt(pb[1], 16), d = 0;
  for (var k = 0; k < 3; k++) { var dx = ((x >> (k * 8)) & 255) - ((y >> (k * 8)) & 255); d += dx * dx; }
  return Math.sqrt(d);
}
/** Why the printer's tray report does not fit the assigned spool, or '' if it fits. */
function mismatch_(s, pt) {
  var why = [];
  if (pt && pt.material && s.material) {
    var a = famMaterial_(pt.material), b = famMaterial_(s.material);
    if (a && b && a.indexOf(b) !== 0 && b.indexOf(a) !== 0) why.push('printer says ' + pt.material + ', spool is ' + s.material);
  }
  if (pt && pt.hex && s.hex) { var d = hexDist_(pt.hex, s.hex); if (d !== null && d > 90) why.push('printer colour ' + pt.hex + ', spool ' + s.hex); }
  return why.join('; ');
}

function usage_(req) {
  requireBot_(req);
  ensureSchema_();
  var jobId = String(req.job_id || '').trim(); if (!jobId) throw new Error('job_id required');
  if (req.tray === '' || req.tray === null || req.tray === undefined) throw new Error('tray required (0-3)');
  var tray = parseTray_(req.tray);
  var sliced = Number(req.grams);
  if (req.grams === '' || req.grams === null || req.grams === undefined || isNaN(sliced) || sliced < 0) throw new Error('grams must be a number >= 0');
  var fraction = (req.fraction === '' || req.fraction === null || req.fraction === undefined) ? '' : Number(req.fraction);
  if (fraction !== '' && (isNaN(fraction) || fraction < 0 || fraction > 1)) throw new Error('fraction must be between 0 and 1');
  var grams = round_(fraction === '' ? sliced : sliced * fraction, 2);

  var ush = tab_(TAB_U, U_COLUMNS, true), sh = tab_(TAB, COLUMNS, true);
  var prior = readAll_(ush).filter(function (u) { return String(u.job_id) === jobId && String(u.tray) === String(tray); })[0];
  if (prior) {
    var ps = prior.spool_id ? findById_(sh, prior.spool_id) : null;
    return { duplicate: true, usage_id: prior.id, spool_id: prior.spool_id, status: prior.status, remaining_g: ps ? Number(ps.remaining_g) : '' };
  }

  var pt = req.printer_tray || {};
  var spool = readAll_(sh).filter(function (s) { return isActive_(s) && trayOf_(s) !== '' && trayOf_(s) === tray; })[0] || null;
  var note = '';
  if (!spool) note = 'no active spool assigned to tray ' + tray;
  else { var mm = mismatch_(spool, pt); if (mm) { note = 'mismatch: ' + mm + ' (assigned ' + spool.id + ')'; spool = null; } }
  var now = nowIso_();
  var u = {
    id: uid_('u-'), job_id: jobId, tray: tray, spool_id: spool ? spool.id : '', grams: grams,
    grams_source: req.grams_source || '', outcome: req.outcome || '', job_name: req.job_name || '',
    started_at: req.started_at || '', ended_at: req.ended_at || '', slicer_tool: req.slicer_tool || '',
    source: req.source === 'backfill' ? 'backfill' : 'bot', status: spool ? 'applied' : 'unmatched',
    note: [note, fraction !== '' ? ('fraction ' + fraction + ' of ' + sliced + ' g sliced') : ''].filter(String).join(' · '),
    created_at: now, fraction: fraction, sliced_grams: sliced,
    printer_hex: pt.hex || '', printer_material: [pt.material, pt.subtype].filter(function (x) { return x; }).join(' ')
  };
  appendObj_(ush, clean_(u, U_COLUMNS, U_NUMERIC));
  if (!spool) return { usage_id: u.id, status: 'unmatched', spool_id: '', remaining_g: '', low: false, below_zero: false, note: note };
  var r = applyDelta_(sh, spool, -grams, { est_source: 'printed', last_used_at: req.ended_at || now, hex: pt.hex });
  return { usage_id: u.id, status: 'applied', spool_id: spool.id, remaining_g: r.remaining_g, low: r.low, below_zero: r.below_zero, threshold_g: r.threshold_g };
}

function usageRow_(id) {
  var ush = tab_(TAB_U, U_COLUMNS, true), u = findById_(ush, id);
  if (!u) throw new Error('unknown usage ' + id);
  return { sh: ush, u: u };
}
function undoUsage_(req) {
  ensureSchema_();
  var x = usageRow_(req.id), u = x.u, sh = tab_(TAB, COLUMNS, true), out = { usage_id: u.id, spool_id: u.spool_id };
  if (u.status === 'undone') { out.already = true; return out; }
  if (u.status === 'applied' && u.spool_id) {
    var s = findById_(sh, u.spool_id);
    if (s) out.remaining_g = applyDelta_(sh, s, numOr_(u.grams, 0)).remaining_g;
  }
  writeRow_(x.sh, u._row, { status: 'undone', note: [u.note, 'undone ' + nowIso_()].filter(String).join(' · ') });
  out.status = 'undone';
  return out;
}
function moveUsage_(req) {
  ensureSchema_();
  var x = usageRow_(req.id), u = x.u, sh = tab_(TAB, COLUMNS, true);
  var to = findById_(sh, req.to_id); if (!to) throw new Error('unknown spool ' + req.to_id);
  if (u.status === 'undone') throw new Error('that usage was undone');
  if (u.status === 'applied' && String(u.spool_id) === String(req.to_id)) return { usage_id: u.id, spool_id: to.id, unchanged: true };
  var g = numOr_(u.grams, 0), from = (u.status === 'applied' && u.spool_id) ? findById_(sh, u.spool_id) : null;
  if (from) applyDelta_(sh, from, g);
  var isPrint = u.source === 'bot' || u.source === 'backfill';
  var r = applyDelta_(sh, to, -g, isPrint ? { est_source: 'printed', last_used_at: u.ended_at || nowIso_() } : {});
  writeRow_(x.sh, u._row, { spool_id: to.id, status: 'applied', prev_spool_id: u.spool_id || '',
    note: [u.note, (u.spool_id ? 'moved from ' + u.spool_id : 'assigned') + ' ' + nowIso_()].filter(String).join(' · ') });
  if (req.set_tray && trayOf_(u) !== '') assignTray_(to.id, trayOf_(u));
  return { usage_id: u.id, spool_id: to.id, from_id: from ? from.id : '', remaining_g: r.remaining_g, low: r.low };
}
/** Eyeball correction (no scale). Writes a manual Usage row so the history explains the jump. */
function adjust_(req) {
  ensureSchema_();
  var sh = tab_(TAB, COLUMNS, true), s = findById_(sh, req.id); if (!s) throw new Error('unknown spool ' + req.id);
  var target = Number(req.remaining_g); if (req.remaining_g === '' || isNaN(target) || target < 0) throw new Error('remaining_g must be >= 0');
  var cur = numOr_(s.remaining_g, numOr_(s.net_weight_g, 0)), used = round_(cur - target, 2), now = nowIso_();
  var u = { id: uid_('u-'), job_id: 'manual-' + uid_(''), tray: trayOf_(s), spool_id: s.id, grams: used, grams_source: 'manual',
    outcome: 'adjust', job_name: 'Adjusted: ' + (req.label || (target + ' g')), ended_at: now, source: 'manual', status: 'applied',
    note: 'estimate was ~' + round_(cur, 0) + ' g (' + estKind_(s) + ')', created_at: now };
  appendObj_(tab_(TAB_U, U_COLUMNS, true), clean_(u, U_COLUMNS, U_NUMERIC));
  var r = applyDelta_(sh, s, -used, { est_source: req.est_source === 'new' ? 'new' : 'rough' });
  return { usage_id: u.id, id: s.id, remaining_g: r.remaining_g, low: r.low };
}

// ---------- status / trays ----------
function setStatus_(req) {
  ensureSchema_();
  var st = String(req.status || '').toLowerCase();
  if (['active', 'empty', 'retired'].indexOf(st) < 0) throw new Error('status must be active, empty or retired');
  var sh = tab_(TAB, COLUMNS, true), s = findById_(sh, req.id); if (!s) throw new Error('unknown spool ' + req.id);
  var cur = isActive_(s) ? 'active' : String(s.status).toLowerCase(), now = nowIso_();
  if (st === 'active') {
    if (cur === 'active') return { id: s.id, status: 'active', unchanged: true };
    var restore = (s.pre_empty_g === '' || s.pre_empty_g === null || s.pre_empty_g === undefined) ? numOr_(s.remaining_g, 0) : Number(s.pre_empty_g);
    var net = numOr_(s.net_weight_g, 0);
    writeRow_(sh, s._row, { status: 'active', emptied_at: '', reorder: '', pre_empty_g: '', remaining_g: restore,
      remaining_pct: net > 0 ? round_(restore / net * 100, 1) : '', remaining_m: metres_(restore, s), updated_at: now });
    var o = { id: s.id, status: 'active', remaining_g: restore };
    if (req.tray !== undefined && req.tray !== '') o.tray = assignTray_(s.id, req.tray).tray;
    return o;
  }
  var patch = { status: st, tray: '', updated_at: now, reorder: (st === 'empty' && req.reorder !== false) ? 1 : '' };
  if (cur === 'active') {
    patch.emptied_at = now;
    patch.pre_empty_g = numOr_(s.remaining_g, '');
    patch.remaining_g = 0; patch.remaining_pct = 0; patch.remaining_m = 0;
  }
  writeRow_(sh, s._row, patch);
  return { id: s.id, status: st, previous_tray: trayOf_(s), pre_empty_g: cur === 'active' ? patch.pre_empty_g : s.pre_empty_g, reorder: !!patch.reorder };
}

// ---------- products, offers, restock ----------
function upsertKeyed_(sh, keyFn, obj) {
  var rows = readAll_(sh, Object.keys(keyFn)[0]), match = null, k;
  for (var i = 0; i < rows.length && !match; i++) {
    var ok = true; for (k in keyFn) if (String(rows[i][k]) !== String(keyFn[k])) ok = false;
    if (ok) match = rows[i];
  }
  if (match) { writeRow_(sh, match._row, obj); return { mode: 'updated', row: match }; }
  appendObj_(sh, obj); return { mode: 'added', row: null };
}
function productUpsert_(p, linkIds) {
  ensureSchema_();
  var o = clean_(p || {}, P_COLUMNS, P_NUMERIC);
  if (!o.product_key) throw new Error('product_key required');
  o.updated_at = nowIso_();
  var r = upsertKeyed_(tab_(TAB_P, P_COLUMNS, true), { product_key: o.product_key }, o);
  var linked = 0;
  if (linkIds && linkIds.length) {
    var sh = tab_(TAB, COLUMNS, true);
    linkIds.forEach(function (id) { var s = findById_(sh, id); if (s) { writeRow_(sh, s._row, { product_key: o.product_key }); linked++; } });
  }
  return { product_key: o.product_key, mode: r.mode, linked: linked };
}
/** Phone: save a pasted seller link. Never touches price fields; only the bot writes prices. */
function offerUpsert_(req) {
  ensureSchema_();
  var f = req.offer || {}, pk = String(f.product_key || '').trim(), sk = String(f.seller_key || '').trim();
  if (!pk || !sk) throw new Error('product_key and seller_key required');
  var osh = tab_(TAB_O, O_COLUMNS, true);
  if (req.remove) {
    var gone = readAll_(osh, 'product_key').filter(function (o) { return String(o.product_key) === pk && String(o.seller_key) === sk; });
    gone.map(function (o) { return o._row; }).sort(function (a, b) { return b - a; }).forEach(function (n) { osh.deleteRow(n); });
    return { removed: gone.length };
  }
  var o = clean_(f, ['product_key', 'seller_key', 'seller_label', 'url', 'asin', 'pack_g', 'pack_qty', 'currency', 'note'], O_NUMERIC);
  var exists = readAll_(osh, 'product_key').some(function (x) { return String(x.product_key) === pk && String(x.seller_key) === sk; });
  if (!exists) o.source = 'manual';
  var r = upsertKeyed_(osh, { product_key: pk, seller_key: sk }, o);
  if (sk === 'amazon.ca') {
    var pp = { product_key: pk }; if (o.asin) pp.asin = o.asin; if (o.url) pp.url = o.url;
    productUpsert_(pp);
  }
  return { product_key: pk, seller_key: sk, mode: r.mode };
}
function restock_(req) {
  ensureSchema_();
  var pk = String(req.product_key || '').trim(); if (!pk) throw new Error('product_key required');
  var sh = tab_(TAB, COLUMNS, true), all = readAll_(sh);
  var p = findProduct_(pk);
  if (!p) { productUpsert_({ product_key: pk, label: req.label || '' }); p = findProduct_(pk); }
  var tpl = req.spool || all.filter(function (s) { return String(s.product_key) === pk; }).slice(-1)[0] || {};
  var qty = Math.max(1, Math.min(10, parseInt(req.qty, 10) || 1));
  var net = numOr_(req.net_weight_g, 0) || numOr_(p.pack_g, 0) || numOr_(tpl.net_weight_g, 0) || 1000;
  var now = nowIso_(), ids = [];
  for (var i = 0; i < qty; i++) {
    var s = { brand: tpl.brand || '', material: tpl.material || '', color: tpl.color || '', finish: tpl.finish || '',
      diameter_mm: tpl.diameter_mm || 1.75, net_weight_g: net, remaining_g: net, remaining_pct: 100, printer_label: tpl.printer_label || '',
      density: tpl.density || '', hex: tpl.hex || '', product_key: pk, status: 'active', est_source: 'new',
      notes: 'Restocked ' + now.slice(0, 10) };
    s.remaining_m = metres_(net, s);
    ids.push(upsert_(s).id);
  }
  var trayRes = null;
  if (req.tray !== undefined && req.tray !== '' && req.tray !== null) trayRes = assignTray_(ids[0], req.tray);
  var cleared = 0;
  readAll_(sh).forEach(function (s) { if (String(s.product_key) === pk && truthy_(s.reorder)) { writeRow_(sh, s._row, { reorder: '' }); cleared++; } });
  productUpsert_({ product_key: pk, last_restocked_at: now, ordered_at: '', snooze_until: '' });
  return { ids: ids, product_key: pk, tray: trayRes ? trayRes.tray : '', cleared_reorder: cleared };
}

// ---------- prices (Fabrication bot) ----------
function landedCad_(o) {
  if (!o || !truthy_(o.shipping_known)) return null;
  var t = numOr_(o.total, null);
  if (t === null) { var p = numOr_(o.price, null); if (p === null) return null; t = round_(p + numOr_(o.shipping, 0), 2); }
  if (String(o.currency || '').toUpperCase() === 'CAD') return t;
  var c = numOr_(o.cad_total, null); if (c !== null) return c;
  var fx = numOr_(o.fx_to_cad, 0); return fx > 0 ? round_(t * fx, 2) : null;
}
function packG_(o) { var g = numOr_(o.pack_g, 0); return g > 0 ? g * (numOr_(o.pack_qty, 0) || 1) : null; }
/** Same rule as SS.cheaperFlag in lib.js: landed CAD totals, shipping known on both sides, same pack size, >= 15% below Amazon.ca. */
function cheaper_(amz, other) {
  if (!amz || !other || numOr_(amz.price, null) === null || numOr_(other.price, null) === null) return null;
  if (!truthy_(amz.shipping_known) || !truthy_(other.shipping_known)) return null;
  var a = landedCad_(amz), b = landedCad_(other); if (a === null || b === null || !(a > 0)) return null;
  var pa = packG_(amz), pb = packG_(other); if (pa === null || pb === null || Math.abs(pa - pb) > Math.max(pa, pb) * 0.01) return null;
  if (b > a * 0.85 + 1e-9) return null;
  return round_((1 - b / a) * 100, 1);
}
function prices_(req) {
  requireBot_(req);
  ensureSchema_();
  var items = req.items || []; if (!items.length) throw new Error('items required');
  var osh = tab_(TAB_O, O_COLUMNS, true), updated = 0, stale = 0, failed = [], touched = {};
  items.slice(0, 300).forEach(function (it) {
    var pk = String(it.product_key || '').trim(), sk = String(it.seller_key || '').trim();
    if (!pk || !sk) { failed.push({ product_key: pk, seller_key: sk, error: 'product_key and seller_key required' }); return; }
    var when = it.checked_at || req.checked_at || '';
    if (!when || isNaN(Date.parse(when))) { failed.push({ product_key: pk, seller_key: sk, error: 'checked_at required' }); return; }
    var ex = readAll_(osh, 'product_key').filter(function (o) { return String(o.product_key) === pk && String(o.seller_key) === sk; })[0] || null;
    var last = 0;
    if (ex) [ex.checked_at, ex.error_at].forEach(function (d) { var t = d ? Date.parse(d) : NaN; if (!isNaN(t) && t > last) last = t; });
    if (last && Date.parse(when) <= last) { stale++; return; }
    var o = { product_key: pk, seller_key: sk };
    ['seller_label', 'url', 'asin', 'pack_g', 'pack_qty', 'shipping_note', 'note'].forEach(function (k) {
      if (it[k] !== undefined && it[k] !== null && it[k] !== '') o[k] = it[k];
    });
    var price = numOr_(it.price, null), good = it.ok !== false && price !== null && price > 0;
    if (good) {
      var known = truthy_(it.shipping_known), ship = numOr_(it.shipping, known ? 0 : '');
      var cur = String(it.currency || '').toUpperCase();
      o.currency = cur; o.price = price; o.shipping = ship; o.shipping_known = known;
      o.total = known ? round_(price + numOr_(ship, 0), 2) : '';
      o.in_stock = (it.in_stock === undefined || it.in_stock === null || it.in_stock === '') ? '' : truthy_(it.in_stock);
      o.fx_to_cad = numOr_(it.fx_to_cad, '');
      o.cad_total = !known ? '' : cur === 'CAD' ? o.total : numOr_(it.cad_total, null) !== null ? Number(it.cad_total) : (o.fx_to_cad > 0 ? round_(o.total * o.fx_to_cad, 2) : '');
      o.checked_at = when; o.source = 'bot'; o.ok = true; o.error = '';
      updated++;
    } else {
      var why = String(it.error || (it.ok === false ? 'check failed' : 'no price on the page'));
      o.ok = false; o.error = why.slice(0, 300); o.error_at = when;
      if (!ex) { o.source = 'bot'; if (it.currency) o.currency = String(it.currency).toUpperCase(); }
      failed.push({ product_key: pk, seller_key: sk, error: why });
    }
    // the previous good price, currency, shipping and checked_at are left as they were on failure
    upsertKeyed_(osh, { product_key: pk, seller_key: sk }, clean_(o, O_COLUMNS, O_NUMERIC));
    if (sk === 'amazon.ca' && it.asin) {
      var p = findProduct_(pk);
      if (!p || !p.asin) productUpsert_({ product_key: pk, asin: it.asin, url: it.url || ('https://www.amazon.ca/dp/' + it.asin) });
    }
    touched[pk] = 1;
  });
  var flags = [], offers = readAll_(osh, 'product_key');
  Object.keys(touched).forEach(function (pk) {
    var mine = offers.filter(function (o) { return String(o.product_key) === pk; });
    var amz = mine.filter(function (o) { return o.seller_key === 'amazon.ca'; })[0];
    mine.forEach(function (o) {
      if (o.seller_key === 'amazon.ca') return;
      var pct = cheaper_(amz, o); if (pct !== null) flags.push({ product_key: pk, seller_key: o.seller_key, pct_below_amazon: pct });
    });
  });
  return { updated: updated, skipped_stale: stale, failed: failed, cheaper_flags: flags };
}

function op_(req) {
  var a = req.action;
  if (a === 'migrate') { return { added: ensureSchema_(), version: VERSION }; }
  if (a === 'upsert') {
    if (!req.spool) throw new Error('spool required');
    ensureSchema_();
    return upsert_(req.spool);
  }
  if (a === 'usage') return usage_(req);
  if (a === 'prices') return prices_(req);
  if (a === 'undo_usage') return undoUsage_(req);
  if (a === 'move_usage') return moveUsage_(req);
  if (a === 'adjust') return adjust_(req);
  if (a === 'set_status') return setStatus_(req);
  if (a === 'assign_tray') { ensureSchema_(); return assignTray_(req.id, req.tray); }
  if (a === 'product_upsert') return productUpsert_(req.product, req.link_spool_ids);
  if (a === 'offer_upsert') return offerUpsert_(req);
  if (a === 'restock') return restock_(req);
  if (a === 'set_setting') {
    ensureSchema_();
    if (!SETTABLE[req.key]) throw new Error('unknown setting ' + req.key);
    var v = Number(req.value); if (isNaN(v) || v <= 0) throw new Error('value must be a positive number');
    upsertKeyed_(tab_(TAB_S, S_COLUMNS, true), { key: req.key }, { key: req.key, value: v });
    return { key: req.key, value: v };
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
      if ((dst[k] === '' || dst[k] === null || dst[k] === undefined) && src[k] !== '' && src[k] !== null && src[k] !== undefined) { patch2[k] = src[k]; moved.push(k); }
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
    var ucount = 0;
    if (req.delete_from || req.usage === 'all') { // keep the usage history with the surviving spool (grams are not re-applied)
      var ush = tab_(TAB_U, U_COLUMNS, true);
      readAll_(ush).forEach(function (u) { if (String(u.spool_id) === String(req.from_id)) { writeRow_(ush, u._row, { spool_id: req.to_id, prev_spool_id: req.from_id }); ucount++; } });
    }
    var clear = {}; (req.clear_from || []).forEach(function (k) { if (COLUMNS.indexOf(k) >= 0 && !NO_COPY[k]) clear[k] = ''; });
    if (req.delete_from) {
      var left = weighingsOf_(req.from_id); trash_(TAB_W, W_COLUMNS, TAB_DW, left);
      trash_(TAB, COLUMNS, TAB_D, [findById_(sh2, req.from_id)]);
    } else if (Object.keys(clear).length) { clear.updated_at = nowIso_(); writeRow_(sh2, findById_(sh2, req.from_id)._row, clear); }
    return { to_id: req.to_id, moved_fields: moved, moved_weighings: wcount, moved_usage: ucount, deleted_from: !!req.delete_from };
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

function sortByTime_(list) {
  return list.sort(function (a, b) { return String(b.created_at || b.ended_at || '').localeCompare(String(a.created_at || a.ended_at || '')); });
}

function doGet(e) {
  try {
    var p = (e && e.parameter) || {}, action = p.action || 'list';
    if (action === 'ping') return json_({ ok: true, version: VERSION });
    if (action === 'list') {
      var sh = tab_(TAB, COLUMNS, false);
      return json_({ ok: true, version: VERSION, rows: readAll_(sh).map(strip_),
        products: readAll_(tab_(TAB_P, P_COLUMNS, false), 'product_key').map(strip_),
        offers: readAll_(tab_(TAB_O, O_COLUMNS, false), 'product_key').map(strip_),
        settings: settings_(), schema_ok: schemaOk_(), bot_token_set: !!botToken_() });
    }
    if (action === 'weighings') {
      var all = readAll_(tab_(TAB_W, W_COLUMNS, false)).map(strip_), sid = p.spool_id;
      return json_({ ok: true, version: VERSION, weighings: sid ? all.filter(function (w) { return String(w.spool_id) === String(sid); }) : all });
    }
    if (action === 'usage') {
      var us = readAll_(tab_(TAB_U, U_COLUMNS, false)).map(strip_);
      if (p.spool_id) us = us.filter(function (u) { return String(u.spool_id) === String(p.spool_id); });
      if (p.since) us = us.filter(function (u) { return String(u.created_at) > String(p.since); });
      var lim = Math.max(1, Math.min(2000, parseInt(p.limit, 10) || 500));
      return json_({ ok: true, version: VERSION, usage: sortByTime_(us).slice(0, lim) });
    }
    if (action === 'products' || action === 'offers') {
      return json_({ ok: true, version: VERSION, products: readAll_(tab_(TAB_P, P_COLUMNS, false), 'product_key').map(strip_),
        offers: readAll_(tab_(TAB_O, O_COLUMNS, false), 'product_key').map(strip_) });
    }
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) { return json_({ ok: false, error: errMsg_(err) }); }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    var req = JSON.parse(e.postData.contents);
    if (req.action === 'batch') {
      var results = (req.ops || []).slice(0, 200).map(function (o) {
        try { if (req.token && !o.token) o.token = req.token; var r = op_(o); r.ok = true; return r; }
        catch (err) { return { ok: false, error: errMsg_(err) }; }
      });
      return json_({ ok: true, version: VERSION, results: results });
    }
    var out = op_(req); out.ok = true; out.version = VERSION;
    return json_(out);
  } catch (err) {
    return json_({ ok: false, error: errMsg_(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

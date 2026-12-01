/* SpoolShelf calculation + normalisation library (browser global `SS` or node require). No DOM here. */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.SS = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  let DATA = { brands: [], spools: [], generic: [], densities: {}, packaging: {} };
  const key = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '');
  const num = v => { if (v === null || v === undefined || v === '') return ''; const n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? '' : n; };
  const round = (n, p = 0) => { const k = Math.pow(10, p); return Math.round(n * k) / k; };

  function init(data) { DATA = Object.assign({ brands: [], spools: [], generic: [], densities: {}, packaging: {} }, data || {}); }

  // ---------- brands ----------
  const BRAND_ALIASES = { elegoo: 'Elegoo', elgoo: 'Elegoo', eleggo: 'Elegoo', elfgoo: 'Elegoo', eligoo: 'Elegoo', bambu: 'Bambu Lab', bambulab: 'Bambu Lab', esun: 'eSUN', polymaker: 'Polymaker', amazonbasics: 'Amazon Basics', amazon: 'Amazon Basics', prusa: 'Prusament', prusament: 'Prusament', qidi: 'QIDI Tech', jayo: 'Jayo', sunlu: 'Sunlu' };
  function lev(a, b) {
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
    return prev[n];
  }
  /** Map a (possibly misread) brand to the canonical name in the table. */
  function canonBrand(raw) {
    const k = key(raw); if (!k) return { name: '', how: 'none' };
    if (BRAND_ALIASES[k]) return { name: BRAND_ALIASES[k], how: k === key(BRAND_ALIASES[k]) ? 'exact' : 'alias' };
    for (const b of DATA.brands) if (key(b) === k) return { name: b, how: 'exact' };
    if (k.length >= 5) {
      let best = null, bd = 99, tie = false;
      const cands = new Set(DATA.brands.concat(Object.values(BRAND_ALIASES)));
      for (const b of cands) { const kb = key(b); if (kb.length < 5) continue; const d = lev(k, kb); if (d < bd) { bd = d; best = b; tie = false; } else if (d === bd && b !== best) tie = true; }
      if (best && bd <= 2 && !tie && bd < k.length / 2.5) return { name: best, how: 'fuzzy', from: raw };
    }
    return { name: String(raw).trim(), how: 'none' };
  }

  // ---------- material / finish / colour ----------
  function normMaterial(raw) {
    let s = String(raw || '').trim().toUpperCase().replace(/\s+/g, ' ');
    if (!s) return '';
    s = s.replace(/^PETG\s*[- ]?\s*(CF|CARBON.*)$/, 'PETG-CF').replace(/^PLA\s*[- ]?\s*(CF|CARBON.*)$/, 'PLA-CF').replace(/^PA\s*[- ]?\s*CF$/, 'PA-CF');
    s = s.replace(/^PLA\s*\+$/, 'PLA+').replace(/^PLA PLUS$/, 'PLA+').replace(/^PLA\s*SILK$/, 'PLA').replace(/^NYLON$/, 'PA');
    return s;
  }
  const FINISHES = ['Basic', 'Matte', 'Silk', 'Glossy', 'Wood', 'Metal', 'Carbon fibre', 'Glow', 'Transparent', 'Sparkle', 'Marble', 'Rainbow'];
  function normFinish(raw) {
    const k = String(raw || '').toLowerCase();
    if (!k.trim()) return '';
    if (/carbon|\bcf\b/.test(k)) return 'Carbon fibre';
    if (/silk/.test(k)) return 'Silk'; if (/matte|mat\b/.test(k)) return 'Matte'; if (/wood/.test(k)) return 'Wood';
    if (/metal|bronze|copper|steel|brass/.test(k)) return 'Metal'; if (/glow|luminous/.test(k)) return 'Glow';
    if (/transl|transp|clear/.test(k)) return 'Transparent'; if (/sparkle|glitter|galaxy|shimmer/.test(k)) return 'Sparkle';
    if (/marble|granite/.test(k)) return 'Marble'; if (/rainbow|multi|gradient|dual/.test(k)) return 'Rainbow';
    if (/gloss/.test(k)) return 'Glossy'; if (/basic|standard|plus|\+/.test(k)) return 'Basic';
    for (const f of FINISHES) if (key(f) === key(raw)) return f;
    return String(raw).trim();
  }
  /** "Carbon Fiber Black" + "" -> colour "Black", finish "Carbon fibre". */
  function splitColor(color, finish) {
    let c = String(color || '').trim(), f = normFinish(finish);
    const m = /^(carbon fib(?:er|re)|silk|matte|wood)\s+(.+)$/i.exec(c);
    if (m) { if (!f || f === 'Basic') f = normFinish(m[1]); c = m[2]; }
    c = c.replace(/\b(\w)(\w*)/g, (_, a, b) => a.toUpperCase() + b.toLowerCase());
    return { color: c, finish: f };
  }

  // ---------- density / length ----------
  function densityFor(material, finish) {
    const m = normMaterial(material), f = normFinish(finish), D = DATA.densities || {};
    const pick = k => D[k] ? { d: D[k].d, lo: D[k].lo, hi: D[k].hi, key: k, n: D[k].n } : null;
    if (m === 'PETG-CF') return pick('PETG-CF'); if (m === 'PLA-CF') return pick('PLA-CF');
    if (m === 'PLA' || m === 'PLA+') { if (f === 'Silk') return pick('PLA Silk') || pick('PLA'); if (f === 'Wood') return pick('PLA Wood') || pick('PLA'); return pick(m === 'PLA+' ? 'PLA+' : 'PLA') || pick('PLA'); }
    if (m.startsWith('TPU') || m.startsWith('TPE')) return pick('TPU');
    if (m.startsWith('ABS')) return pick('ABS'); if (m.startsWith('ASA')) return pick('ASA');
    if (D[m]) return pick(m);
    if (f === 'Wood') return pick('PLA Wood');
    return pick('PLA');
  }
  const gPerMetre = (density, dia) => density * Math.PI * Math.pow((dia || 1.75) / 20, 2) * 100;
  const metres = (g, density, dia) => (density && g > 0) ? g / gPerMetre(density, dia) : 0;

  // ---------- tare lookup ----------
  const SRC_RANK = { v: 3, sdb: 2, tes: 1 };
  function standardSizes(brand) {
    const sizes = new Set(); for (const s of DATA.spools) if (key(s.b) === key(brand)) sizes.add(s.s);
    return [...sizes].sort((a, b) => a - b);
  }
  /** Best empty-spool weight for brand + nominal net weight (+ optional spool type). Always returns something. */
  function lookupTare(brand, nominal, type) {
    const b = canonBrand(brand).name, n = +nominal || 1000;
    let rows = DATA.spools.filter(s => key(s.b) === key(b));
    let near = rows.filter(s => Math.abs(s.s - n) <= Math.max(60, n * 0.11));
    if (near.length && type) { const typed = near.filter(s => s.t === type || (!s.t)); if (typed.length) near = typed; }
    if (near.length) {
      const score = s => SRC_RANK[s.src] * 100 + Math.min(Math.log2(s.n + 1) * 10, 60) + (s.t ? 5 : 0);
      // when the type is unknown, prefer the type with the most community reports
      const typeN = {}; near.forEach(s => { typeN[s.t || '?'] = (typeN[s.t || '?'] || 0) + s.n; });
      const best = near.slice().sort((x, y) => (type ? 0 : (typeN[y.t || '?'] - typeN[x.t || '?']) * 1) || score(y) - score(x) || y.n - x.n)[0];
      const typeBest = type || best.t || null;
      const same = near.filter(s => (s.t || null) === (best.t || null));
      const top = same.slice().sort((x, y) => score(y) - score(x))[0] || best;
      const alts = near.slice().sort((x, y) => score(y) - score(x));
      return { g: top.g, type: typeBest, src: top.src, n: top.n, lo: top.lo || top.g, hi: top.hi || top.g, label: top.l || '', brand: b, size: top.s, how: 'brand', alternatives: alts.map(a => ({ g: a.g, type: a.t, src: a.src, n: a.n, label: a.l || '', size: a.s })) };
    }
    const bucket = n <= 300 ? 250 : n <= 600 ? 500 : n <= 850 ? 750 : n <= 1300 ? 1000 : n <= 2600 ? 2000 : 5000;
    const inBucket = DATA.generic.filter(g => g.s === bucket);
    const gen = inBucket.find(g => g.t === type) || inBucket.filter(g => g.t !== 'any').sort((a, b) => b.n - a.n)[0] || inBucket[0] || { g: 200, n: 0 };
    return { g: gen.g, type: type || null, src: 'generic', n: gen.n, lo: gen.g, hi: gen.g, label: `typical ${bucket} g spool`, brand: b, size: bucket, how: 'generic', alternatives: [] };
  }

  // ---------- the weighing maths ----------
  /** net = gross - tare - packaging. Returns grams, % of nominal, metres, and warnings. */
  function compute(o) {
    const gross = num(o.gross_g), tare = num(o.tare_g) || 0, pkg = num(o.packaging_g) || 0, nominal = num(o.net_weight_g);
    const dens = num(o.density) || (densityFor(o.material, o.finish) || { d: 1.24 }).d, dia = num(o.diameter_mm) || 1.75;
    if (gross === '') return null;
    const raw = gross - tare - pkg, net = Math.max(0, raw);
    const out = { gross, tare, pkg, nominal, net: round(net, 1), density: dens, dia, used: nominal !== '' ? round(Math.max(0, nominal - net), 1) : '', pct: nominal ? round(net / nominal * 100, 1) : '', metres: round(metres(net, dens, dia), 1), fullMetres: nominal ? round(metres(nominal, dens, dia), 0) : '', warnings: [] };
    if (raw < 0) out.warnings.push(`Reading (${gross} g) is below the tare + packaging (${tare + pkg} g): is the scale reading right, or is the tare too high?`);
    if (nominal && net > nominal * 1.08) out.warnings.push(`That is ${round(net - nominal)} g more than the spool's ${nominal} g: the tare may be too low, or a bag/desiccant is on the scale. Weigh a new spool and use "calibrate".`);
    if (nominal && gross < tare * 0.9) out.warnings.push('Reading is smaller than an empty spool: check the digits and the unit.');
    return out;
  }
  /** Scale display -> grams. Units: g, kg, oz, lb. */
  function toGrams(value, unit) {
    const v = num(value); if (v === '') return ''; const u = String(unit || 'g').toLowerCase();
    if (/^kg/.test(u)) return round(v * 1000, 1); if (/^oz/.test(u)) return round(v * 28.3495, 1); if (/^lb/.test(u)) return round(v * 453.592, 1); return v;
  }
  const NOMINALS = [100, 200, 250, 300, 330, 400, 450, 454, 500, 600, 750, 800, 850, 900, 1000, 1100, 1200, 1500, 2000, 2200, 2500, 3000, 4000, 5000, 8000, 10000];
  /** Snap a printed net weight to a standard size; flag likely OCR slips such as 2500 for 250. */
  function sanitizeNominal(printed, gross) {
    const p = num(printed); if (p === '') return { value: '', note: '' };
    if (p > 1500 && num(gross) !== '' && num(gross) < p * 0.45 && NOMINALS.includes(Math.round(p / 10))) return { value: p / 10, note: `printed weight read as ${p} g, treated as ${p / 10} g (a ${gross} g scale reading cannot hold ${p} g)` };
    const near = NOMINALS.find(x => Math.abs(x - p) <= Math.max(2, x * 0.015)); return { value: near || p, note: '' };
  }

  // ---------- inventory matching (scan -> existing row) ----------
  const nz = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  function matchScore(f, s) {
    if (!f.material || !s.material || nz(normMaterial(f.material)) !== nz(normMaterial(s.material))) return 0;
    const fc = nz(f.color), sc = nz(s.color); if (!fc || !sc) return 0;
    const colorHit = fc === sc || fc.includes(sc) || sc.includes(fc) || fc.split(' ').some(w => w.length > 2 && sc.split(' ').includes(w)); if (!colorHit) return 0;
    if (f.diameter_mm && s.diameter_mm && Math.abs(+f.diameter_mm - +s.diameter_mm) > 0.05) return 0;
    if (f.net_weight_g && s.net_weight_g && Math.abs(+f.net_weight_g - +s.net_weight_g) > 5) return 0; // 250 g vs 1 kg of the same colour are different spools
    let score = 2;
    if (f.finish && s.finish) { if (nz(normFinish(f.finish)) === nz(normFinish(s.finish))) score += 1; else return 0; }
    if (f.brand && s.brand) { if (key(canonBrand(f.brand).name) === key(canonBrand(s.brand).name)) score += 2; else return 0; }
    return score;
  }

  // ---------- migrating v2 rows ----------
  /** v2 stored the raw scale reading (gross) in remaining_g for scanned rows. Plan the conversion. */
  function legacyPlan(row) {
    if (row.gross_g !== undefined && row.gross_g !== '' && row.gross_g !== null) return null;       // already v3
    if (row.migrated_v3) return null;
    const hasReading = row.remaining_g !== '' && row.remaining_g != null && !isNaN(+row.remaining_g);
    if (!hasReading || !row.updated_at) return null;                                              // seeds: "remaining = net" placeholders, never weighed
    const brand = canonBrand(row.brand);
    let nominal = num(row.net_weight_g), guessed = false;
    const gross = +row.remaining_g;
    if (nominal === '') {
      const sizes = (brand.how === 'none' && !DATA.spools.some(s => key(s.b) === key(brand.name))) ? [250, 500, 750, 1000] : standardSizes(brand.name).filter(s => s <= 1100);
      const cand = (sizes.length ? sizes : [250, 500, 1000]).find(s => gross - lookupTare(brand.name, s).g <= s * 1.08 && gross - lookupTare(brand.name, s).g >= -5);
      nominal = cand || 1000; guessed = true;
    }
    const t = lookupTare(brand.name, nominal);
    let pkg = 0;                                              // a reading that exceeds the printed weight by 8-45 g is almost always a sealed spool still in its bag/desiccant
    const over = gross - t.g - nominal;
    if (!guessed && over >= 8 && over <= 45) pkg = Math.round(over);
    const c = compute({ gross_g: gross, tare_g: t.g, packaging_g: pkg, net_weight_g: nominal, material: row.material, finish: row.finish, diameter_mm: row.diameter_mm || 1.75 });
    return { pkg, id: row.id, gross, nominal, nominalGuessed: guessed, brand: brand.name, brandFixed: brand.how === 'fuzzy' || brand.how === 'alias' ? brand.name : '', tare: t, calc: c, finish: normFinish(row.finish), when: row.updated_at };
  }

  // =====================================================================================
  // v4: estimates without a scale, product identity, thresholds, reorder links, prices
  // =====================================================================================
  const truthy = v => v === true || /^(true|1|yes|y)$/i.test(String(v == null ? '' : v).trim());

  /** Normalised identity of a spool row. Handles "White Matte" (finish written after the colour). */
  function identity(row) {
    const brand = canonBrand((row && row.brand) || '').name;
    const material = normMaterial(row && row.material);
    let { color, finish } = splitColor(row && row.color, row && row.finish);
    const m = /^(.+?)\s+(silk|matte|wood)$/i.exec(color);
    if (m && (!finish || finish === 'Basic')) { color = m[1]; finish = normFinish(m[2]); }
    return { brand, material, finish: finish || '', color };
  }
  const slug = s => String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9+]+/g, '-').replace(/^-+|-+$/g, '');
  /** product_key = brand|material|finish|colour, e.g. "elegoo|pla|silk|white". A blank finish counts as basic. */
  function productKey(row) {
    const i = identity(row);
    return [slug(i.brand), slug(i.material), slug(i.finish || 'basic'), slug(i.color)].join('|');
  }
  /** The saved product for a spool: explicit product_key, else computed key, else (brand unknown) a unique brand-less match. */
  function findProduct(row, products) {
    const list = products || [];
    if (row && row.product_key) { const p = list.find(x => x.product_key === row.product_key); if (p) return p; }
    const k = productKey(row), exact = list.find(x => x.product_key === k);
    if (exact) return exact;
    const parts = k.split('|');
    if (!parts[0]) { const rest = parts.slice(1).join('|'); const c = list.filter(x => String(x.product_key).split('|').slice(1).join('|') === rest); if (c.length === 1) return c[0]; }
    return null;
  }
  /** Low-stock threshold: spool override, then the product, then the global default (100 g). */
  function thresholdFor(row, product, defaultLow) {
    const s = num(row && row.low_threshold_g); if (s !== '' && s > 0) return { g: s, source: 'spool' };
    const p = num(product && product.low_threshold_g); if (p !== '' && p > 0) return { g: p, source: 'product', label: product.label || '' };
    const d = num(defaultLow); return { g: d !== '' && d > 0 ? d : 100, source: 'default' };
  }
  /** Where the remaining number came from: new | printed | rough | legacy-weigh | unknown. */
  function estimateKind(row) {
    const src = String((row && row.est_source) || '').toLowerCase().trim();
    if (src) return src;
    if (row && row.last_weighed_at) return 'legacy-weigh';
    const r = num(row && row.remaining_g), n = num(row && row.net_weight_g);
    if (r === '') return 'unknown';
    if (n !== '' && r === n) return 'unknown'; // a "remaining = full" placeholder that was never weighed
    return 'rough';
  }
  /** v3 artefact: the scale reading was below the tare, so the row shows 0 g without being confirmed empty. */
  function isTareArtefact(row) {
    if (estimateKind(row) !== 'legacy-weigh') return false;
    const g = num(row.gross_g), t = num(row.tare_g), p = num(row.packaging_g) || 0, r = num(row.remaining_g);
    return g !== '' && t !== '' && g < t + p && (r === '' || r <= 0);
  }
  function remainingMetres(row, grams) {
    const g = num(grams); if (g === '' || g <= 0) return 0;
    const d = num(row && row.density) || ((densityFor(row && row.material, row && row.finish) || { d: 1.24 }).d) || 1.24;
    return round(metres(g, d, num(row && row.diameter_mm) || 1.75), 0);
  }
  /** Eyeball picker values (no scale). */
  function roughGrams(level, net) {
    const n = num(net) || 1000;
    return { full: n, '3/4': round(n * 0.75), '1/2': round(n * 0.5), '1/4': round(n * 0.25), nearly: Math.min(30, round(n * 0.1)) }[level];
  }

  // ---------- Amazon.ca / seller links ----------
  const isAsin = s => /^[A-Z0-9]{10}$/.test(String(s || ''));
  function parseAsin(input) {
    const s = String(input || '').trim();
    if (isAsin(s.toUpperCase()) && /^[A-Za-z0-9]{10}$/.test(s)) return s.toUpperCase();
    const m = /\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/ASIN|o\/ASIN)\/([A-Za-z0-9]{10})(?=[/?#]|$)/.exec(s);
    return m ? m[1].toUpperCase() : '';
  }
  const amazonDpUrl = asin => isAsin(asin) ? 'https://www.amazon.ca/dp/' + asin : '';
  /** One cart-add link for one or more ASINs. Amazon shows its own confirmation page; nothing is bought. */
  function amazonCartUrl(items) {
    const list = (Array.isArray(items) ? items : [items]).map(x => typeof x === 'string' ? { asin: x, qty: 1 } : x)
      .filter(x => x && isAsin(x.asin));
    if (!list.length) return '';
    return 'https://www.amazon.ca/gp/aws/cart/add.html?' + list.map((x, i) => `ASIN.${i + 1}=${x.asin}&Quantity.${i + 1}=${Math.max(1, parseInt(x.qty, 10) || 1)}`).join('&');
  }
  const TRACKING = /^(utm_|tag$|ref$|ref_$|linkcode$|linkid$|camp$|creative|ascsubtag$|psc$|th$|smid$|fbclid$|gclid$)/i;
  /** Pasted shop URL -> {seller_key, seller_label, url, asin}. Strips tracking/affiliate params. null if not a web link. */
  function parseSellerLink(input, label) {
    let u; try { u = new URL(String(input || '').trim()); } catch (e) { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    let seller_key, seller_label, asin = '';
    if (host === 'amazon.ca' || host.endsWith('.amazon.ca')) { seller_key = 'amazon.ca'; seller_label = 'Amazon.ca'; asin = parseAsin(u.pathname); }
    else if (host === 'ca.elegoo.com') { seller_key = 'elegoo.ca'; seller_label = 'ELEGOO CA'; }
    else if (host === 'us.elegoo.com' || host === 'elegoo.com') { seller_key = 'elegoo.us'; seller_label = 'ELEGOO US'; }
    else { seller_key = 'other:' + host.replace(/[^a-z0-9.]+/g, '-'); seller_label = String(label || '').trim() || host; }
    if (label && String(label).trim()) seller_label = String(label).trim();
    let url;
    if (asin) url = amazonDpUrl(asin);
    else { [...u.searchParams.keys()].forEach(k => { if (TRACKING.test(k)) u.searchParams.delete(k); }); u.hash = ''; url = u.toString(); }
    return { seller_key, seller_label, url, asin };
  }

  // ---------- prices / landed cost / the 15% rule ----------
  function fmtMoney(currency, v) {
    const n = num(v); if (n === '') return '';
    const c = String(currency || '').toUpperCase(), p = { CAD: 'CA$', USD: 'US$', EUR: '€', GBP: '£' }[c];
    return (p || (c ? c + ' ' : '$')) + n.toFixed(2);
  }
  /** Item + shipping, only when shipping is actually known. */
  function landedTotal(o) {
    if (!o || !truthy(o.shipping_known)) return null;
    const t = num(o.total); if (t !== '') return t;
    const p = num(o.price), s = num(o.shipping); return p !== '' ? round(p + (s === '' ? 0 : s), 2) : null;
  }
  /** Landed total in CAD: the CAD total itself, or a CAD figure stored with the check. Never a guessed conversion. */
  function landedCad(o) {
    const t = landedTotal(o); if (t == null) return null;
    if (String(o.currency || '').toUpperCase() === 'CAD') return t;
    const c = num(o.cad_total); if (c !== '') return c;
    const fx = num(o.fx_to_cad); return fx !== '' && fx > 0 ? round(t * fx, 2) : null;
  }
  function packGrams(o) { const g = num(o && o.pack_g); if (g === '' || g <= 0) return null; return g * (num(o.pack_qty) || 1); }
  /** "15%+ cheaper" only when both landed totals are known in CAD, shipping is known on both sides and pack sizes match. */
  function cheaperFlag(amazon, other) {
    const no = reason => ({ flag: false, pct: null, reason });
    if (!amazon || !other) return no('missing offer');
    if (num(amazon.price) === '' || num(other.price) === '') return no('no price');
    if (!truthy(amazon.shipping_known) || !truthy(other.shipping_known)) return no('shipping unknown');
    const a = landedCad(amazon), b = landedCad(other);
    if (a == null || b == null) return no('currency not comparable');
    const pa = packGrams(amazon), pb = packGrams(other);
    if (pa == null || pb == null || Math.abs(pa - pb) > Math.max(pa, pb) * 0.01) return no('pack size differs');
    if (!(a > 0)) return no('no price');
    const pct = round((1 - b / a) * 100, 1);
    return { flag: b <= a * 0.85 + 1e-9, pct, reason: b <= a * 0.85 + 1e-9 ? 'cheaper' : 'not 15% cheaper' };
  }

  return { init, key, num, round, canonBrand, normMaterial, normFinish, splitColor, densityFor, gPerMetre, metres, lookupTare, standardSizes, compute, toGrams, sanitizeNominal, matchScore, legacyPlan, FINISHES, NOMINALS, get data() { return DATA; }, lev,
    truthy, identity, productKey, findProduct, thresholdFor, estimateKind, isTareArtefact, remainingMetres, roughGrams,
    isAsin, parseAsin, amazonDpUrl, amazonCartUrl, parseSellerLink, fmtMoney, landedTotal, landedCad, packGrams, cheaperFlag };
});

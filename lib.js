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


  // =====================================================================================
  // photo estimate: how much is left, from one photo (no scale)
  // The vision model returns geometry as unit-free ratios of the flange diameter; grams are computed here.
  // =====================================================================================
  /*
   * Reel presets, mm. flange = flange (reel disc) OD; full = OD of the winding on a new full reel (flange minus the rim
   * clearance); hub = OD of the barrel the filament is wound on (not the bore); width = outside width.
   * `src` says where each figure comes from; anything marked "approx" is an estimate, not a measured spec.
   * No maker publishes the diameter of a full winding, so `full` is computed: the filament volume (capacity / 1.24 g/cm3,
   * PLA) divided by a winding packing factor of 0.82 (approx: round filament wound in neat layers packs ~0.78-0.9) fills an
   * annulus of the inner width around the hub. Capped at flange - 6 mm. See fullWound() below.
   * Sources: [E250] us.elegoo.com/products/multi-color-250-g-filament-bundle ("Inner Diameter: 55 mm Outer Diameter: 125 mm");
   * [EW] wiki.elegoo.com/centauri-carbon-2-combo/how-to-use-plastic-spool-filament (plastic spools, 72 mm inner diameter);
   * [CC2] uk.elegoo.com/pages/elegoo-centauri-carbon-2-combo (holder fits 53-58 mm bore);
   * [SPEC] spectrumfilaments.com/en/spool-dimensions (200x67 1 kg, 140x44 250 g, 200x55 500 g, 300x100 2 kg);
   * [3DF] support.3dfuel.com/hc/en-us/articles/360059449374 (200 x 68 mm, 85-105 mm barrel; 4 kg 298.5 mm, 128 mm barrel);
   * [RR] reprap.org/wiki/Filament_spool (hubs on 200 mm spools "from 85mm to 100mm");
   * [OS] onlyspoolz.com community measurements (Elegoo 1 kg 197-200 x 56-66 mm); [DM] digitmakers.ca eSUN 3 kg listing (270 x 100).
   */
  const fullWound = p => Math.min(p.flange - 6, Math.sqrt(p.hub * p.hub + 4 * (p.cap / 1.24 / 0.82 * 1000) / (Math.PI * p.inner)));
  const REEL_PRESETS = [
    // Elegoo 1 kg plastic reel: flange 200 approx [OS 197-200]; width 66 approx [OS]; bore 72 VERIFIED [EW]; hub 88 approx (must clear the 72 bore; [RR] range); inner width 59 approx.
    { key: 'elegoo-1kg-plastic', label: 'Elegoo 1 kg plastic reel', cap: 1000, flange: 200, hub: 88, width: 66, inner: 59, bore: 72, verified: ['bore'] },
    // Elegoo 1 kg cardboard reel: flange 200 approx [OS]; width 59 approx [OS/3DJake 56-64]; bore 53-55 approx (CC2 holder 53-58 VERIFIED [CC2]); hub 90 approx [RR]; inner 53 approx.
    { key: 'elegoo-1kg-cardboard', label: 'Elegoo 1 kg cardboard reel', cap: 1000, flange: 200, hub: 90, width: 59, inner: 53, bore: 54, verified: [] },
    // Elegoo 250 g mini reel: flange 125 VERIFIED, bore 55 VERIFIED [E250]; width 45 approx (user measurement); hub 75 approx; inner 40 approx.
    { key: 'elegoo-250', label: 'Elegoo 250 g mini reel', cap: 250, flange: 125, hub: 75, width: 45, inner: 40, bore: 55, verified: ['flange', 'bore'] },
    // Generic 1 kg: flange 200 + width 67 VERIFIED [SPEC, 3DF]; hub 90 = middle of the VERIFIED 85-100 range [RR, 3DF]; inner 60 approx ([3DF] 60.5 traverse).
    { key: 'generic-1kg', label: 'Typical 1 kg reel', cap: 1000, flange: 200, hub: 90, width: 67, inner: 60, bore: 52, verified: ['flange', 'width', 'bore'] },
    // Generic 250 g: flange 140 + width 44 VERIFIED [SPEC]; hub 80 approx; inner 38 approx.
    { key: 'generic-250', label: 'Typical 250 g reel', cap: 250, flange: 140, hub: 80, width: 44, inner: 38, bore: 52, verified: ['flange', 'width', 'bore'] },
    // Generic 500 g: flange 200 + width 55 VERIFIED [SPEC]; hub 90 approx [RR]; inner 48 approx.
    { key: 'generic-500', label: 'Typical 500 g reel', cap: 500, flange: 200, hub: 90, width: 55, inner: 48, bore: 52, verified: ['flange', 'width', 'bore'] },
    // Generic 2 kg: flange 300 + width 100 VERIFIED [SPEC] (other makers use 200x123 or 250x117: approx); hub 120 approx ([3DF] 4 kg reel: 128); inner 92 approx.
    { key: 'generic-2kg', label: 'Typical 2 kg reel', cap: 2000, flange: 300, hub: 120, width: 100, inner: 92, bore: 52, verified: ['flange', 'width'] },
    // Generic 3 kg: flange 270 x width 100 approx [DM]; hub 110 approx; inner 92 approx.
    { key: 'generic-3kg', label: 'Typical 3 kg reel', cap: 3000, flange: 270, hub: 110, width: 100, inner: 92, bore: 50, verified: [] },
  ].map(p => Object.assign(p, { full: Math.round(fullWound(p)) }));
  const presetByKey = k => REEL_PRESETS.find(p => p.key === k) || null;
  const ratiosOf = p => ({ hub: p.hub / p.flange, full: p.full / p.flange });
  /** Pick the reel for a capacity (+ brand / reel material / size hint). Always returns a preset. */
  function pickPreset(o) {
    o = o || {};
    const cap = num(o.capacity_g), elegoo = key(canonBrand(o.brand || '').name) === 'elegoo', mat = String(o.reel_type || '').toLowerCase();
    const size = String(o.reel_size || '').toLowerCase();
    const c = cap !== '' ? cap : size === 'mini' ? 250 : size === 'large' ? 2000 : 1000;
    if (c <= 375) return presetByKey(elegoo ? 'elegoo-250' : 'generic-250');
    if (c <= 750) return presetByKey('generic-500');
    if (c <= 1500) return presetByKey(elegoo ? (mat === 'cardboard' ? 'elegoo-1kg-cardboard' : 'elegoo-1kg-plastic') : 'generic-1kg');
    if (c <= 2500) return presetByKey('generic-2kg');
    return presetByKey('generic-3kg');
  }

  /** Filament fraction from three diameters (any unit, same line): the filament cross-section is an annulus. */
  function fillFraction(wound, hub, fullWound) {
    const w = +wound, h = +hub, f = +fullWound;
    if (!(isFinite(w) && isFinite(h) && isFinite(f)) || f <= h || w <= h) return 0;
    return Math.min(1, Math.max(0, (w * w - h * h) / (f * f - h * h)));
  }

  const LEVELS = ['low', 'medium', 'high'];
  const lower = (c, n = 1) => LEVELS[Math.max(0, LEVELS.indexOf(LEVELS.includes(c) ? c : 'low') - n)];
  const capAt = (c, max) => LEVELS[Math.min(LEVELS.indexOf(LEVELS.includes(c) ? c : 'low'), LEVELS.indexOf(max))];
  const VIEWS = ['side', 'front', 'angled', 'unclear'];
  const LOOKS = { empty: 0, low: 0.2, half: 0.5, most: 0.8, full: 1 };
  const ratio = v => { if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null; const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
  const bool = v => v === true || /^(true|yes|1)$/i.test(String(v == null ? '' : v).trim());
  /** Plain-words reasons for a photo that cannot be judged. */
  const UNUSABLE = {
    no_reel: "I can't see a reel: this looks like a loose coil, a box or a bag. Put the filament on its spool, or pick a level below.",
    no_edges: "I can't see the reel edges: try a straight-on shot of the side of the reel, with the whole reel in the frame.",
    hidden: "The flange or packaging hides the filament: tilt the reel so the edge of the winding shows, or pick a level below.",
    blurry: 'The photo is too blurry or dark to judge: retake it in good light, a little further away.',
    bad_numbers: "The measurements from this photo don't add up: retake it straight on, with the whole reel in the frame.",
    no_reply: "The model didn't describe the reel: retake the photo, or pick a level below."
  };

  /**
   * Validate and clamp the geometry part of a model reply. Ratios are fractions of the flange OD (0..1.05).
   * Returns { usable, code, reason, view, wound, hub, flanges, reel_type, reel_size, look, conf, note, spools, clamped }.
   */
  function parseGeometry(o) {
    const g = (o && typeof o === 'object') ? o : {};
    const view = VIEWS.includes(String(g.view || '').toLowerCase()) ? String(g.view).toLowerCase() : 'unclear';
    const conf = LEVELS.includes(String(g.fill_confidence || '').toLowerCase()) ? String(g.fill_confidence).toLowerCase() : 'low';
    const lookRaw = String(g.fill_look || '').toLowerCase(), look = lookRaw in LOOKS ? lookRaw : 'unknown';
    const rt = String(g.reel_type || '').toLowerCase(), reel_type = ['plastic', 'cardboard', 'none'].includes(rt) ? rt : 'unknown';
    const rs = String(g.reel_size || '').toLowerCase(), reel_size = ['mini', 'standard', 'large'].includes(rs) ? rs : 'unknown';
    const out = { usable: false, code: '', reason: '', view, conf, look, reel_type, reel_size, flanges: bool(g.flanges_visible), reel: g.reel_visible === undefined ? reel_type !== 'none' : bool(g.reel_visible),
      filament: g.filament_visible === undefined ? true : bool(g.filament_visible), note: String(g.fill_note || '').slice(0, 240), spools: Math.max(1, parseInt(g.spool_count, 10) || 1), wound: null, hub: null, clamped: false };
    const fail = code => Object.assign(out, { usable: false, code, reason: UNUSABLE[code] });
    if (!o || typeof o !== 'object' || (g.wound_ratio === undefined && g.view === undefined && g.reel_visible === undefined)) return fail('no_reply');
    const why = String(g.unusable_reason || '').toLowerCase();
    if (!out.reel || reel_type === 'none' || why === 'no_reel') return fail('no_reel');
    if (why === 'blurry') return fail('blurry');
    if (why === 'hidden' || !out.filament) return fail('hidden');
    if (why === 'no_edges' || !out.flanges || view === 'unclear') return fail('no_edges');
    let w = ratio(g.wound_ratio), h = ratio(g.hub_ratio);
    if (w === null) return fail(why === 'hidden' ? 'hidden' : 'no_edges');
    if (w < 0 || w > 1.05 || (h !== null && (h < 0 || h > 1.05))) return fail('bad_numbers');
    if (w > 1) { w = 1; out.clamped = true; }
    if (h !== null && h >= 0.95) return fail('bad_numbers');      // a hub as wide as the flange is not a reel
    if (h !== null && w < h) { if (h - w <= 0.03) { w = h; out.clamped = true; } else return fail('bad_numbers'); }
    out.wound = w; out.hub = h; out.usable = true; return out;
  }

  const CAPACITY_CHIPS = [250, 500, 1000, 2000];
  /** The capacity chips to show (the standard four, plus the current one if it is another size). */
  function capacityChips(current) {
    const c = num(current), list = CAPACITY_CHIPS.slice();
    if (c !== '' && c > 0 && !list.includes(c)) list.push(c);
    return list.sort((a, b) => a - b).map(g => ({ g, label: g >= 1000 ? round(g / 1000, 2) + ' kg' : g + ' g', on: g === c }));
  }
  /**
   * Capacity (net filament on a full spool): the printed label first, then the spool on file, then the reel size, then 1 kg.
   * `override` = a chip Joe tapped. Returns { g, source: 'chosen'|'label'|'spool'|'reel'|'default', mismatch }.
   */
  function resolveCapacity(o) {
    o = o || {};
    const lab = sanitizeNominal(o.label_g, '').value, file = num(o.spool_g), ov = num(o.override);
    const ok = v => v !== '' && v >= 50 && v <= 10000;
    const mismatch = ok(lab) && ok(file) && Math.abs(lab - file) > 5 ? { label: lab, spool: file } : null;
    if (ok(ov)) return { g: ov, source: 'chosen', mismatch };
    if (ok(lab)) return { g: lab, source: 'label', mismatch };
    if (ok(file)) return { g: file, source: 'spool', mismatch: null };
    const s = String(o.reel_size || '').toLowerCase();
    if (s === 'mini') return { g: 250, source: 'reel', mismatch: null };
    if (s === 'large') return { g: 2000, source: 'reel', mismatch: null };
    if (s === 'standard') return { g: 1000, source: 'reel', mismatch: null };
    return { g: 1000, source: 'default', mismatch: null };
  }

  /**
   * Confidence: the model's own, then lowered for the view, implausible ratios, a look that disagrees with the
   * maths, several spools in the photo, an unknown capacity, or a label that disagrees with the spool on file.
   */
  function estimateConfidence(o) {
    let c = LEVELS.includes(o.modelConf) ? o.modelConf : 'low'; const why = [];
    if (o.view === 'angled') { if (c === 'high') why.push('angled photo'); c = capAt(c, 'medium'); }
    if (o.hubOff) { c = lower(c); why.push('hub size looks odd for this reel'); }
    if (o.clamped) { c = lower(c); why.push('measurements had to be clamped'); }
    if (o.lookOff) { c = lower(c); why.push("the reel's overall look disagrees with the measurements"); }
    if (o.spools > 1) { c = lower(c); why.push('several spools in the photo'); }
    if (o.capSource === 'default' || o.capSource === 'reel') { if (c === 'high') why.push('size not on the label'); c = capAt(c, 'medium'); }
    if (o.mismatch) { c = lower(c); why.push('label size differs from the spool on file'); }
    return { level: c, why };
  }

  /**
   * The whole estimate. raw = parsed model JSON; ctx = { spool (row on file, optional), capacity_g (chip override) }.
   * Never returns grams for an unusable photo.
   */
  function photoEstimate(raw, ctx) {
    ctx = ctx || {};
    const row = ctx.spool || {}, g = parseGeometry(raw);
    const capacity = resolveCapacity({ label_g: raw && raw.net_weight_g, spool_g: row.net_weight_g, override: ctx.capacity_g, reel_size: g.reel_size });
    const brand = (raw && raw.brand) || row.brand || '';
    const preset = pickPreset({ capacity_g: capacity.g, brand, reel_type: g.reel_type, reel_size: g.reel_size });
    const base = { usable: false, code: g.code, reason: g.reason, capacity, preset, view: g.view, note: g.note, geometry: g, grams: null, fraction: null, low: null, high: null, pct: null, metres: null, confidence: 'low', why: [] };
    if (!g.usable) return base;
    const pr = ratiosOf(preset);
    let hub = g.hub, hubOff = false;
    if (hub === null) hub = pr.hub;
    else if (Math.abs(hub - pr.hub) > Math.max(0.12, pr.hub * 0.3)) { hubOff = true; }
    // a hub reading far off the preset is more likely a misread than a different reel: blend toward the preset
    const hubUsed = hubOff ? (hub + pr.hub) / 2 : hub;
    const fullW = Math.max(pr.full, hubUsed + 0.05);
    // past the preset's full winding = full (measurement noise or a fuller reel); the range below still allows less
    const woundRaw = Math.min(Math.max(g.wound, hubUsed), fullW);
    // the model says it looks empty and the winding is within measurement noise (6% of the flange) of the hub: call it empty
    const snapEmpty = g.look === 'empty' && g.hub !== null && g.wound - g.hub <= 0.06;
    const wound = snapEmpty ? hubUsed : woundRaw;
    const fraction = fillFraction(wound, hubUsed, fullW);
    const lookOff = g.look !== 'unknown' && Math.abs(LOOKS[g.look] - fraction) > 0.4;
    const cf = estimateConfidence({ modelConf: g.conf, view: g.view, hubOff, clamped: g.clamped, lookOff, spools: g.spools, capSource: capacity.source, mismatch: capacity.mismatch });
    // ratio uncertainty -> gram range (an error of e on the wound diameter, a little on the hub)
    const e = { high: 0.03, medium: 0.05, low: 0.08 }[cf.level];
    const fLo = fillFraction(Math.max(hubUsed, wound - e), hubUsed + (hubOff ? 0.03 : 0.01), fullW);
    const fHi = fillFraction(Math.min(fullW, woundRaw + e), Math.max(0.05, hubUsed - (hubOff ? 0.03 : 0.01)), fullW);
    const cap = capacity.g, r5 = v => Math.round(v / 5) * 5;
    const grams = r5(fraction * cap), low = Math.min(grams, r5(Math.min(fLo, fraction) * cap)), high = Math.max(grams, r5(Math.max(fHi, fraction) * cap));
    const spoolForMetres = { material: (raw && raw.material) || row.material, finish: (raw && raw.finish) || row.finish, diameter_mm: row.diameter_mm || (raw && raw.diameter_mm), density: row.density };
    return Object.assign(base, { usable: true, code: '', reason: '', fraction: round(fraction, 3), grams, low, high, pct: Math.round(fraction * 100),
      metres: remainingMetres(spoolForMetres, grams), confidence: cf.level, why: cf.why, hubUsed: round(hubUsed, 3), woundUsed: round(wound, 3), fullUsed: round(fullW, 3), hubOff, lookOff, snapEmpty });
  }
  /** Same estimate with another capacity (chip tap): the fraction stays, the grams scale. */
  function rescaleEstimate(est, capacity_g) {
    if (!est || !est.usable) return est;
    const c = num(capacity_g); if (!(c > 0)) return est;
    const k = c / est.capacity.g, r5 = v => Math.round(v / 5) * 5;
    return Object.assign({}, est, { capacity: Object.assign({}, est.capacity, { g: c, source: 'chosen' }), grams: r5(est.grams * k), low: r5(est.low * k), high: r5(est.high * k), metres: round(est.metres * k, 0) });
  }
  /** Activity label, e.g. "photo estimate (~420 g, medium confidence)". */
  function estimateLabel(est, setG) {
    const s = num(setG);
    if (!est || !est.usable) return `photo could not be judged: set by hand to ${s === '' ? '?' : round(s)} g`;
    const base = `photo estimate (~${est.grams} g, ${est.confidence} confidence)`;
    return s !== '' && Math.abs(s - est.grams) >= 5 ? `${base}, nudged to ${round(s)} g` : base;
  }

  return { init, key, num, round, canonBrand, normMaterial, normFinish, splitColor, densityFor, gPerMetre, metres, lookupTare, standardSizes, compute, toGrams, sanitizeNominal, matchScore, legacyPlan, FINISHES, NOMINALS, get data() { return DATA; }, lev,
    truthy, identity, productKey, findProduct, thresholdFor, estimateKind, isTareArtefact, remainingMetres, roughGrams,
    isAsin, parseAsin, amazonDpUrl, amazonCartUrl, parseSellerLink, fmtMoney, landedTotal, landedCad, packGrams, cheaperFlag,
    REEL_PRESETS, pickPreset, fillFraction, parseGeometry, CAPACITY_CHIPS, capacityChips, resolveCapacity, estimateConfidence, photoEstimate, rescaleEstimate, estimateLabel, UNUSABLE };
});

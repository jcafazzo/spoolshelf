import { createRequire } from 'node:module'; import fs from 'node:fs'; import assert from 'node:assert';
const require = createRequire(import.meta.url); const SS = require('../lib.js');
SS.init(JSON.parse(fs.readFileSync(new URL('../data/spooldata.json', import.meta.url), 'utf8')));
const near = (a, b, e = 0.6) => assert(Math.abs(a - b) <= e, `${a} !~ ${b}`);
// brands: Joe's actual misreads
for (const [raw, want] of [['ELEGOO', 'Elegoo'], ['ELGOO', 'Elegoo'], ['ELEGGO', 'Elegoo'], ['ELFGOO', 'Elegoo'], ['Overture', 'Overture'], ['STing 3D', 'STing 3D'], ['esun', 'eSUN'], ['Bambu', 'Bambu Lab']]) assert.equal(SS.canonBrand(raw).name, want, raw);
// tare
let t = SS.lookupTare('Elegoo', 250); assert.equal(t.g, 60); assert.equal(t.src, 'v');
t = SS.lookupTare('ELEGOO', 1000); assert.equal(t.g, 154); assert.equal(t.type, 'cardboard');
t = SS.lookupTare('Elegoo', 1000, 'plastic'); assert.equal(t.type, 'plastic'); assert(t.g >= 114 && t.g <= 154);
assert.equal(SS.lookupTare('Bambu Lab', 1000).g, 250); assert.equal(SS.lookupTare('Polymaker', 1000, 'cardboard').g, 140);
assert.equal(SS.lookupTare('Prusament', 1000).g, 278); assert.equal(SS.lookupTare('Sunlu', 1000).g, 189); assert.equal(SS.lookupTare('Overture', 1000).g, 155);
assert.equal(SS.lookupTare('NoSuchBrand', 1000).how, 'generic'); assert.equal(SS.lookupTare('', 250).g, 63);
// density + metres (1 kg 1.75 PLA = 335 m, 2.85 = 126 m)
near(SS.metres(1000, SS.densityFor('PLA', 'Basic').d, 1.75), 335.3, 0.5); near(SS.metres(1000, 1.24, 2.85), 126.4, 0.5); near(SS.metres(1000, 1.27, 1.75), 327.4, 0.5);
assert.equal(SS.densityFor('PETG-CF', 'Carbon fibre').key, 'PETG-CF'); assert.equal(SS.densityFor('PLA', 'Silk').key, 'PLA Silk'); assert.equal(SS.densityFor('PLA', 'Wood').key, 'PLA Wood');
// compute
let c = SS.compute({ gross_g: 612, tare_g: 193, net_weight_g: 1000, material: 'PLA', diameter_mm: 1.75 }); assert.equal(c.net, 419); near(c.metres, 140.5, 0.6); assert.equal(c.pct, 41.9);
c = SS.compute({ gross_g: 1215, tare_g: 154, packaging_g: 25, net_weight_g: 1000, material: 'PLA' }); assert.equal(c.net, 1036); assert.equal(c.warnings.length, 0); c = SS.compute({ gross_g: 1300, tare_g: 154, net_weight_g: 1000 }); assert.equal(c.warnings.length, 1);
c = SS.compute({ gross_g: 50, tare_g: 154, net_weight_g: 1000 }); assert.equal(c.net, 0); assert(c.warnings.length >= 1);
// units + nominal sanity (Joe's "WGT 2500G" 250 g spool read 171 g)
assert.equal(SS.toGrams(0.642, 'kg'), 642); near(SS.toGrams(10, 'oz'), 283.5, 0.1);
assert.equal(SS.sanitizeNominal(2500, 171).value, 250); assert.equal(SS.sanitizeNominal(1000, 300).value, 1000); assert.equal(SS.sanitizeNominal(2500, 3000).value, 2500);
// finish/colour clean-up
assert.deepEqual(SS.splitColor('Carbon Fiber Black', ''), { color: 'Black', finish: 'Carbon fibre' }); assert.equal(SS.normFinish('Carbon fiber'), 'Carbon fibre'); assert.equal(SS.normFinish('Metallic'), 'Metal'); assert.equal(SS.normMaterial('petg cf'), 'PETG-CF');
// matching: 250 g vs 1 kg of same colour must not match; wrong brand typo still matches
assert.equal(SS.matchScore({ material: 'PLA', color: 'White', net_weight_g: 250, brand: 'ELGOO' }, { material: 'PLA', color: 'White', net_weight_g: 1000, brand: 'Elegoo' }), 0);
assert(SS.matchScore({ material: 'PLA', color: 'White', net_weight_g: 250, brand: 'ELGOO' }, { material: 'PLA', color: 'White', net_weight_g: 250, brand: 'ELEGOO' }) >= 4);
// ---------- v4 helpers ----------
// identity / product keys: "White Matte" with no finish is the same product as White + Matte
assert.equal(SS.productKey({ brand: 'ELEGOO', material: 'PLA', color: 'White', finish: 'Silk' }), 'elegoo|pla|silk|white');
assert.equal(SS.productKey({ brand: 'Elegoo', material: 'PLA', color: 'White Matte', finish: '' }), 'elegoo|pla|matte|white');
assert.equal(SS.productKey({ brand: 'Elegoo', material: 'PLA', color: 'White', finish: 'Matte' }), 'elegoo|pla|matte|white');
assert.equal(SS.productKey({ brand: 'Elegoo', material: 'PLA', color: 'Ruby Red', finish: '' }), 'elegoo|pla|basic|ruby-red');
assert.equal(SS.productKey({ brand: 'Elegoo', material: 'PLA', color: 'Pink (Sakura Pink)', finish: 'Matte' }), 'elegoo|pla|matte|pink');
assert.notEqual(SS.productKey({ brand: 'Elegoo', material: 'PLA+', color: 'White' }), SS.productKey({ brand: 'Elegoo', material: 'PLA', color: 'White', finish: 'Silk' }));
const prods = [{ product_key: 'elegoo|pla|silk|white', low_threshold_g: 250, label: 'Silk White' }, { product_key: 'elegoo|pla|matte|white' }];
assert.equal(SS.findProduct({ brand: '', material: 'PLA', color: 'White', finish: 'Silk' }, prods).product_key, 'elegoo|pla|silk|white', 'brand-less row finds its unique product');
assert.equal(SS.findProduct({ brand: 'Sunlu', material: 'PLA', color: 'White', finish: 'Silk' }, prods), null);
// thresholds: spool > product > default (100)
assert.deepEqual(SS.thresholdFor({}, null, ''), { g: 100, source: 'default' });
assert.equal(SS.thresholdFor({}, null, 150).g, 150);
assert.equal(SS.thresholdFor({}, prods[0], 100).g, 250); assert.equal(SS.thresholdFor({}, prods[0], 100).source, 'product');
assert.equal(SS.thresholdFor({ low_threshold_g: 80 }, prods[0], 100).source, 'spool');
// estimates: placeholders are unknown, v3 weighings are legacy, 0 g tare artefact is flagged
assert.equal(SS.estimateKind({ net_weight_g: 1000, remaining_g: 1000 }), 'unknown');
assert.equal(SS.estimateKind({ net_weight_g: 1000, remaining_g: '' }), 'unknown');
assert.equal(SS.estimateKind({ net_weight_g: 1000, remaining_g: 292, last_weighed_at: '2026-11-29T02:02:22Z' }), 'legacy-weigh');
assert.equal(SS.estimateKind({ net_weight_g: 1000, remaining_g: 175, est_source: 'printed' }), 'printed');
assert.equal(SS.isTareArtefact({ net_weight_g: 1000, remaining_g: 0, gross_g: 92, tare_g: 154, last_weighed_at: '2026-11-29T22:45:58Z' }), true);
assert.equal(SS.isTareArtefact({ net_weight_g: 1000, remaining_g: 0, gross_g: 92, tare_g: 154, last_weighed_at: 'x', est_source: 'rough' }), false);
assert.equal(SS.isTareArtefact({ net_weight_g: 250, remaining_g: 58, gross_g: 118, tare_g: 60, last_weighed_at: 'x' }), false);
// remaining metres (no scale): 175 g of 1.75 mm silk PLA ~ 59 m (REVIEW mockup)
near(SS.remainingMetres({ material: 'PLA', finish: 'Silk', diameter_mm: 1.75 }, 175), 59, 1.5);
assert.equal(SS.remainingMetres({ material: 'PLA' }, -20), 0);
assert.equal(SS.roughGrams('1/2', 1000), 500); assert.equal(SS.roughGrams('nearly', 1000), 30); assert.equal(SS.roughGrams('full', 250), 250);
// ASIN parsing + Amazon.ca links
assert.equal(SS.parseAsin('https://www.amazon.ca/ELEGOO-Filament/dp/B0DFPNRJND/ref=sr_1_3?th=1'), 'B0DFPNRJND');
assert.equal(SS.parseAsin('https://www.amazon.ca/gp/product/B0CFV55FYF?psc=1'), 'B0CFV55FYF');
assert.equal(SS.parseAsin('B0CFV55FYF'), 'B0CFV55FYF'); assert.equal(SS.parseAsin('https://ca.elegoo.com/products/x'), '');
assert.equal(SS.amazonDpUrl('B0DFPNRJND'), 'https://www.amazon.ca/dp/B0DFPNRJND'); assert.equal(SS.amazonDpUrl('nope'), '');
assert.equal(SS.amazonCartUrl(['B0DFPNRJND']), 'https://www.amazon.ca/gp/aws/cart/add.html?ASIN.1=B0DFPNRJND&Quantity.1=1');
assert.equal(SS.amazonCartUrl([{ asin: 'B0DFPNRJND', qty: 2 }, 'B0CFV55FYF', 'bad']), 'https://www.amazon.ca/gp/aws/cart/add.html?ASIN.1=B0DFPNRJND&Quantity.1=2&ASIN.2=B0CFV55FYF&Quantity.2=1');
assert.equal(SS.amazonCartUrl([]), '');
let L = SS.parseSellerLink('https://www.amazon.ca/dp/B0DFPNRJND?tag=someone-20&ref=x');
assert.deepEqual(L, { seller_key: 'amazon.ca', seller_label: 'Amazon.ca', url: 'https://www.amazon.ca/dp/B0DFPNRJND', asin: 'B0DFPNRJND' });
L = SS.parseSellerLink('https://ca.elegoo.com/products/elegoo-silk-pla-filament-1-75mm-colored-1kg?variant=123&utm_source=x');
assert.equal(L.seller_key, 'elegoo.ca'); assert.equal(L.url, 'https://ca.elegoo.com/products/elegoo-silk-pla-filament-1-75mm-colored-1kg?variant=123');
assert.equal(SS.parseSellerLink('https://us.elegoo.com/products/x').seller_key, 'elegoo.us');
L = SS.parseSellerLink('https://www.shop.example/filament', 'Local shop'); assert.equal(L.seller_key, 'other:shop.example'); assert.equal(L.seller_label, 'Local shop');
assert.equal(SS.parseSellerLink('javascript:alert(1)'), null); assert.equal(SS.parseSellerLink('not a url'), null);
assert.equal(SS.fmtMoney('CAD', 23.99), 'CA$23.99'); assert.equal(SS.fmtMoney('USD', 18.99), 'US$18.99');
// landed cost + the 15% rule (REVIEW.md §5.2 figures; synthetic pairs re-use them, nothing invented)
const caSilk = { currency: 'CAD', price: 23.99, shipping: 20, shipping_known: true, pack_g: 1000, pack_qty: 1 };
const usSilk = { currency: 'USD', price: 18.99, shipping_known: false, pack_g: 1000, pack_qty: 1 };
const amzSilk = { currency: 'CAD', price: '', shipping_known: '', pack_g: 1000, pack_qty: 1 }; // not confirmed: blank
assert.equal(SS.landedTotal(caSilk), 43.99); assert.equal(SS.landedCad(caSilk), 43.99); assert.equal(SS.landedTotal(usSilk), null);
assert.equal(SS.cheaperFlag(amzSilk, caSilk).flag, false); assert.equal(SS.cheaperFlag(amzSilk, usSilk).flag, false);
const amzMatte = { currency: 'CAD', price: 22.99, shipping_known: false, pack_g: 1000, pack_qty: 1 }, caMatte = { currency: 'CAD', price: 24.99, shipping: 20, shipping_known: true, pack_g: 1000, pack_qty: 1 };
assert.equal(SS.cheaperFlag(amzMatte, caMatte).flag, false); assert.equal(SS.cheaperFlag(amzMatte, caMatte).reason, 'shipping unknown');
const A = { currency: 'CAD', price: 43.99, shipping: 0, shipping_known: true, pack_g: 1000, pack_qty: 1 }, B = { currency: 'CAD', price: 22.99, shipping: 0, shipping_known: true, pack_g: 1000, pack_qty: 1 };
const cases = [
  [A, B, true, 'cheaper'], [A, { ...B, shipping_known: false }, false, 'shipping unknown'], [A, { ...B, currency: 'USD', price: 18.99 }, false, 'currency not comparable'],
  [A, { ...B, pack_g: 5000 }, false, 'pack size differs'], [A, { ...B, pack_qty: 2 }, false, 'pack size differs'], [A, { ...B, currency: 'USD', price: 18.99, cad_total: 22.99 }, true, 'cheaper'],
  [A, { ...B, price: 43.99 }, false, 'not 15% cheaper'], [{ ...A, shipping_known: 'TRUE' }, { ...B, shipping_known: 'true' }, true, 'cheaper'], [null, B, false, 'missing offer']];
for (const [a, b, want, why] of cases) { const f = SS.cheaperFlag(a, b); assert.equal(f.flag, want, why); assert.equal(f.reason, why); }
assert.equal(SS.cheaperFlag(A, B).pct, 47.7);
// parity: Code.gs implements the same rule server-side (cheaper_flags in the `prices` response)
{ const vm = await import('node:vm'); const code = fs.readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8'); const ctx = {}; vm.createContext(ctx); vm.runInContext(code, ctx);
  for (const [a, b, want] of cases) assert.equal(ctx.cheaper_(a, b) !== null, want, 'Code.gs parity'); assert.equal(ctx.cheaper_(A, B), 47.7); }
console.log('v4 lib tests passed');
// legacy plans from Joe's real rows
const rf = process.argv[2]; const rows = rf && fs.existsSync(rf) ? JSON.parse(fs.readFileSync(rf, 'utf8')).rows : [];
const plans = rows.map(SS.legacyPlan).filter(Boolean);
console.log('legacy rows planned:', plans.length, 'of', rows.length);
for (const p of plans) console.log(`${p.id.padEnd(13)} ${p.brand.padEnd(9)} nominal ${String(p.nominal).padStart(4)}${p.nominalGuessed ? '*' : ' '} gross ${String(p.gross).padStart(4)} tare ${p.tare.g} (${p.tare.type || '?'}/${p.tare.src}) -> net ${String(p.calc.net).padStart(6)} g ${String(p.calc.pct).padStart(5)}% ${String(p.calc.metres).padStart(6)} m ${p.calc.warnings.length ? '⚠ ' + p.calc.warnings[0].slice(0, 50) : ''}`);
console.log('lib tests passed');

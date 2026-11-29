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
// legacy plans from Joe's real rows
const rf = process.argv[2]; const rows = rf && fs.existsSync(rf) ? JSON.parse(fs.readFileSync(rf, 'utf8')).rows : [];
const plans = rows.map(SS.legacyPlan).filter(Boolean);
console.log('legacy rows planned:', plans.length, 'of', rows.length);
for (const p of plans) console.log(`${p.id.padEnd(13)} ${p.brand.padEnd(9)} nominal ${String(p.nominal).padStart(4)}${p.nominalGuessed ? '*' : ' '} gross ${String(p.gross).padStart(4)} tare ${p.tare.g} (${p.tare.type || '?'}/${p.tare.src}) -> net ${String(p.calc.net).padStart(6)} g ${String(p.calc.pct).padStart(5)}% ${String(p.calc.metres).padStart(6)} m ${p.calc.warnings.length ? '⚠ ' + p.calc.warnings[0].slice(0, 50) : ''}`);
console.log('lib tests passed');

// Photo estimate: area maths, presets, confidence rules, parsing of model replies, capacity chips, unusable photos.
// Plain node, no dependencies: node tests/test-photo-estimate.mjs
import { createRequire } from 'node:module'; import fs from 'node:fs'; import assert from 'node:assert';
const require = createRequire(import.meta.url); const SS = require('../lib.js');
SS.init(JSON.parse(fs.readFileSync(new URL('../data/spooldata.json', import.meta.url), 'utf8')));
const near = (a, b, e = 0.002, m = '') => assert(Math.abs(a - b) <= e, `${m} ${a} !~ ${b}`);
let n = 0; const t = (name, fn) => { fn(); n++; };

t('area maths', () => {
  near(SS.fillFraction(0.85, 0.45, 0.85), 1);                 // full
  near(SS.fillFraction(0.45, 0.45, 0.85), 0);                 // empty: winding = hub
  const half = Math.sqrt((0.85 ** 2 + 0.45 ** 2) / 2);         // half the annulus area, not half the radius
  near(SS.fillFraction(half, 0.45, 0.85), 0.5);
  assert(SS.fillFraction(0.65, 0.45, 0.85) < 0.5, 'halfway in diameter is less than half the filament');
  assert.equal(SS.fillFraction(0.40, 0.45, 0.85), 0);         // hub >= wound gives 0
  assert.equal(SS.fillFraction(0.45, 0.50, 0.85), 0);
  assert.equal(SS.fillFraction(0.99, 0.45, 0.85), 1);         // clamped at full
  assert.equal(SS.fillFraction(0.7, 0.9, 0.85), 0);           // nonsense preset (full <= hub)
  assert.equal(SS.fillFraction(NaN, 0.45, 0.85), 0);
  // units do not matter: mm give the same answer as ratios
  near(SS.fillFraction(150, 90, 170), SS.fillFraction(0.75, 0.45, 0.85));
});

t('presets are physically sane', () => {
  const keys = SS.REEL_PRESETS.map(p => p.key);
  for (const k of ['elegoo-1kg-plastic', 'elegoo-1kg-cardboard', 'elegoo-250', 'generic-1kg', 'generic-250', 'generic-500', 'generic-2kg', 'generic-3kg']) assert(keys.includes(k), k);
  for (const p of SS.REEL_PRESETS) {
    assert(p.bore < p.hub && p.hub < p.full && p.full < p.flange, `${p.key}: bore < hub < full < flange`);
    assert(p.full <= p.flange - 6, `${p.key}: a full reel is not read as 100% of the flange`);
    assert(p.inner < p.width, p.key);
    const hr = p.hub / p.flange, fr = p.full / p.flange;
    assert(hr > 0.3 && hr < 0.7 && fr > 0.6 && fr < 0.97, `${p.key} ratios ${hr} ${fr}`);
    assert(Array.isArray(p.verified), p.key);
  }
  const e = SS.REEL_PRESETS.find(p => p.key === 'elegoo-250'); assert.equal(e.flange, 125); assert.equal(e.bore, 55); // Elegoo spec
  assert.equal(SS.REEL_PRESETS.find(p => p.key === 'elegoo-1kg-plastic').bore, 72);                              // Elegoo wiki
  assert.equal(SS.pickPreset({ capacity_g: 250, brand: 'ELEGOO' }).key, 'elegoo-250');
  assert.equal(SS.pickPreset({ capacity_g: 250, brand: 'Sunlu' }).key, 'generic-250');
  assert.equal(SS.pickPreset({ capacity_g: 1000, brand: 'Elegoo', reel_type: 'cardboard' }).key, 'elegoo-1kg-cardboard');
  assert.equal(SS.pickPreset({ capacity_g: 1000, brand: 'Elgoo' }).key, 'elegoo-1kg-plastic');
  assert.equal(SS.pickPreset({ capacity_g: 1000 }).key, 'generic-1kg');
  assert.equal(SS.pickPreset({ capacity_g: 500 }).key, 'generic-500');
  assert.equal(SS.pickPreset({ capacity_g: 2000 }).key, 'generic-2kg');
  assert.equal(SS.pickPreset({ capacity_g: 3000 }).key, 'generic-3kg');
  assert.equal(SS.pickPreset({ reel_size: 'mini' }).key, 'generic-250');
  assert.equal(SS.pickPreset({}).key, 'generic-1kg');
});

const good = (o = {}) => Object.assign({ brand: 'ELEGOO', material: 'PLA', color: 'White', net_weight_g: 1000, reel_visible: true, spool_count: 1, view: 'side', flanges_visible: true, filament_visible: true,
  reel_type: 'plastic', reel_size: 'standard', wound_ratio: 0.8, hub_ratio: 0.44, fill_look: 'most', fill_confidence: 'high', unusable_reason: null, fill_note: 'Side view.' }, o);

t('parsing garbage, partial and out-of-range replies', () => {
  for (const bad of [null, undefined, 'text', 42, [], {}, { brand: 'Elegoo' }]) { const g = SS.parseGeometry(bad); assert.equal(g.usable, false, JSON.stringify(bad)); assert.equal(g.code, 'no_reply'); }
  assert.equal(SS.parseGeometry(good({ wound_ratio: null })).usable, false);
  assert.equal(SS.parseGeometry(good({ wound_ratio: 'about half' })).usable, false);
  assert.equal(SS.parseGeometry(good({ wound_ratio: 1.3 })).code, 'bad_numbers');
  assert.equal(SS.parseGeometry(good({ wound_ratio: -0.2 })).code, 'bad_numbers');
  assert.equal(SS.parseGeometry(good({ hub_ratio: 1.2 })).code, 'bad_numbers');
  assert.equal(SS.parseGeometry(good({ hub_ratio: 0.97 })).code, 'bad_numbers');
  assert.equal(SS.parseGeometry(good({ wound_ratio: 0.3, hub_ratio: 0.5 })).code, 'bad_numbers');  // winding inside the hub
  let g = SS.parseGeometry(good({ wound_ratio: 0.43, hub_ratio: 0.45 })); assert(g.usable && g.wound === 0.45 && g.clamped, 'a hair under the hub = empty');
  g = SS.parseGeometry(good({ wound_ratio: 1.04 })); assert(g.usable && g.wound === 1 && g.clamped);
  g = SS.parseGeometry(good({ wound_ratio: '0,8', hub_ratio: '0.44' })); assert(g.usable && g.wound === 0.8 && g.hub === 0.44, 'string numbers');
  g = SS.parseGeometry(good({ view: 'sideways', fill_confidence: 'very', fill_look: 'lots', reel_type: 'metal', reel_size: 'huge' }));
  assert.equal(g.view, 'unclear'); assert.equal(g.usable, false); // unknown view -> cannot judge edges
  g = SS.parseGeometry(good({ fill_confidence: 'very', fill_look: 'lots', reel_type: 'metal', reel_size: 'huge' }));
  assert.equal(g.conf, 'low'); assert.equal(g.look, 'unknown'); assert.equal(g.reel_type, 'unknown'); assert.equal(g.reel_size, 'unknown');
  assert.equal(SS.parseGeometry(good({ hub_ratio: null })).hub, null);
  assert(SS.parseGeometry(good({ fill_note: 'x'.repeat(999) })).note.length <= 240);
});

t('unusable photos give no number', () => {
  const cases = [
    [good({ reel_visible: false, reel_type: 'none', wound_ratio: null, unusable_reason: 'no_reel' }), 'no_reel'],   // loose refill coil
    [good({ reel_type: 'none', wound_ratio: 0.9 }), 'no_reel'],                                                     // model gave a ratio anyway
    [good({ flanges_visible: false }), 'no_edges'],
    [good({ unusable_reason: 'blurry', wound_ratio: 0.7 }), 'blurry'],
    [good({ filament_visible: false, wound_ratio: null }), 'hidden'],
    [good({ unusable_reason: 'hidden' }), 'hidden'],
    [good({ view: 'unclear' }), 'no_edges'],
    [good({ wound_ratio: 1.5 }), 'bad_numbers'],
    [{}, 'no_reply'],
  ];
  for (const [raw, code] of cases) {
    const e = SS.photoEstimate(raw, { spool: { net_weight_g: 1000 } });
    assert.equal(e.usable, false, code); assert.equal(e.code, code);
    assert.equal(e.grams, null); assert.equal(e.low, null); assert.equal(e.high, null); assert.equal(e.pct, null); assert.equal(e.metres, null);
    assert(e.reason && e.reason.length > 20, 'plain-words reason');
  }
  assert(/reel edges/.test(SS.UNUSABLE.no_edges) && /straight-on/.test(SS.UNUSABLE.no_edges));
  assert.equal(SS.rescaleEstimate(SS.photoEstimate({}, {}), 250).usable, false);
  assert(/set by hand to 300 g/.test(SS.estimateLabel(SS.photoEstimate({}, {}), 300)));
});

t('estimate: grams, range, metres', () => {
  const e = SS.photoEstimate(good(), { spool: { net_weight_g: 1000, material: 'PLA', diameter_mm: 1.75 } });
  assert(e.usable); assert.equal(e.preset.key, 'elegoo-1kg-plastic'); assert.equal(e.capacity.source, 'label');
  const want = SS.fillFraction(0.8, 0.44, e.preset.full / e.preset.flange);
  near(e.fraction, want, 0.001); assert.equal(e.grams % 5, 0); near(e.grams, want * 1000, 5);
  assert(e.low <= e.grams && e.grams <= e.high && e.high - e.low >= 20, `range ${e.low}-${e.high}`);
  assert.equal(e.metres, SS.remainingMetres({ material: 'PLA', diameter_mm: 1.75 }, e.grams)); assert(e.metres > 0);
  assert.equal(e.confidence, 'high');
  // full and empty reels
  assert.equal(SS.photoEstimate(good({ wound_ratio: 0.95 }), {}).grams, 1000);
  assert.equal(SS.photoEstimate(good({ wound_ratio: 0.44 }), {}).grams, 0);
  // capacity is filament only (no reel weight): a full 250 g reel is 250 g
  assert.equal(SS.photoEstimate(good({ net_weight_g: 250, wound_ratio: 0.95, hub_ratio: 0.6 }), {}).grams, 250);
  // missing hub -> preset hub
  const nh = SS.photoEstimate(good({ hub_ratio: null }), {}); assert(nh.usable); near(nh.hubUsed, nh.preset.hub / nh.preset.flange, 0.001);
  // low confidence -> wider range than high
  const lo = SS.photoEstimate(good({ fill_confidence: 'low' }), {});
  assert(lo.high - lo.low > e.high - e.low, 'low confidence widens the range');
  // winding past the preset full: 100%, but the range still allows less
  const over = SS.photoEstimate(good({ wound_ratio: 0.92, fill_confidence: 'medium' }), {}); assert.equal(over.grams, 1000); assert(over.low < 950, 'range below full');
  // "looks empty" + winding within noise of the hub snaps to 0; the range keeps some slack
  const em = SS.photoEstimate(good({ wound_ratio: 0.5, hub_ratio: 0.45, fill_look: 'empty', fill_confidence: 'low' }), {});
  assert.equal(em.grams, 0); assert(em.snapEmpty && em.high > 0);
  assert(SS.photoEstimate(good({ wound_ratio: 0.6, hub_ratio: 0.45, fill_look: 'empty' }), {}).grams > 0, 'no snap when the gap is real');
  // label
  assert.equal(SS.estimateLabel(e, e.grams), `photo estimate (~${e.grams} g, high confidence)`);
  assert(/nudged to 600 g/.test(SS.estimateLabel(e, 600)));
});

t('confidence downgrade rules', () => {
  const conf = o => SS.photoEstimate(good(o), { spool: { net_weight_g: 1000 } }).confidence;
  assert.equal(conf({}), 'high');
  assert.equal(conf({ view: 'front' }), 'high');
  assert.equal(conf({ view: 'angled' }), 'medium');                       // angled caps at medium
  assert.equal(conf({ hub_ratio: 0.75 }), 'medium');                      // hub far outside the preset
  assert.equal(conf({ wound_ratio: 1.03 }), 'medium');                    // clamped
  assert.equal(conf({ wound_ratio: 0.5, fill_look: 'full' }), 'medium');  // look disagrees with the maths
  assert.equal(conf({ spool_count: 4 }), 'medium');
  assert.equal(conf({ fill_confidence: 'medium', view: 'angled', spool_count: 3 }), 'low');
  assert.equal(conf({ fill_confidence: 'low' }), 'low');
  assert.equal(conf({ fill_confidence: 'low', spool_count: 2 }), 'low');  // never below low
  // capacity not on the label and no spool on file -> at most medium
  assert.equal(SS.photoEstimate(good({ net_weight_g: null }), {}).confidence, 'medium');
  assert.equal(SS.photoEstimate(good({ net_weight_g: null }), { spool: { net_weight_g: 1000 } }).confidence, 'high');
  // label disagrees with the spool on file
  const mm = SS.photoEstimate(good({ net_weight_g: 250 }), { spool: { net_weight_g: 1000 } });
  assert.deepEqual(mm.capacity.mismatch, { label: 250, spool: 1000 }); assert.equal(mm.confidence, 'medium');
  const r = SS.estimateConfidence({ modelConf: 'high', view: 'angled', hubOff: true, spools: 1, capSource: 'label' });
  assert.equal(r.level, 'low'); assert(r.why.length >= 2);
  // implausible hub is blended toward the preset, not trusted blindly
  const odd = SS.photoEstimate(good({ hub_ratio: 0.8, wound_ratio: 0.85 }), {});
  assert(odd.hubOff && odd.hubUsed < 0.8 && odd.hubUsed > 0.44);
});

t('capacity and chips', () => {
  assert.deepEqual(SS.capacityChips(1000).map(c => c.g), [250, 500, 1000, 2000]);
  assert.deepEqual(SS.capacityChips(1000).filter(c => c.on).map(c => c.label), ['1 kg']);
  assert.deepEqual(SS.capacityChips(750).map(c => c.g), [250, 500, 750, 1000, 2000]);
  assert.equal(SS.capacityChips(3000).find(c => c.on).label, '3 kg');
  assert.equal(SS.capacityChips('').filter(c => c.on).length, 0);
  assert.equal(SS.capacityChips(250)[0].label, '250 g');
  let c = SS.resolveCapacity({ label_g: 1000, spool_g: 250 }); assert.equal(c.g, 1000); assert.equal(c.source, 'label'); assert(c.mismatch);
  c = SS.resolveCapacity({ label_g: 2500 }); assert.equal(c.g, 2500); // a plausible printed size is kept
  c = SS.resolveCapacity({ label_g: 1003 }); assert.equal(c.g, 1000); // snapped to the standard size
  c = SS.resolveCapacity({ label_g: null, spool_g: 250 }); assert.equal(c.g, 250); assert.equal(c.source, 'spool');
  c = SS.resolveCapacity({ label_g: 'abc', spool_g: '', reel_size: 'mini' }); assert.equal(c.g, 250); assert.equal(c.source, 'reel');
  c = SS.resolveCapacity({ reel_size: 'large' }); assert.equal(c.g, 2000);
  c = SS.resolveCapacity({}); assert.equal(c.g, 1000); assert.equal(c.source, 'default');
  c = SS.resolveCapacity({ label_g: 1000, override: 2000 }); assert.equal(c.g, 2000); assert.equal(c.source, 'chosen');
  c = SS.resolveCapacity({ label_g: 3, spool_g: 99999 }); assert.equal(c.source, 'default');       // nonsense ignored
  // chip tap: the fraction stays, the grams scale
  const e = SS.photoEstimate(good({ net_weight_g: 1000 }), {}), e2 = SS.rescaleEstimate(e, 250);
  near(e2.grams, e.grams / 4, 5, 'rescale'); assert.equal(e2.capacity.g, 250); assert.equal(e2.capacity.source, 'chosen'); assert.equal(e2.fraction, e.fraction);
  assert(e2.low <= e2.grams && e2.grams <= e2.high);
  assert.equal(SS.rescaleEstimate(e, 0), e);
  // capacity from the chips in the estimate call itself
  assert.equal(SS.photoEstimate(good(), { capacity_g: 2000 }).capacity.g, 2000);
  assert.equal(SS.photoEstimate(good(), { capacity_g: 2000 }).preset.key, 'generic-2kg');
});

console.log(`test-photo-estimate: ${n} groups passed`);

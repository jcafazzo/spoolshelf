#!/usr/bin/env python3
"""Build data/spooldata.json: a trimmed snapshot of empty-spool weights and filament densities.

Sources (see data/SOURCES.md):
  sdb  SpoolmanDB (Donkie/SpoolmanDB, MIT) - https://donkie.github.io/SpoolmanDB/filaments.json
  tes  The Empty Spool community database  - https://theemptyspool.cc/  (whitelisted brands, weights only)
  v    manufacturer specification pages
usage: build-spooldata.py <filaments.json> <materials.json> <emptyspool.txt> > data/spooldata.json
"""
import json, re, sys, collections, statistics, datetime

fil = json.load(open(sys.argv[1])); mats = json.load(open(sys.argv[2])); tes_txt = open(sys.argv[3]).read()
key = lambda s: re.sub(r'[^a-z0-9]', '', (s or '').lower())

# ---- SpoolmanDB: mode of spool_weight per (manufacturer, nominal weight, spool type)
groups = collections.defaultdict(list)
for f in fil:
    if f.get('spool_weight') and f.get('weight'):
        groups[(f['manufacturer'], int(round(f['weight'])), f.get('spool_type') or None)].append(round(f['spool_weight']))
spools = []
brand_names = {}
for (m, w, t), v in groups.items():
    c = collections.Counter(v).most_common(1)[0]
    brand_names.setdefault(key(m), m)
    spools.append({'b': m, 's': w, 't': t, 'g': c[0], 'n': len(v), 'src': 'sdb', 'lo': min(v), 'hi': max(v)})
for f in fil: brand_names.setdefault(key(f['manufacturer']), f['manufacturer'])

# ---- The Empty Spool: gap-fill for brands people ask about (weights are facts; attribution kept)
WL = ['Elegoo','Bambu Lab','PolyMaker','eSUN','Sunlu','Prusament','Overture','Hatchbox','Creality','Jayo','Inland','Eryone','Anycubic','Kingroon','Amazon Basics','Geeetech','Flashforge','Snapmaker','Qidi','Tinmorry','Siraya Tech','3D Jake','Eibos','EasyThreed','MatterHackers','Sainsmart','Ziro','Voxelab','Atomic Filament','Paramount 3D','Numakers']
wl = {key(x) for x in WL}
for line in tes_txt.splitlines():
    p = [x.strip() for x in line.strip().strip('|').split('|')]
    if len(p) < 4 or not p[2].endswith(' g') or not re.match(r'^\d+ g$', p[2]): continue
    brand, label, empty = p[0], re.sub(r'\s*(📷 Photo( ↗)?)\s*', ' ', p[1]).strip(), int(p[2].split()[0])
    if key(brand) not in wl: continue
    m = re.match(r'^(?:[\w\s+\-]*?)?(\d+(?:\.\d+)?)\s*(kg|g)\b', label)
    if not m:
        m = re.search(r'(\d+(?:\.\d+)?)\s*(kg|g)\b', label)
    if not m: continue
    size = round(float(m.group(1)) * (1000 if m.group(2) == 'kg' else 1))
    low = label.lower()
    t = 'cardboard' if 'cardboard' in low else ('plastic' if ('plastic' in low or 'spool' in low or 'hyper' in low or 'reusable' in low) else None)
    canon = brand_names.get(key(brand), brand)
    spools.append({'b': canon, 's': size, 't': t, 'g': empty, 'n': 1, 'src': 'tes', 'l': label})

# ---- Manufacturer specifications (best evidence: beats community numbers)
spools.append({'b': 'ELEGOO', 's': 250, 't': 'plastic', 'g': 60, 'n': 1, 'src': 'v', 'lo': 55, 'hi': 65, 'l': 'Mini 250 g spool, 55 mm bore / 125 mm OD (spec: 60 g +/-5 g)'})

# ---- Densities (g/cm3): SpoolmanDB medians over the filament entries, ranges as seen there
def dens(pred):
    v = [f['density'] for f in fil if f.get('density') and pred(f)]
    return {'d': round(statistics.median(v), 2), 'lo': min(v), 'hi': max(v), 'n': len(v)} if v else None
nm = lambda f: (f.get('material') or '').upper()
nn = lambda f: (f.get('name') or '').lower()
D = {
  'PETG-CF':   dens(lambda f: nm(f) == 'PETG-CF'),
  'PLA-CF':    dens(lambda f: nm(f) == 'PLA-CF'),
  'PLA Silk':  dens(lambda f: nm(f) == 'PLA' and ('silk' in nn(f) or f.get('finish') == 'silk')),
  'PLA Wood':  dens(lambda f: (nm(f) in ('WOOD', 'PLA+WOOD')) or (nm(f) == 'PLA' and 'wood' in nn(f))),
  'PLA+':      dens(lambda f: nm(f) == 'PLA+'),
  'PLA':       dens(lambda f: nm(f) == 'PLA'),
  'PETG':      dens(lambda f: nm(f) == 'PETG'),
  'ABS':       dens(lambda f: nm(f) in ('ABS', 'ABS+')),
  'ASA':       dens(lambda f: nm(f) == 'ASA'),
  'TPU':       dens(lambda f: nm(f).startswith('TPU')),
  'PA':        dens(lambda f: nm(f) in ('PA', 'NYLON')),
  'PC':        dens(lambda f: nm(f) == 'PC'),
  'PCTG':      dens(lambda f: nm(f) == 'PCTG'),
  'HIPS':      dens(lambda f: nm(f) == 'HIPS'),
  'PVA':       dens(lambda f: nm(f) == 'PVA'),
}
densities = {k: v for k, v in D.items() if v}

# generic fallbacks: median tare per (size bucket, type)
def bucket(s): return 250 if s <= 300 else 500 if s <= 600 else 750 if s <= 850 else 1000 if s <= 1300 else 2000 if s <= 2600 else 5000
gen = collections.defaultdict(list)
for s in spools:
    if s['src'] in ('sdb', 'tes'): gen[(bucket(s['s']), s['t'] or 'any')].append(s['g'])
generic = [{'s': k[0], 't': k[1], 'g': round(statistics.median(v)), 'n': len(v)} for k, v in sorted(gen.items())]

NICE = {'elegoo':'Elegoo','esun':'eSUN','bambulab':'Bambu Lab','polymaker':'Polymaker','sunlu':'Sunlu','jayo':'Jayo','anycubic':'Anycubic','qiditech':'QIDI Tech','qidi':'QIDI Tech','geeetech':'Geeetech','flashforge':'Flashforge','amazonbasics':'Amazon Basics','prusament':'Prusament','overture':'Overture','hatchbox':'Hatchbox','creality':'Creality','inland':'Inland','eryone':'Eryone','kingroon':'Kingroon','snapmaker':'Snapmaker','tinmorry':'Tinmorry','3djake':'3DJake'}
for x in spools: x['b'] = NICE.get(key(x['b']), x['b'])
brand_names = {k: NICE.get(k, v) for k, v in brand_names.items()}
spools.sort(key=lambda x: (key(x['b']), x['s'], x['t'] or '', x['src']))
out = {
  'built': datetime.date.today().isoformat(),
  'attribution': 'Empty-spool weights: SpoolmanDB (https://github.com/Donkie/SpoolmanDB, MIT licence, (c) 2024 Donkie and contributors), gap-filled for popular brands from The Empty Spool community database (https://theemptyspool.cc/) and manufacturer specifications. Community-reported values: weigh your own empty spool for precision.',
  'sources': {'sdb': 'SpoolmanDB (MIT)', 'tes': 'The Empty Spool (community)', 'v': 'Manufacturer specification'},
  'brands': sorted(set(brand_names.values()) | {s['b'] for s in spools}, key=str.lower),
  'spools': spools, 'generic': generic, 'densities': densities,
  'packaging': {'desiccant_small_g': 3, 'desiccant_med_g': 5, 'desiccant_large_g': 20, 'vacuum_bag_g': 22,
                'note': 'Retail 1 kg desiccant packets are typically 2-5 g (eSun kit: 3 g, OzFDM: 5 g, rechargeable: 2 g); drybox sachets 20-50 g; a 1 kg vacuum bag about 22 g (10 bags = 220 g). Weigh yours if the bag stays on.'},
}
json.dump(out, sys.stdout, separators=(',', ':'), ensure_ascii=False)
print(len(spools), 'spool rows;', len(out['brands']), 'brands;', 'densities:', {k: v['d'] for k, v in densities.items()}, file=sys.stderr)

// v4 cases for apps-script/Code.gs. Run through tests/test-codegs.mjs (shares its spreadsheet mock).
// Prices: only figures from REVIEW.md §5.2 are used. Where a test needs a "cheaper" case it uses a
// synthetic product key (test|...) and re-uses those same figures, so no price here is invented.
import assert from 'node:assert';

export function run({ book, get, post, props }) {
  const T = 'fixture-token-for-tests-only'; // not a real token
  const hdr = n => book[n].data[0];
  const rowOf = id => get({}).rows.find(x => x.id === id);
  const offer = (pk, sk) => get({ action: 'offers' }).offers.find(o => o.product_key === pk && o.seller_key === sk);
  const usageN = () => get({ action: 'usage' }).usage.length;

  // ---- schema: additive, idempotent, new tabs, settings default
  assert.equal(post({ action: 'migrate' }).added.length, 0, 'migrate stays idempotent');
  for (const t of ['Usage', 'Products', 'Offers', 'Settings']) assert(book[t], t + ' tab created');
  assert.deepEqual(hdr('Spools').slice(0, 12), ['id','brand','material','color','finish','diameter_mm','net_weight_g','remaining_g','slot','printer_label','notes','updated_at']);
  assert.equal(hdr('Spools')[12], 'tare_g'); // v3 columns stay where they were
  for (const c of ['tray','status','emptied_at','est_source','last_used_at','hex','product_key','low_threshold_g','suspect_note']) assert(hdr('Spools').includes(c), c);
  assert.deepEqual(hdr('Usage').slice(0, 14), ['id','job_id','tray','spool_id','grams','grams_source','outcome','job_name','started_at','ended_at','slicer_tool','source','status','note']);
  let L = get({});
  assert.equal(L.version, 4); assert.equal(L.settings.default_low_g, 100); assert.equal(L.schema_ok, true); assert.equal(L.bot_token_set, false);
  assert(Array.isArray(L.products) && Array.isArray(L.offers));

  // ---- bot-only actions need BOT_TOKEN
  const job = { action: 'usage', job_id: 'c0a1-task-uuid', job_name: 'MotherlandCalls245_Body_008_T2.gcode', tray: 0, slicer_tool: 'T2',
    grams: 116.66, grams_source: 'slicer_header', outcome: 'complete', fraction: 1.0, started_at: '2026-11-30T02:44:56Z', ended_at: '2026-12-01T02:26:11Z',
    printer_tray: { material: 'PLA', subtype: 'Silk', hex: '#FFFFFF', brand: 'ELEGOO' } };
  let r = post({ ...job, token: 'anything' }); assert.equal(r.ok, false); assert.equal(r.error, 'unauthorized', 'no token configured -> unauthorized');
  props.BOT_TOKEN = T;
  assert.equal(get({}).bot_token_set, true);
  assert.equal(post(job).error, 'unauthorized', 'missing token');
  assert.equal(post({ ...job, token: T.replace('f', 'g') }).error, 'unauthorized', 'wrong token');
  assert.equal(post({ action: 'prices', checked_at: '2026-12-01T18:00:00Z', items: [{ product_key: 'x', seller_key: 'y', price: 1 }] }).error, 'unauthorized');
  assert.equal(usageN(), 0); assert.equal(get({ action: 'offers' }).offers.length, 0);

  // ---- spools + exclusive trays
  const add = s => { const x = post({ action: 'upsert', spool: s }); assert(x.ok, x.error); return x.id; };
  const silk = add({ brand: 'Elegoo', material: 'PLA', color: 'White', finish: 'Silk', net_weight_g: 1000, remaining_g: 292, last_weighed_at: '2026-11-29T02:02:22Z', tray: 0, hex: '#FFFFFF', product_key: 'elegoo|pla|silk|white' });
  const silver = add({ material: 'PLA', color: 'Silver', finish: 'Silk', net_weight_g: 1000, remaining_g: 1000 }); // placeholder, never weighed
  const ruby = add({ brand: 'Elegoo', material: 'PLA', color: 'Ruby Red', net_weight_g: 250, remaining_g: 58, slot: 'CANVAS slot 1 (tray 0)' });
  assert.equal(rowOf(silk).status, 'active'); assert.equal(rowOf(silk).tray, 0);
  r = post({ action: 'assign_tray', id: silver, tray: 0 }); assert(r.ok); assert.deepEqual(r.cleared, [silk]);
  assert.equal(rowOf(silk).tray, ''); assert.equal(rowOf(silver).tray, 0);
  post({ action: 'assign_tray', id: silk, tray: 0 }); post({ action: 'assign_tray', id: silver, tray: 1 });
  assert.equal(rowOf(silk).tray, 0); assert.equal(rowOf(silver).tray, 1);
  assert.equal(get({}).rows.filter(x => x.tray === 0).length, 1, 'one spool per tray');
  r = post({ action: 'assign_tray', id: ruby, tray: 3 }); assert.equal(rowOf(ruby).slot, '', 'tray replaces the free-text slot');
  post({ action: 'assign_tray', id: ruby, tray: '' }); assert.equal(rowOf(ruby).tray, '');
  assert.equal(post({ action: 'assign_tray', id: silk, tray: 4 }).ok, false);
  assert.equal(post({ action: 'upsert', spool: { id: ruby, tray: 7 } }).ok, false);

  // ---- usage: applied, duplicate no-op, undo
  r = post({ ...job, token: T });
  assert(r.ok, r.error); assert.equal(r.status, 'applied'); assert.equal(r.spool_id, silk); assert.equal(r.remaining_g, 175.34);
  assert.equal(r.low, false); assert.equal(r.below_zero, false); assert.equal(r.threshold_g, 100);
  let s = rowOf(silk); assert.equal(s.est_source, 'printed'); assert.equal(s.last_used_at, job.ended_at); assert.equal(s.remaining_g, 175.34);
  let u = get({ action: 'usage', spool_id: silk }).usage; assert.equal(u.length, 1);
  assert.equal(u[0].slicer_tool, 'T2'); assert.equal(u[0].tray, 0); assert.equal(u[0].source, 'bot'); assert.equal(u[0].grams, 116.66);
  r = post({ ...job, token: T }); assert(r.ok && r.duplicate, 'replay is a no-op'); assert.equal(r.remaining_g, 175.34);
  assert.equal(usageN(), 1); assert.equal(rowOf(silk).remaining_g, 175.34);
  r = post({ action: 'undo_usage', id: u[0].id }); assert(r.ok); assert.equal(r.remaining_g, 292);
  assert.equal(get({ action: 'usage' }).usage[0].status, 'undone');
  assert(post({ action: 'undo_usage', id: u[0].id }).already, 'undo twice is harmless'); assert.equal(rowOf(silk).remaining_g, 292);
  assert(post({ ...job, token: T }).duplicate, 'an undone job is still a duplicate');

  // partial job: fraction * grams
  r = post({ ...job, token: T, job_id: 'failed-job', outcome: 'failed', grams: 100, fraction: 0.5 }); assert.equal(r.remaining_g, 242);
  post({ action: 'undo_usage', id: r.usage_id });
  assert.equal(post({ ...job, token: T, job_id: 'bad', grams: -1 }).ok, false);
  assert.equal(post({ ...job, token: T, job_id: 'bad', tray: '' }).ok, false);

  // ---- negative remaining is kept in the sheet (UI shows "~0 g (estimate)" and keeps the spool active)
  r = post({ ...job, token: T, job_id: 'big-job', grams: 400 });
  assert.equal(r.remaining_g, -108); assert.equal(r.below_zero, true); assert.equal(r.low, true);
  s = rowOf(silk); assert.equal(s.remaining_g, -108); assert.equal(s.status, 'active'); assert.equal(s.tray, 0);
  const bigId = r.usage_id;

  // ---- unmatched: empty tray, material mismatch, colour mismatch
  r = post({ ...job, token: T, job_id: 'j-empty-tray', tray: 2, grams: 5 });
  assert.equal(r.status, 'unmatched'); assert.equal(r.spool_id, ''); assert.equal(r.low, false);
  r = post({ ...job, token: T, job_id: 'j-petg', tray: 1, grams: 10, printer_tray: { material: 'PETG', hex: '#898989' } });
  assert.equal(r.status, 'unmatched'); assert.equal(rowOf(silver).remaining_g, 1000);
  const unmatchedId = r.usage_id;
  r = post({ ...job, token: T, job_id: 'j-black', tray: 0, grams: 1, printer_tray: { material: 'PLA', hex: '#111111' } });
  assert.equal(r.status, 'unmatched', 'hex far from the spool colour'); assert.equal(rowOf(silk).remaining_g, -108);
  const un = get({ action: 'usage' }).usage.filter(x => x.status === 'unmatched'); assert.equal(un.length, 3);
  // PLA+ in the printer still matches a PLA spool; hex learned when the spool had none
  r = post({ ...job, token: T, job_id: 'j-silver', tray: 1, grams: 1.36, printer_tray: { material: 'PLA+', hex: '#898989' } });
  assert.equal(r.status, 'applied'); assert.equal(rowOf(silver).hex, '#898989');
  assert.equal(rowOf(silver).est_source, 'unknown', 'deducting from a never-set placeholder keeps it unknown');

  // ---- move_usage: assign unmatched, and wrong spool
  r = post({ action: 'move_usage', id: unmatchedId, to_id: silver, set_tray: true }); assert(r.ok, r.error);
  assert.equal(rowOf(silver).remaining_g, 1000 - 1.36 - 10);
  r = post({ action: 'move_usage', id: bigId, to_id: silver }); assert(r.ok);
  assert.equal(rowOf(silk).remaining_g, 292); assert.equal(rowOf(silver).remaining_g, round(1000 - 1.36 - 10 - 400));
  const moved = get({ action: 'usage' }).usage.find(x => x.id === bigId); assert.equal(moved.spool_id, silver); assert.equal(moved.prev_spool_id, silk);
  post({ action: 'move_usage', id: bigId, to_id: silk }); assert.equal(rowOf(silk).remaining_g, -108);
  post({ action: 'undo_usage', id: bigId }); assert.equal(rowOf(silk).remaining_g, 292);
  assert.equal(post({ action: 'move_usage', id: bigId, to_id: silver }).ok, false, 'cannot move an undone usage');

  // ---- threshold resolution: spool > product > settings default
  assert(post({ action: 'product_upsert', product: { product_key: 'elegoo|pla|silk|white', label: 'ELEGOO PLA Silk White 1 kg', pack_g: 1000, pack_qty: 1, low_threshold_g: 250 } }).ok);
  r = post({ ...job, token: T, job_id: 'j-thr1' }); assert.equal(r.threshold_g, 250); assert.equal(r.low, true); assert.equal(r.remaining_g, 175.34);
  post({ action: 'upsert', spool: { id: silk, low_threshold_g: 150 } });
  r = post({ ...job, token: T, job_id: 'j-thr2', grams: 10 }); assert.equal(r.threshold_g, 150); assert.equal(r.low, false);
  assert(post({ action: 'set_setting', key: 'default_low_g', value: 990 }).ok); assert.equal(get({}).settings.default_low_g, 990);
  r = post({ ...job, token: T, job_id: 'j-thr3', tray: 1, grams: 1, printer_tray: {} }); assert.equal(r.threshold_g, 990); assert.equal(r.low, true);
  post({ action: 'set_setting', key: 'default_low_g', value: 100 });
  assert.equal(post({ action: 'set_setting', key: 'bot_token', value: 1 }).ok, false, 'no secrets via settings');

  // ---- set_status round trip
  const before = rowOf(silk).remaining_g; // 165.34
  r = post({ action: 'set_status', id: silk, status: 'empty' }); assert(r.ok);
  assert.equal(r.previous_tray, 0); assert.equal(r.pre_empty_g, before); assert.equal(r.reorder, true);
  s = rowOf(silk); assert.equal(s.status, 'empty'); assert.equal(s.tray, ''); assert(s.emptied_at); assert.equal(s.remaining_g, 0);
  assert.equal(post({ action: 'assign_tray', id: silk, tray: 0 }).ok, false, 'empties cannot be loaded');
  assert.equal(post({ ...job, token: T, job_id: 'j-after-empty' }).status, 'unmatched', 'an emptied spool no longer receives usage');
  r = post({ action: 'set_status', id: silk, status: 'active', tray: 0 }); assert(r.ok);
  s = rowOf(silk); assert.equal(s.status, 'active'); assert.equal(s.remaining_g, before); assert.equal(s.emptied_at, ''); assert.equal(s.tray, 0); assert(!s.reorder);
  r = post({ action: 'set_status', id: ruby, status: 'retired' }); assert.equal(r.reorder, false); assert.equal(rowOf(ruby).status, 'retired');
  post({ action: 'set_status', id: ruby, status: 'active' }); assert.equal(rowOf(ruby).remaining_g, 58);
  r = post({ action: 'set_status', id: ruby, status: 'empty', reorder: false }); assert.equal(r.reorder, false);
  post({ action: 'set_status', id: ruby, status: 'active' });
  assert.equal(post({ action: 'set_status', id: silk, status: 'gone' }).ok, false);

  // ---- adjust (no scale) writes a manual usage line that can be undone
  const sv = rowOf(silver).remaining_g;
  r = post({ action: 'adjust', id: silver, remaining_g: 500, label: 'about ½' }); assert(r.ok); assert.equal(r.remaining_g, 500);
  assert.equal(rowOf(silver).est_source, 'rough');
  const adj = get({ action: 'usage', spool_id: silver }).usage.find(x => x.id === r.usage_id);
  assert.equal(adj.source, 'manual'); assert.equal(adj.grams, round(sv - 500, 2)); assert.equal(adj.job_name, 'Adjusted: about ½');
  post({ action: 'undo_usage', id: r.usage_id }); assert.equal(rowOf(silver).remaining_g, sv);
  post({ action: 'adjust', id: silver, remaining_g: 500 });

  // ---- restock creates a full active spool from the product and clears the reorder flag
  post({ action: 'set_status', id: silk, status: 'empty' });
  r = post({ action: 'restock', product_key: 'elegoo|pla|silk|white', qty: 1, tray: 0 }); assert(r.ok, r.error); assert.equal(r.ids.length, 1);
  const fresh = rowOf(r.ids[0]);
  assert.equal(fresh.remaining_g, 1000); assert.equal(fresh.est_source, 'new'); assert.equal(fresh.status, 'active'); assert.equal(fresh.tray, 0);
  assert.equal(fresh.color, 'White'); assert.equal(fresh.finish, 'Silk'); assert.equal(fresh.product_key, 'elegoo|pla|silk|white');
  assert(!rowOf(silk).reorder, 'reorder flag cleared'); assert.equal(r.cleared_reorder, 1);
  assert(get({ action: 'products' }).products.find(p => p.product_key === 'elegoo|pla|silk|white').last_restocked_at);

  // ---- prices (REVIEW.md §5.2 figures only)
  const SW = 'elegoo|pla|silk|white', MW = 'elegoo|pla|matte|white';
  const caSilk = { product_key: SW, seller_key: 'elegoo.ca', seller_label: 'ELEGOO CA', url: 'https://ca.elegoo.com/products/elegoo-silk-pla-filament-1-75mm-colored-1kg',
    currency: 'CAD', price: 23.99, shipping: 20.00, shipping_known: true, shipping_note: 'CA$20 under $65; free over $65', in_stock: true, pack_g: 1000, pack_qty: 1, ok: true };
  const usSilk = { product_key: SW, seller_key: 'elegoo.us', seller_label: 'ELEGOO US', url: 'https://us.elegoo.com/products/elegoo-silk-pla-filament-1-75mm-colored-1kg',
    currency: 'USD', price: 18.99, shipping_known: false, pack_g: 1000, pack_qty: 1, ok: true };
  const amzSilk = { product_key: SW, seller_key: 'amazon.ca', asin: 'B0DFPNRJND', url: 'https://www.amazon.ca/dp/B0DFPNRJND', ok: false,
    error: 'buy-box price not confirmed on fetch', currency: 'CAD', pack_g: 1000, pack_qty: 1 };
  r = post({ action: 'prices', token: T, checked_at: '2026-12-01T18:00:00Z', items: [caSilk, usSilk, amzSilk] });
  assert(r.ok, r.error); assert.equal(r.updated, 2); assert.equal(r.skipped_stale, 0); assert.equal(r.failed.length, 1);
  assert.equal(r.failed[0].seller_key, 'amazon.ca'); assert.deepEqual(r.cheaper_flags, []);
  let o = offer(SW, 'elegoo.ca'); assert.equal(o.total, 43.99); assert.equal(o.cad_total, 43.99); assert.equal(o.shipping_known, true); assert.equal(o.checked_at, '2026-12-01T18:00:00Z');
  o = offer(SW, 'elegoo.us'); assert.equal(o.price, 18.99); assert.equal(o.total, '', 'no landed total without known shipping'); assert.equal(o.cad_total, '');
  o = offer(SW, 'amazon.ca'); assert.equal(o.price, '', 'failed check never invents a price'); assert.equal(o.ok, false); assert.equal(o.asin, 'B0DFPNRJND');
  assert.equal(get({ action: 'products' }).products.find(p => p.product_key === SW).asin, 'B0DFPNRJND');

  // newer checked_at wins; equal or older is skipped
  r = post({ action: 'prices', token: T, checked_at: '2026-12-01T18:00:00Z', items: [{ ...caSilk, price: 24.99 }] });
  assert.equal(r.skipped_stale, 1); assert.equal(r.updated, 0); assert.equal(offer(SW, 'elegoo.ca').price, 23.99);
  r = post({ action: 'prices', token: T, items: [{ ...caSilk, price: 24.99, checked_at: '2026-11-30T18:00:00Z' }] });
  assert.equal(r.skipped_stale, 1); assert.equal(offer(SW, 'elegoo.ca').price, 23.99);
  r = post({ action: 'prices', token: T, checked_at: '2026-12-02T18:00:00Z', items: [{ ...caSilk, price: 24.99 }] });
  assert.equal(r.updated, 1); o = offer(SW, 'elegoo.ca'); assert.equal(o.price, 24.99); assert.equal(o.total, 44.99); assert.equal(o.checked_at, '2026-12-02T18:00:00Z');

  // a failed check leaves the last good price standing
  r = post({ action: 'prices', token: T, checked_at: '2026-12-03T18:00:00Z', items: [{ product_key: SW, seller_key: 'elegoo.ca', ok: false, error: 'timeout' }] });
  assert.equal(r.failed.length, 1); o = offer(SW, 'elegoo.ca');
  assert.equal(o.price, 24.99); assert.equal(o.total, 44.99); assert.equal(o.checked_at, '2026-12-02T18:00:00Z'); assert.equal(o.ok, false); assert.equal(o.error, 'timeout'); assert.equal(o.error_at, '2026-12-03T18:00:00Z');
  r = post({ action: 'prices', token: T, checked_at: '2026-12-02T20:00:00Z', items: [caSilk] }); assert.equal(r.skipped_stale, 1, 'older than the failed attempt');
  r = post({ action: 'prices', token: T, checked_at: '2026-12-01T18:00:00Z', items: [{ product_key: SW, seller_key: 'elegoo.ca', price: 'n/a' }] });
  assert.equal(r.skipped_stale, 1);

  // Matte White: Amazon.ca CA$22.99 (shipping not stated for certain) vs ELEGOO CA CA$24.99 + CA$20 -> no badge
  r = post({ action: 'prices', token: T, checked_at: '2026-12-01T18:00:00Z', items: [
    { product_key: MW, seller_key: 'amazon.ca', asin: 'B0CFV55FYF', url: 'https://www.amazon.ca/dp/B0CFV55FYF', currency: 'CAD', price: 22.99, shipping_known: false, shipping_note: 'free delivery listed (first order / shown at checkout)', pack_g: 1000, pack_qty: 1, ok: true },
    { product_key: MW, seller_key: 'elegoo.ca', url: 'https://ca.elegoo.com/products/pla-matte-filament-1-75mm-colored-1kg', currency: 'CAD', price: 24.99, shipping: 20, shipping_known: true, pack_g: 1000, pack_qty: 1, ok: true }] });
  assert.equal(r.updated, 2); assert.deepEqual(r.cheaper_flags, []);

  // 15% rule on a synthetic product (figures reused from §5.2): landed 22.99 vs Amazon 43.99
  const X = 'test|pla|basic|fixture', at = d => `2026-12-0${d}T18:00:00Z`;
  const amzX = { product_key: X, seller_key: 'amazon.ca', currency: 'CAD', price: 43.99, shipping: 0, shipping_known: true, pack_g: 1000, pack_qty: 1 };
  const shopX = { product_key: X, seller_key: 'other:shop.example', currency: 'CAD', price: 22.99, shipping: 0, shipping_known: true, pack_g: 1000, pack_qty: 1 };
  r = post({ action: 'prices', token: T, checked_at: at(1), items: [amzX, shopX] });
  assert.equal(r.cheaper_flags.length, 1); assert.equal(r.cheaper_flags[0].seller_key, 'other:shop.example'); assert.equal(r.cheaper_flags[0].pct_below_amazon, 47.7);
  r = post({ action: 'prices', token: T, checked_at: at(2), items: [{ ...shopX, shipping: '', shipping_known: false }] });
  assert.deepEqual(r.cheaper_flags, [], 'shipping unknown -> no badge');
  r = post({ action: 'prices', token: T, checked_at: at(3), items: [{ ...shopX, currency: 'USD', price: 18.99 }] });
  assert.deepEqual(r.cheaper_flags, [], 'USD without a CAD landed total -> no badge');
  r = post({ action: 'prices', token: T, checked_at: at(4), items: [{ ...shopX, pack_g: 5000 }] });
  assert.deepEqual(r.cheaper_flags, [], 'pack size mismatch -> no badge');
  r = post({ action: 'prices', token: T, checked_at: at(5), items: [{ ...shopX, currency: 'USD', price: 18.99, cad_total: 22.99 }] });
  assert.equal(r.cheaper_flags.length, 1, 'USD with a stated CAD landed total can badge');
  r = post({ action: 'prices', token: T, checked_at: at(6), items: [{ ...amzX, shipping_known: false, shipping: '' }] });
  assert.deepEqual(r.cheaper_flags, [], 'Amazon shipping unknown -> no badge');

  // ---- phone: pasted links never write prices
  r = post({ action: 'offer_upsert', offer: { product_key: 'elegoo|pla|basic|ruby-red', seller_key: 'amazon.ca', url: 'https://www.amazon.ca/dp/B0CFV55FYF', asin: 'B0CFV55FYF', price: 1 } });
  assert(r.ok); o = offer('elegoo|pla|basic|ruby-red', 'amazon.ca'); assert.equal(o.price ?? '', ''); assert.equal(o.source, 'manual');
  assert.equal(get({ action: 'products' }).products.find(p => p.product_key === 'elegoo|pla|basic|ruby-red').asin, 'B0CFV55FYF');
  r = post({ action: 'offer_upsert', remove: true, offer: { product_key: 'elegoo|pla|basic|ruby-red', seller_key: 'amazon.ca' } }); assert.equal(r.removed, 1);
  r = post({ action: 'product_upsert', product: { product_key: 'elegoo|pla|basic|ruby-red', snooze_until: '2026-12-15T00:00:00Z' }, link_spool_ids: [ruby] });
  assert.equal(r.linked, 1); assert.equal(rowOf(ruby).product_key, 'elegoo|pla|basic|ruby-red');

  // ---- merge keeps usage with the surviving spool
  const n = get({ action: 'usage', spool_id: silver }).usage.length;
  r = post({ action: 'move', from_id: silver, to_id: ruby, fill_empty: true, weighings: 'all', delete_from: true }); assert(r.ok); assert.equal(r.moved_usage, n);
  assert.equal(rowOf(ruby).tray, '', 'tray is never copied by a merge');

  // ---- batch can carry the bot token at the top level
  r = post({ action: 'batch', token: T, ops: [{ ...job, job_id: 'batched-job', tray: 3, printer_tray: {} }] }); assert(r.results[0].ok, r.results[0].error);
  console.log('Code.gs v4 mock tests passed');
}
const round = (n, p = 2) => Math.round(n * 10 ** p) / 10 ** p;

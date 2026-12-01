#!/usr/bin/env node
// One-off seed of the prices fetched for the UI review on 1 Dec 2026 (REVIEW.md §5.2), as a `prices` payload.
//
// These are the ONLY figures that were read from the live pages. Nothing else is seeded:
//   - Amazon.ca Silk White (ASIN B0DFPNRJND): the buy-box price was not confirmed, so it is posted as ok:false
//     (the ASIN and link are saved, the price stays blank). Do NOT substitute the Silk Gold CA$25.99 listing.
//   - Amazon.ca Matte White CA$22.99: the page said free delivery but also "first order" / "shown at checkout",
//     so shipping_known is false (no landed total, no badge).
// Prices go stale. After this one seed, the Fabrication bot's own checks replace them (newer checked_at wins).
//
// Default is a dry run that prints the JSON. To actually post it (after Code.gs v4 is deployed and BOT_TOKEN is set):
//   SPOOLSHELF_EXEC_URL='https://script.google.com/macros/s/…/exec' SPOOLSHELF_BOT_TOKEN='…' node scripts/seed-prices-2026-12-01.mjs --send
// Neither value is stored in this repo.
const checked_at = '2026-12-01T20:00:00Z'; // 1 Dec 2026, afternoon EST (America/Toronto)
const SW = 'elegoo|pla|silk|white', MW = 'elegoo|pla|matte|white';
const items = [
  { product_key: SW, seller_key: 'elegoo.ca', seller_label: 'ELEGOO CA', url: 'https://ca.elegoo.com/products/elegoo-silk-pla-filament-1-75mm-colored-1kg',
    currency: 'CAD', price: 23.99, shipping: 20.00, shipping_known: true, shipping_note: 'CA$20 under $65; free over $65', pack_g: 1000, pack_qty: 1, ok: true },
  { product_key: SW, seller_key: 'elegoo.us', seller_label: 'ELEGOO US', url: 'https://us.elegoo.com/products/elegoo-silk-pla-filament-1-75mm-colored-1kg',
    currency: 'USD', price: 18.99, shipping_known: false, shipping_note: 'not stated; store ships to the United States', pack_g: 1000, pack_qty: 1, ok: true },
  { product_key: SW, seller_key: 'amazon.ca', seller_label: 'Amazon.ca', asin: 'B0DFPNRJND', url: 'https://www.amazon.ca/dp/B0DFPNRJND',
    currency: 'CAD', pack_g: 1000, pack_qty: 1, ok: false, error: 'buy-box price not confirmed on fetch' },
  { product_key: MW, seller_key: 'elegoo.ca', seller_label: 'ELEGOO CA', url: 'https://ca.elegoo.com/products/pla-matte-filament-1-75mm-colored-1kg',
    currency: 'CAD', price: 24.99, shipping: 20.00, shipping_known: true, shipping_note: 'CA$20 under $65; free over $65', pack_g: 1000, pack_qty: 1, ok: true },
  { product_key: MW, seller_key: 'amazon.ca', seller_label: 'Amazon.ca', asin: 'B0CFV55FYF', url: 'https://www.amazon.ca/dp/B0CFV55FYF',
    currency: 'CAD', price: 22.99, shipping_known: false, shipping_note: 'free delivery listed (also "first order" / "shown at checkout")', pack_g: 1000, pack_qty: 1, ok: true },
];
const payload = { action: 'prices', token: '<BOT_TOKEN>', checked_at, items };
if (!process.argv.includes('--send')) { console.log(JSON.stringify(payload, null, 2)); console.error('\nDry run. Add --send with SPOOLSHELF_EXEC_URL and SPOOLSHELF_BOT_TOKEN set to post it.'); process.exit(0); }
const url = process.env.SPOOLSHELF_EXEC_URL, token = process.env.SPOOLSHELF_BOT_TOKEN;
if (!url || !token) { console.error('Set SPOOLSHELF_EXEC_URL and SPOOLSHELF_BOT_TOKEN'); process.exit(2); }
const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...payload, token }) });
console.log(await r.text());

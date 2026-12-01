# SpoolShelf v4

A home-screen web app on the iPhone that answers three questions at a glance: **what is in the printer, what is running low, and what is on the shelf**. No scale.

- **Auto-deduct.** After each print the Fabrication bot posts the job's slicer grams per tray to the Sheet (`usage`). The spool in that tray goes down by that much, and every deduction shows in Activity and in the spool's history, with **Undo** and **Wrong spool?**.
- **Mark empty.** One tap when a spool really runs out. It leaves its tray, moves to *Empties* with its history, and (ticked by default) goes on the reorder list. Undo any time. The app never marks a spool empty by itself: an estimate at or below 0 shows "~0 g (estimate)" and the spool stays active.
- **Adjust remaining** without a scale: Full / ¾ / ½ / ¼ / Nearly empty, or type grams. Writes a manual line so the history explains the jump.
- **Reorder on Amazon.ca.** Low spools (spool threshold, else the filament type's, else 100 g) and empties flagged "replace" are grouped by product. The main button builds an `amazon.ca/gp/aws/cart/add.html?ASIN.1=…` link (fallback `amazon.ca/dp/ASIN`). Amazon asks you to confirm and you check out yourself. **SpoolShelf never places orders**, stores no logins or payment details, adds no affiliate tags.
- **Price comparisons.** Under each product: Amazon.ca, ELEGOO CA, ELEGOO US and any other saved link, each with the last-checked price and its "as of" date, or "No price yet". Only the Fabrication bot writes prices (`prices`); the phone only saves links. A **15%+ cheaper** badge appears only when the other seller's *landed* total (item + known shipping) is at least 15% under Amazon.ca's, in CAD (or with a stated CAD total), for the same pack size.
- **Estimate from photo** (spool detail, Slot ⋯ menu, and + Add → *Scan label / estimate from photo*). One Inkling call reads the label and the reel's geometry as ratios of the flange diameter: the wound-filament OD and the hub OD. `lib.js` turns those into grams: remaining = capacity × (Dw² − Dh²) / (Dfull² − Dh²), using reel presets for the full-winding diameter. You see "~420 g left of 1 kg · ~42% · ~140 m", a likely range and a high / medium / low confidence, then nudge a slider and Accept. That writes an `adjust` ("Adjusted: photo estimate (~420 g, medium confidence)"). Coils, bags, opaque flanges and blurry shots get a plain-words "can't judge" and no number. It is a **rough** estimate, roughly ±20–25 % and tends to read high; see `REEL_PRESETS` in `lib.js` for which reel dimensions are verified. Photos go only to the Mac proxy and are never stored.
- **Scanning** a new spool reads the **label only** (brand, material, colour, finish, diameter, net weight). Weighing, tare tables and scale photos are gone from the UI; the old weigh-ins stay as read-only history.

```
iPhone Safari ──► static page (GitHub Pages) ──► Google Apps Script web app ──► Google Sheet
      │                                                    ▲ usage, prices (BOT_TOKEN)
      │  label photo (for scanning only)                   │
      ▼                                             Fabrication bot (CC2 jobs, price checks)
Tailscale Funnel ─► auth proxy on the Mac ─► Splash / Inkling 2 Mini
```

Nothing sensitive is in this repo: the proxy secret lives in `~/.spoolshelf/proxy-secret.txt` on the Mac and in the phone's localStorage; the Sheet `/exec` URL only in localStorage; the bot token only in Apps Script's Script properties.

## Files

| Path | What |
|---|---|
| `index.html` | The whole web app (single file, no build). Tabs: Shelf · Reorder · Activity · Settings. |
| `lib.js` | Maths and normalisation (no DOM; also used by the tests): product keys, thresholds, estimates, metres, ASIN/cart links, landed cost and the 15% rule. |
| `data/spooldata.json` | Densities and the (now history-only) spool-weight table. |
| `apps-script/Code.gs` | Google Apps Script v4 (see *Sheet API* below). |
| `scripts/seed-prices-2026-12-01.mjs` | Dry-run by default: the only prices fetched for the review (REVIEW.md §5.2) as a `prices` payload. |
| `proxy/proxy.mjs` | The auth proxy for label scanning and phone pairing (node 22, no dependencies). |
| `proxy/pair.mjs` | One-time pairing codes: generation, hashed + encrypted store, rate limit, localhost check. |
| `scripts/start.sh` `stop.sh` `status.sh` `make-setup-qr.sh` | Proxy/tunnel control and the one-time setup QR. |
| `scripts/pair-code.mjs` | Prints a short one-time pairing code for the phone (see *Pair with code*). |
| `tests/` | `test-lib.mjs`, `test-codegs.mjs` + `test-codegs-v4.mjs` (mock sheet), `test-photo-estimate.mjs`, `test-pair.mjs`, `e2e-pair.mjs`. |

## The home screen

1. **In the printer**: four cards, Slot 1–4 (= API tray 0–3). Swatch (silk sheen, matte flat, translucent checker), `~175 g · ~59 m`, the last deduction, and a ⋯ menu (Mark empty, Swap spool, Adjust, Take out).
2. **Needs attention**: low stock, unmatched usage ("5.7 g from tray 3, which spool?"), estimates at ~0, unknown amounts (placeholder 1000 g rows that were never weighed show as *unknown* with a dashed bar, not as full), 0 g tare artefacts from the v3 scan, stale free-text slots, and possible duplicates.
3. **On the shelf**: grouped by material, then finish; filter chips and search.
4. **Empties**: collapsed archive with Undo.

Every amount is an estimate and is shown with `~`. A dashed bar means unconfirmed. A bare `0 g` is never shown without a reason.

## Updating the Sheet script to v4

The page keeps working with the v3 script (list, search, rough amounts) and shows *"Update the Sheet script to v4 for auto-deduct, Mark empty, and prices"*. To update **without changing the web app URL**:

1. Open the Sheet > *Extensions > Apps Script*.
2. Select all of `Code.gs`, paste the new `apps-script/Code.gs` (keep `SHEET_ID = ''` when the script is bound to the Sheet), *Save*.
3. *Deploy > Manage deployments >* pencil icon next to the existing web app *> Version: New version > Deploy*. The URL stays the same. Approve the permission prompt if one appears.
4. **Set the bot token:** *Project Settings* (gear, left bar) *> Script properties > Add script property*: name `BOT_TOKEN`, value a long random string (e.g. `openssl rand -hex 32`). Give the same value to the Fabrication bot. Until it is set, `usage` and `prices` answer `{"ok":false,"error":"unauthorized"}`. To rotate, change the property (no redeploy needed) and update the bot. The phone does not need the token.
5. Reload SpoolShelf. On first load it runs `migrate` once: new columns are added on the right of `Spools`, and the `Usage`, `Products`, `Offers` and `Settings` tabs are created. Existing columns and rows are never renamed, reordered or changed. Settings (gear tab) shows whether the bot token is set.

Then, once: put each loaded spool in its slot (tap an empty tray card), and set a rough amount on the unknown ones.

## Sheet API (Code.gs v4)

All POSTs go through `LockService`. `GET ?action=ping|list|usage|weighings|products`; `list` returns `rows`, `products`, `offers`, `settings`, `schema_ok`, `bot_token_set` and `version: 4`.

| Action | Who | What |
|---|---|---|
| `usage` | bot (token) | One print deduction per tray. Idempotent on `job_id + tray`. |
| `prices` | bot (token) | Last-checked seller prices. Newer `checked_at` wins; a failed check never blanks a good price. |
| `undo_usage`, `move_usage` | phone | Undo adds the grams back; move/assign re-deducts on another spool (`set_tray: true` also loads it). |
| `adjust` | phone | Eyeball correction; writes a `manual` Usage line. |
| `set_status` | phone | `active` / `empty` / `retired`. Empty/retired clears the tray, sets `emptied_at`, keeps the old estimate in `pre_empty_g`; `active` restores it (optionally `tray`). |
| `assign_tray` | phone | `tray` 0–3 or blank; one spool per tray (the previous one goes to the shelf). |
| `product_upsert`, `offer_upsert`, `restock` | phone | Products (Amazon ASIN, pack size, threshold, snooze/ordered), saved seller links (never prices), and "New spool arrived" (full rows, source `new`, clears the reorder flag). |
| `set_setting` | phone | `default_low_g` only. |
| `upsert`, `weigh`, `delete`, `move`, `reassign_weighing`, `migrate`, `batch` | phone | As in v3 (`move` with `delete_from` also carries the Usage history). |

### `usage` payload (Fabrication bot, after each job, one post per tray used)

```json
{
  "action": "usage", "token": "<BOT_TOKEN>",
  "job_id": "<printer task_id>", "job_name": "MotherlandCalls245_Body_008_T2.gcode",
  "tray": 0, "slicer_tool": "T2",
  "grams": 116.66, "grams_source": "slicer_header",
  "outcome": "complete", "fraction": 1.0,
  "started_at": "2026-11-30T02:44:56Z", "ended_at": "2026-12-01T02:26:11Z",
  "printer_tray": { "material": "PLA", "subtype": "Silk", "hex": "#FFFFFF", "brand": "ELEGOO" },
  "source": "bot"
}
```

- `tray` is the **physical** tray from the start-of-job mapping, not the T-number in the file name (that job was sliced as T2 and ran on tray 0). Both are stored.
- Failed/cancelled jobs: send `outcome` and `fraction` (progress); the deduction is `grams × fraction`. If unsure, send nothing. Use `"source": "backfill"` for a one-off replay of old jobs.
- The spool is the active one assigned to `tray`. If none is, or the printer's material/colour clearly does not match it, the line is stored as `unmatched` (no deduction) and shows under Needs attention.
- Reply: `{ok, usage_id, status: "applied"|"unmatched", spool_id, remaining_g, low, below_zero, threshold_g}`; a replay returns `{duplicate: true, …}`. `remaining_g` may go negative in the Sheet (the app shows "~0 g (estimate)").

### `prices` payload (Fabrication bot, e.g. daily)

```json
{
  "action": "prices", "token": "<BOT_TOKEN>", "checked_at": "2026-12-01T18:00:00Z",
  "items": [
    { "product_key": "elegoo|pla|silk|white", "seller_key": "elegoo.ca", "seller_label": "ELEGOO CA",
      "url": "https://ca.elegoo.com/products/elegoo-silk-pla-filament-1-75mm-colored-1kg",
      "currency": "CAD", "price": 23.99, "shipping": 20.00, "shipping_known": true,
      "shipping_note": "CA$20 under $65; free over $65", "in_stock": true, "pack_g": 1000, "pack_qty": 1, "ok": true },
    { "product_key": "elegoo|pla|silk|white", "seller_key": "amazon.ca", "asin": "B0DFPNRJND",
      "url": "https://www.amazon.ca/dp/B0DFPNRJND", "ok": false, "error": "buy-box price not confirmed on fetch",
      "currency": "CAD", "pack_g": 1000, "pack_qty": 1 }
  ]
}
```

- `product_key` = `brand|material|finish|colour`, lower case (`SS.productKey`). Seller keys: `amazon.ca`, `elegoo.ca`, `elegoo.us`, `other:<host>`.
- `total` is computed by the script (price + shipping) only when `shipping_known` is true. For non-CAD prices, send `cad_total` (a landed CAD figure) or `fx_to_cad` if you want them to be comparable; otherwise they never badge.
- **Never invent a price**: if the page did not clearly show it, or the colour variant could not be confirmed, send `ok: false` with an `error`. The previous price, its date and shipping stay as they were.
- Reply: `{updated, skipped_stale, failed: [{product_key, seller_key, error}], cheaper_flags: [{product_key, seller_key, pct_below_amazon}]}`. The bot may tell Joe about a real saving; it never buys anything.

### Tabs

- `Spools`: the original 12 columns, the 10 v3 columns, then `tray, status, emptied_at, est_source, last_used_at, hex, product_key, low_threshold_g, suspect_note, pre_empty_g, reorder`. `est_source` is `new`, `printed`, `rough`, `unknown` (blank = old weigh-in or placeholder).
- `Usage`: `id, job_id, tray, spool_id, grams, grams_source, outcome, job_name, started_at, ended_at, slicer_tool, source (bot|manual|backfill), status (applied|undone|unmatched), note`, then `created_at, fraction, sliced_grams, printer_hex, printer_material, prev_spool_id`.
- `Products`: `product_key, label, asin, url, pack_g, pack_qty, low_threshold_g, note, last_restocked_at, snooze_until, ordered_at, updated_at`.
- `Offers`: `product_key, seller_key, seller_label, url, asin, pack_g, pack_qty, currency, price, shipping, shipping_known, total, in_stock, checked_at, source, note, ok, error, error_at, shipping_note, cad_total, fx_to_cad`.
- `Settings`: `key, value, note`; `default_low_g` = 100. No secrets here (the bot token is a Script property).
- `Weighings`, `Deleted`, `Deleted weighings`: unchanged; nothing new writes to `Weighings`.

You can edit the Sheet by hand; columns are matched by header name.

## About the data

`data/spooldata.json` is a trimmed snapshot of **SpoolmanDB** (https://github.com/Donkie/SpoolmanDB, MIT licence; community-sourced spool weights, 96 brands), with gaps filled from **The Empty Spool** (https://www.theemptyspool.com/, community measurements) and one manufacturer spec (Elegoo 250 g spools: 60 g). Numbers are typical values: spools of the same brand vary by a few grams between batches and wraps. In v4 the table is only used for history and for the 0 g tare-artefact check; metres use the densities.

## One-time setup

1. **Sheet web app (Google).** Open the Apps Script project "SpoolShelf Sheet API (Apps Script)" in Google Drive (or paste `apps-script/Code.gs` into *Extensions > Apps Script* on the sheet). Click **Deploy > New deployment > Web app**, *Execute as: Me*, *Who has access: Anyone*, **Deploy**, approve the permission prompt, and copy the **Web app URL** (ends in `/exec`). That URL is the only credential for the Sheet API: keep it private.
2. **Phone setup.** On the Mac run `scripts/make-setup-qr.sh "<web app URL>"`, open `~/.spoolshelf/setup-qr.png` and scan it with the iPhone camera. The page opens, saves the proxy URL, secret and Sheet URL in Safari's localStorage and strips them from the address bar. (Or use **Pair with code** below, or open the Settings tab and paste the values by hand.)
3. Add the page to your Home Screen (Share > Add to Home Screen) if you like.

### Pair with code (no QR, no Apps Script deploy)

For when you can't scan the QR (away from the Mac's screen). It uses the proxy you already run, not Apps Script, so nothing needs redeploying.

1. On the Mac (proxy running): `node scripts/pair-code.mjs`. It prints something like `Pairing code: AB3K-T9RQ` and when it expires (America/Toronto). It never prints the proxy URL, secret or Sheet URL.
2. On the phone: open https://jcafazzo.github.io/spoolshelf/ → **Settings → Pair with code** (also offered on the first-visit toast), type the code, **Pair**. If the phone already has settings it asks before replacing them.
3. The phone gets the same `{p, k, s}` as the setup QR (proxy URL, proxy secret, Sheet `/exec` URL), saves it like `#setup=` does, and reconnects: "Paired. This phone is connected."

How it works: the page POSTs the code to the Mac's public Funnel URL (baked into `index.html` as `PAIR_DEFAULT_URL`; it is the same URL the phone already uses for label scans and is not a secret) at `/pair`. Codes are 8 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (no 0/O/1/I/L; ~40 bits), expire after **15 minutes**, work **once**, and a new code cancels the previous one. Wrong / expired / used codes all get the same `404 invalid or expired code`. After 3 wrong tries the current code is burned; each address gets 5 failed tries per 15 minutes (then 429), on top of the proxy's existing lock-out. The pending code is stored in `~/.spoolshelf/pair-pending.json` (mode 0600) only as a scrypt-derived verifier, with the payload AES-256-GCM-encrypted under a key derived from the code; the log records only `pair create` / `pair ok` / `pair fail`. If the Funnel hostname ever changes, update `PAIR_DEFAULT_URL`.

## Running it (Mac)

```bash
scripts/start.sh     # starts the proxy on 127.0.0.1:18787 and publishes it with Tailscale Funnel on :10000
scripts/status.sh    # proxy, Splash, funnel, last log lines
scripts/stop.sh      # stops the proxy and closes the funnel (Splash keeps running)
```

Log: `~/.spoolshelf/proxy.log`. Splash itself is started the usual way (it must be serving at 127.0.0.1:8000).

The proxy does not start by itself after a reboot or logout: run `scripts/start.sh` again. The Funnel entry survives a reboot but points at a dead port until the proxy is back (the page then says "AI: Mac offline").

### What happens when the Mac sleeps

- **Asleep or lid closed:** the tunnel and Splash are unreachable. The page shows "AI: Mac offline" and scanning fails. The inventory list and saving still work, because they go through Google, not the Mac.
- **Waking up:** Tailscale reconnects in a few seconds and the proxy picks up where it left off; no restart needed. Splash may have unloaded the model, in which case the first scan after waking takes longer (the proxy waits up to 90 s while Splash answers 503 "loading").
- To keep the scan service available, keep the Mac awake on power (System Settings > Battery/Lock Screen, or run `caffeinate -s` in a terminal).

## Security model

- Splash is never exposed: the Funnel points at the proxy only.
- The proxy's public routes are `POST /v1/chat/completions` and `GET /health` (both need the secret) and `POST /pair` (no secret; redeems a one-time pairing code, see *Pair with code*); everything else is 404.
- `POST /pair/create` mints a code and is **loopback-only**: it needs a 127.0.0.1/::1 socket, a `127.0.0.1`/`localhost` Host, and no forwarding or browser headers (`X-Forwarded-*`, `Forwarded`, `Tailscale-*`, `Origin`, `Sec-Fetch-Site`). Funnel traffic also arrives from 127.0.0.1, so it is told apart by those headers and its ts.net Host, and is refused.
- Every call except `/pair` needs `Authorization: Bearer <secret>` (compared in constant time). Ten failed attempts per minute per address trigger a 429 lock-out.
- The request is rebuilt from an allow-list: fixed model, no streaming, no tools, `max_tokens` capped at 4000, `reasoning_effort` low/minimal, images only as `data:` URLs (so the proxy can't be used to fetch URLs), max 8 MB.
- CORS is limited to `https://jcafazzo.github.io` (edit `allowedOrigins` in `~/.spoolshelf/config.json`).
- Rotate the secret: write a new one to `~/.spoolshelf/proxy-secret.txt` (`openssl rand -hex 32`), run `stop.sh && start.sh`, rescan the QR (or pair with a new code).
- The Apps Script URL is a capability link: anyone holding it can read and edit the inventory.
- The Fabrication bot's actions (`usage`, `prices`) additionally need `BOT_TOKEN` (Script properties, compared in constant time), so a stray POST cannot deduct filament or write prices, and the bot's access can be rotated without re-pairing the phone. The URL is still the main credential.
- Nothing in the app or the bot buys anything: no stored logins, payment details or affiliate tags; other stores are plain links.

## Notes

- Tailscale Funnel only serves ports 443, 8443 and 10000; this uses 10000 so the existing entries are untouched. The URL is stable (your tailnet hostname); a Cloudflare quick tunnel would change on every restart.
- Typical scan time with Inkling at low effort is 15–30 s. Inkling always "thinks", so keep `max_tokens` at 2000 or more.
- Sheet: tab `Spools` keeps the original 12 columns first (`id, brand, ... updated_at`), see *Tabs* above.

## Tests

- `node tests/test-lib.mjs [rows.json]`: maths, product keys, thresholds, estimates, ASIN/cart links, landed cost and the 15% rule (and that `Code.gs` applies the same rule).
- `node tests/test-photo-estimate.mjs`: photo estimate maths (annulus area: full / empty / half-area point, hub ≥ winding = 0, clamping), reel presets, confidence downgrades, parsing of garbage / partial / out-of-range model JSON, capacity chips, and that unusable photos never produce a number.
- `node tests/test-codegs.mjs`: runs `Code.gs` against an in-memory sheet that starts as a v2 sheet: the v3 cases (migrate, upsert, weigh, move, merge, delete, batch) and then `tests/test-codegs-v4.mjs` (bot token, usage applied/duplicate/undo/unmatched/negative, move, thresholds, set_status round trip, exclusive trays, adjust, restock, prices newer-wins / failed-keeps-price / 15% rule with and without shipping, currency and pack-size mismatch). Price fixtures use only the figures in REVIEW.md §5.2.
- `node tests/test-pair.mjs`: pairing codes: alphabet/format/entropy, expiry, one-time, a new code replaces the old, burn after 3 failures, 0600 file without the raw code or payload, then a throwaway proxy on a random 127.0.0.1 port with dummy p/k/s: existing routes still need the secret, CORS preflight, `/pair/create` refused with spoofed X-Forwarded-For / Funnel headers / ts.net Host / Origin, identical generic errors, no secrets in error bodies or the log, the per-address rate limit, and the CLI (including its exit code when the proxy is down).
- `node tests/e2e-pair.mjs`: headless Chrome + the real page + a throwaway proxy (dummy values; Google requests are answered locally) at 390 and 820 px: the Settings card and first-visit toast, code formatting, 44 px targets, no horizontal scroll, wrong / re-used code and Mac-unreachable errors, confirm before replacing, settings saved and the success toast.
- `tests/e2e.mjs`, `tests/e2e3.mjs`: the v3 headless-Chrome tests (scale reading, weigh-in UI). They describe the v3 UI and are kept for reference; they are not updated for v4.

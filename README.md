# SpoolShelf v3

Snap a photo of a filament spool or its label on your iPhone. The vision model **Inkling 2 Mini**, running on your Mac, reads the brand, material, colour, finish, diameter, net weight and (if a scale is in the shot) the remaining weight. You review or edit the result and the app adds a new row or updates the matching row in a **Google Sheet**.

```
iPhone Safari ──► static page (GitHub Pages)
      │                │ settings kept in this browser's localStorage
      │  photo (resized to 1024 px, JPEG)
      ▼
Tailscale Funnel  https://<your-mac>.<tailnet>.ts.net:10000
      ▼
auth proxy (node, 127.0.0.1:18787)   ← requires "Authorization: Bearer <secret>"
      ▼   only POST /v1/chat/completions (+ GET /health), rebuilt from an allow-list
Splash / Inkling 2 Mini (127.0.0.1:8000, unchanged, not exposed)

iPhone Safari ──► Google Apps Script web app ──► Google Sheet "SpoolShelf Inventory" / tab "Spools"
```

Nothing sensitive is in this repo: the proxy secret lives in `~/.spoolshelf/proxy-secret.txt` on the Mac and in the phone's localStorage.

## Files

| Path | What |
|---|---|
| `index.html` | The whole web app (single file, no build). |
| `lib.js` | The maths and the spool-weight lookup (no DOM; also used by the tests). |
| `data/spooldata.json` | Trimmed spool-weight table (see *About the data*). |
| `scripts/build-spooldata.py` | Rebuilds that table from SpoolmanDB + The Empty Spool. |
| `apps-script/Code.gs` | Google Apps Script (v3): list, upsert, weigh, delete, move/merge, schema migration. |
| `proxy/proxy.mjs` | The auth proxy (node 22, no dependencies). |
| `scripts/start.sh` `stop.sh` `status.sh` | Start/stop/inspect proxy and tunnel. |
| `scripts/make-setup-qr.sh` | Builds the one-time setup QR for the phone. |
| `tests/` | `test-lib.mjs`, `test-codegs.mjs` (mock sheet), `e2e3.mjs` (headless Chrome end to end). |

## How "filament left" is worked out

```
filament left (g) = scale reading (spool + filament [+ bag + desiccant]) - spool tare - bag/desiccant
remaining %       = filament left / filament on a full spool (the printed net weight)
metres left       = filament left / (density x pi x (diameter / 2)^2)
```

- **Spool tare** (empty spool, plus any reel wrapper you leave on) comes from the table, by brand, size and spool type (cardboard / plastic / masterspool). It is editable per spool. Better than any table: weigh an empty spool of that kind once ("I weighed an empty spool"), or weigh a brand-new unopened spool and use "Calibrate from a new spool" (reading - printed net - bag = tare).
- **Bag + desiccant**: tick the box when the spool is still in its vacuum bag. Typical weights: bag 5-25 g, a 5 g desiccant pouch (some bags hold 2), 22 g for a full-size vacuum bag + desiccant. Presets are in the dialog.
- **Metres** use the material density (PLA 1.24, PETG 1.27, ABS 1.04, TPU 1.21 g/cm3, and so on) and the diameter (1.75 or 2.85 mm). 1 kg of 1.75 mm PLA is about 335 m.
- Every weighing is stored with its date in the **Weighings** tab, so the app shows the used-per-weighing history. The spool row always holds the latest state.
- The scan prompt also reads the scale display and any printed "net" / "empty spool" weight on the label or box.

## About the data

`data/spooldata.json` is a trimmed snapshot of **SpoolmanDB** (https://github.com/Donkie/SpoolmanDB, MIT licence; community-sourced spool weights, 96 brands), with gaps filled from **The Empty Spool** (https://www.theemptyspool.com/, community measurements) and one manufacturer spec (Elegoo 250 g spools: 60 g). Numbers are typical values: spools of the same brand vary by a few grams between batches and wraps. The spool weight is the biggest error source on small spools, so calibrate if you want better than about +/-5%.

## Updating the Sheet script (v3)

The page works with the old script (it keeps new data on the device), but delete, move/merge and the shared weighing history need the v3 script. To update **without changing the web app URL**:

1. Open your Sheet > *Extensions > Apps Script*.
2. Select all of `Code.gs`, paste the new `apps-script/Code.gs` (keep `SHEET_ID = ''` when the script is bound to the Sheet), *Save*.
3. *Deploy > Manage deployments >* pencil icon next to the existing web app *> Version: New version > Deploy*. The URL stays the same. Approve the permission prompt if one appears.
4. Reload SpoolShelf. The old-script banner disappears; tap *Review & convert* to turn old readings into real filament weights.

Existing columns and rows are never changed or reordered: new columns are added on the right and a `Weighings` tab is created. Deleted spools are moved to `Deleted` / `Deleted weighings` tabs (copy them back to undo).

## One-time setup

1. **Sheet web app (Google).** Open the Apps Script project "SpoolShelf Sheet API (Apps Script)" in Google Drive (or paste `apps-script/Code.gs` into *Extensions > Apps Script* on the sheet). Click **Deploy > New deployment > Web app**, *Execute as: Me*, *Who has access: Anyone*, **Deploy**, approve the permission prompt, and copy the **Web app URL** (ends in `/exec`). That URL is the only credential for the Sheet API: keep it private.
2. **Phone setup.** On the Mac run `scripts/make-setup-qr.sh "<web app URL>"`, open `~/.spoolshelf/setup-qr.png` and scan it with the iPhone camera. The page opens, saves the proxy URL, secret and Sheet URL in Safari's localStorage and strips them from the address bar. (Or open the gear icon and paste the values by hand.)
3. Add the page to your Home Screen (Share > Add to Home Screen) if you like.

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
- The proxy accepts one data endpoint, `POST /v1/chat/completions`, and `GET /health`; everything else is 404.
- Every call needs `Authorization: Bearer <secret>` (compared in constant time). Ten failed attempts per minute per address trigger a 429 lock-out.
- The request is rebuilt from an allow-list: fixed model, no streaming, no tools, `max_tokens` capped at 4000, `reasoning_effort` low/minimal, images only as `data:` URLs (so the proxy can't be used to fetch URLs), max 8 MB.
- CORS is limited to `https://jcafazzo.github.io` (edit `allowedOrigins` in `~/.spoolshelf/config.json`).
- Rotate the secret: write a new one to `~/.spoolshelf/proxy-secret.txt` (`openssl rand -hex 32`), run `stop.sh && start.sh`, rescan the QR.
- The Apps Script URL is a capability link: anyone holding it can read and edit the inventory.

## Notes

- Tailscale Funnel only serves ports 443, 8443 and 10000; this uses 10000 so the existing entries are untouched. The URL is stable (your tailnet hostname); a Cloudflare quick tunnel would change on every restart.
- Typical scan time with Inkling at low effort is 15–30 s. Inkling always "thinks", so keep `max_tokens` at 2000 or more.
- Sheet: tab `Spools` keeps the original 12 columns first (`id, brand, ... updated_at`), then `tare_g, tare_source, spool_type, packaging_g, gross_g, remaining_pct, remaining_m, last_weighed_at, density, migrated_v3`. Tab `Weighings`: `id, spool_id, ts, gross_g, tare_g, packaging_g, net_g, pct, metres, source, note`. You can edit the Sheet by hand; columns are matched by header name.

## Tests

- `node tests/test-lib.mjs [rows.json]`: maths, lookup and conversion of old readings.
- `node tests/test-codegs.mjs`: runs `Code.gs` against an in-memory sheet starting from a v2 sheet (migrate, weigh, move, merge, delete, batch).
- `/opt/homebrew/opt/node@22/bin/node tests/e2e3.mjs <rows.json> tests/photos [page-url]` (on the Mac): headless Chrome against a mock Apps Script running the real `Code.gs` (new and old), with real scans through the proxy.
- `/opt/homebrew/opt/node@22/bin/node tests/e2e.mjs tests/photos` (on the Mac, with the proxy running): headless Chrome opens the hosted page, feeds it the photos in `tests/photos/`, and goes through the real tunnel, proxy and Inkling. Saving goes to a local mock of the Apps Script that runs the real `Code.gs`. Set `SHOTS=/some/dir` to save screenshots. (The test launches Chrome with web-security off only because the tunnel hostname resolves to the Mac itself when tested from the Mac; a phone does not need that.)
- The test photos are not in the repo (`tests/photos/` is git-ignored). Three are CC-licensed Wikimedia Commons images, one is a generated image of a spool on a scale.

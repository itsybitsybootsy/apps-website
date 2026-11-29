# Skinmetrics website analytics (Cloudflare Worker)

First-party, cookieless page-view analytics for https://skinmetrics.app. Ported from the QSYS website (`6_Website`), adapted to a static site on GitHub Pages: the Worker cannot share an origin with the site, so it runs standalone as `skinmetrics-site` at `https://skinmetrics-site.contact-qsystems.workers.dev` (no static assets, no routes on the site's domain).

| Piece | File |
| --- | --- |
| Browser tracker (vanilla JS, ES2017) | `../assets/js/analytics.js` |
| Heatmap overlay inside the preview iframe | `../assets/js/heatmap-bridge.js` |
| Worker entry, CORS, origin check, auth | `src/index.ts`, `src/env.ts` |
| Beacon validation and D1 upsert | `src/ingest.ts` (wire format: `src/payload.ts`) |
| Private dashboard (`/api/stats`) | `src/stats.ts`, `src/heatmap.ts` |
| Daily cron: salt rotation, 25-month retention | `src/maintenance.ts` |
| Schema | `migrations/0001_init.sql` |
| Privacy text + opt-out button | `../legal/datenschutz.html`, `../legal/privacy-en.html` (section "Eigene Reichweitenmessung" / "Our own audience measurement") |

Cloudflare Web Analytics stays in place next to this for now.

## Deploy

```sh
cd analytics-worker
./setup.sh
```

It installs dependencies, logs in if needed, creates the D1 database `skinmetrics-site-analytics` with **`--jurisdiction eu`** (can only be set at creation, never changed; the privacy text promises EU storage), writes the id into `wrangler.jsonc`, applies the migrations, deploys, then asks for the dashboard password (`STATS_PASSWORD` secret). Commit the changed `database_id`. Later deploys: `npm run deploy`. Schema changes: add `migrations/0002_*.sql`, then `npm run migrate`.

Then add the two script tags to the pages (see the repo hand-off notes): `analytics.js` on every page, `heatmap-bridge.js` on every page you want to see in the heatmap (it is inert unless framed with `?hm=1`). Bump the `?v=` query when either file changes.

Dashboard: `https://skinmetrics-site.contact-qsystems.workers.dev/api/stats` with any user name and the password. Options: `?days=1|7|30|90|365|760`, `&path=/en/`, `&format=json` (aggregates) or `&format=csv` (raw rows, max 50,000). Page paths carry the language prefix (`/`, `/en/`, `/fr/` ...), so the dashboard also shows a "Page language" breakdown (derived from the path; `/` counts as `de`).

Local run: put `STATS_PASSWORD=test` in `.dev.vars` (gitignored), `npm run migrate:local`, then `npx wrangler dev --local --var ALLOW_LOCAL:1`. To send beacons from a local copy of the site, serve it on `http://localhost:<port>`, open it with `?analytics-debug=1` (the tracker is otherwise off on localhost and `file:`) and temporarily point `ENDPOINT` in `analytics.js` at `http://localhost:8787/api/e`. Without `ALLOW_LOCAL=1` the Worker drops beacons from localhost.

## Cross-origin design

The site (GitHub Pages) and the Worker are different origins, which changes three things compared with QSYS.

**Beacon.** `analytics.js` posts to the absolute URL in its `ENDPOINT` constant (top of the file). It uses `navigator.sendBeacon(url, string)`, which sends `text/plain`: a CORS "simple request", so there is no preflight. Fallback: `fetch(url, {method:'POST', keepalive:true, mode:'no-cors'})`. The Worker answers `204` with `Access-Control-Allow-Origin` set to the allowed origin only. `OPTIONS` is answered for the allowed origin (never needed in practice). **Beacons whose `Origin` header is not exactly `SITE_ORIGIN` (`https://skinmetrics.app`) are dropped** with the same bare 204 and nothing is stored; so are beacons without an `Origin` header. With the var `ALLOW_LOCAL=1`, `http://localhost:*` and `http://127.0.0.1:*` are also accepted (keep it `0` in production). The origin check is not authentication: anyone can forge an `Origin` with curl, so the dashboard is only as trustworthy as an open counter. The body limit (16 KiB), the sanitizing and the bot filter are the same as on QSYS.

**Custom domain later.** Change `ENDPOINT` in `analytics.js`, `PARENT_ORIGINS` in `heatmap-bridge.js`, and add the domain in the Worker's settings. `SITE_ORIGIN` in `wrangler.jsonc` stays the site's origin.

**Heatmap.** QSYS draws into a same-origin iframe through `contentDocument`; that is impossible here. Instead the dashboard iframes `https://skinmetrics.app<path>?hm=1`, and `heatmap-bridge.js` on the site draws the overlay (attention bands, click dots relative to their section boxes, per-section labels) from data the dashboard sends. It does nothing unless the page is framed and has `hm=1`. `analytics.js` is off in that mode, like on QSYS. Protocol (`{type:"sm-hm", t:...}`):

- bridge to dashboard: `ready` (listening), `state` (`h`, `y`, `vh`, `w`, `path`; sent on load, resize, scroll)
- dashboard to bridge: `data` (heatmap data + layer switches), `layers`, `scroll` (`y`, minimap click)

The bridge accepts messages only when `event.origin` is in `PARENT_ORIGINS` (the Worker origin) and `event.source` is `window.parent`, copies only numbers and short strings out of them, and makes no network requests. The dashboard checks `event.origin === SITE_ORIGIN` and `event.source === iframe.contentWindow`. Its CSP allows `frame-src` for the site origin only. The bridge file is public, but it only renders what the parent sends. The preview is read-only: clicks inside it are swallowed.

## What is measured

Browser (`analytics.js`; wire format in `src/payload.ts`):

- page path (`/index.html` folded into `/`), same-site referrer path (becomes `prev`; `seq` is 1 for entry views, 2 otherwise), external referrer host + path, UTM tags, which ad-click parameter was present (never its value)
- total, visible and engaged time, tab switches
- per top-level section (`main > section`, `body > footer`; keys are the ids `hero6`, `so-funktionierts`, `funktionen`, `datenschutz`, `stimmen`, `fragen`, `laden`, and `footer`): visible time, time to first reach, "read" (at least 50 % visible for 2 s). Sections that are not rendered on the visitor's layout (the desktop-only `stimmen` on mobile) are left out.
- max scroll depth, dwell per 10 % band, time on screen per 2 % slice (heatmap), scroll stops and scroll-backs
- clicks with label, section and position inside the section. Kinds: `store` (App Store / Google Play link), `mailto`, `copy-email`, `copy-text` (length only), `outbound`, `nav`, `menu`, `rage`, `dead`, `click`. Clicks on the fixed navigation are recorded with section `nav` and no position; clicks in the language dialog with `language`.
- TTFB, FCP, LCP, CLS, INP, load time, JS errors, coarse device context

The Worker adds Cloudflare's country, region, city, timezone and network organisation (ASN), the browser, OS and device class (from the user agent), the page language (from the path) and a daily-rotating visitor hash. The IP address and the raw user agent are never stored.

A **conversion** (column `contact`) is a store click, a mailto click or an email copy. On QSYS only mailto and email copy count.

**No banner needed:** no cookies, no persistent ID, nothing in storage except the visitor's own opt-out flag (`skinmetrics-analytics-opt-out`, set only when they press the button on the privacy pages). GPC and Do Not Track switch tracking off. The opt-out buttons (`<button data-sm-optout>`) are wired by `analytics.js`, which is why it is also loaded on the two privacy pages. The privacy text must stay in sync with this list.

## Quota (Cloudflare free plan)

A page view costs about one Worker request and one D1 row write. The beacon is re-sent only if something changed, at most 6 times, and pages that were never visible send nothing. The free plan allows 100k requests and 100k row writes per day. Dashboard loads read roughly 15-20 times the rows in the selected range (5M reads per day free). Optionally add a free WAF rate-limiting rule on `/api/e` (e.g. 20 requests per 10 s per IP) against quota abuse.

## Adding a field

1. Add it to `Beacon` in `src/payload.ts`.
2. Fill it in `assets/js/analytics.js` (the object built in `View`).
3. Whitelist and clamp it in `sanitize()` in `src/ingest.ts`.

Detail fields can stay in the `data` JSON column and be read with `json_extract`; no migration needed. Add `migrations/000N_*.sql` only for columns you want to filter on (then extend the `INSERT` in `ingest.ts` and the placeholder count).

## Differences from the QSYS version

- Cross-origin beacon with Origin allow-list and CORS; heatmap through `postMessage` instead of `contentDocument`.
- MPA instead of client-side routing: one view per page load, `prev` comes from the same-site referrer, `seq` is 1 or 2, and campaign attribution is not carried to later pages (it would need storage).
- Time hidden in the background is no longer counted as visible (the QSYS tracker counts the time a hidden tab was away once it becomes visible again).
- New columns `page_lang` and `is_home`; the homepage blocks (section funnel, scroll depth, drivers) cover `/` and all `/<lang>/` landing pages, and percentages use the views where the section exists.
- Conversion includes store clicks (`store` kind).

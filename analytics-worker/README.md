# Skinmetrics website analytics (Cloudflare Worker)

First-party, cookieless page-view analytics for https://skinmetrics.app. Ported from the QSYS website (`6_Website`), adapted to a static site on GitHub Pages: the Worker cannot share an origin with the site, so it runs standalone as `skinmetrics-site` at `https://skinmetrics-site.contact-qsystems.workers.dev` (no static assets, no routes on the site's domain).

| Piece | File |
| --- | --- |
| Browser tracker (vanilla JS, ES2017) | `../assets/js/analytics.js` |
| Worker entry, CORS, origin check, auth | `src/index.ts`, `src/env.ts` |
| Beacon validation and D1 upsert | `src/ingest.ts` (wire format: `src/payload.ts`) |
| Private dashboard (`/api/stats`) | `src/stats.ts` |
| Daily cron: salt rotation, 25-month retention | `src/maintenance.ts` |
| Schema | `migrations/0001_init.sql`, `0002_minimal_scope.sql` (clears removed fields) |
| Privacy text + opt-out button | `../legal/datenschutz.html`, `../legal/privacy-en.html` (section "Eigene Reichweitenmessung" / "Our own audience measurement") |

Cloudflare Web Analytics stays in place next to this for now.

## Deploy

```sh
cd analytics-worker
./setup.sh
```

It installs dependencies, logs in if needed, creates the D1 database `skinmetrics-site-analytics` with **`--jurisdiction eu`** (can only be set at creation, never changed; the privacy text promises EU storage), writes the id into `wrangler.jsonc`, applies the migrations, deploys, then asks for the dashboard password (`STATS_PASSWORD` secret). Commit the changed `database_id`. Later deploys: `npm run deploy`. Schema changes: add `migrations/000N_*.sql`, then `npm run migrate`.

**Migration `0002_minimal_scope.sql`** (run once, after deploying the new Worker; it NULLs the removed columns and rewrites the JSON `data` column of existing rows):

```sh
cd analytics-worker
npx wrangler d1 migrations apply skinmetrics-site-analytics --remote
```

(same as `npm run migrate`). Locally: `npm run migrate:local`.

Then add the `analytics.js` script tag to every page. Bump the `?v=` query when the file changes (currently `?v=2`).

Dashboard: `https://skinmetrics-site.contact-qsystems.workers.dev/api/stats` with any user name and the password. Options: `?days=1|7|30|90|365|760`, `&path=/en/`, `&format=json` (aggregates) or `&format=csv` (raw rows, max 50,000). Page paths carry the language prefix (`/`, `/en/`, `/fr/` ...), so the dashboard also shows a "Page language" breakdown (derived from the path; `/` counts as `de`).

Local run: put `STATS_PASSWORD=test` in `.dev.vars` (gitignored), `npm run migrate:local`, then `npx wrangler dev --local --var ALLOW_LOCAL:1`. To send beacons from a local copy of the site, serve it on `http://localhost:<port>`, open it with `?analytics-debug=1` (the tracker is otherwise off on localhost and `file:`) and temporarily point `ENDPOINT` in `analytics.js` at `http://localhost:8787/api/e`. Without `ALLOW_LOCAL=1` the Worker drops beacons from localhost.

## Cross-origin design

The site (GitHub Pages) and the Worker are different origins, which changes three things compared with QSYS.

**Beacon.** `analytics.js` posts to the absolute URL in its `ENDPOINT` constant (top of the file). It uses `navigator.sendBeacon(url, string)`, which sends `text/plain`: a CORS "simple request", so there is no preflight. Fallback: `fetch(url, {method:'POST', keepalive:true, mode:'no-cors'})`. The Worker answers `204` with `Access-Control-Allow-Origin` set to the allowed origin only. `OPTIONS` is answered for the allowed origin (never needed in practice). **Beacons whose `Origin` header is not exactly `SITE_ORIGIN` (`https://skinmetrics.app`) are dropped** with the same bare 204 and nothing is stored; so are beacons without an `Origin` header. With the var `ALLOW_LOCAL=1`, `http://localhost:*` and `http://127.0.0.1:*` are also accepted (keep it `0` in production). The origin check is not authentication: anyone can forge an `Origin` with curl, so the dashboard is only as trustworthy as an open counter. The body limit (16 KiB), the sanitizing and the bot filter are the same as on QSYS.

**Custom domain later.** Change `ENDPOINT` in `analytics.js` and add the domain in the Worker's settings. `SITE_ORIGIN` in `wrangler.jsonc` stays the site's origin.

## What is measured

Scope is deliberately minimal so no consent banner is needed: the script reads **no** device or browser characteristics (EDPB Guidelines 2/2023 on Art. 5(3) ePrivacy; Austria: § 165(3) TKG 2021).


**Sent by the browser** (`analytics.js`; wire format in `src/payload.ts`), nothing else:

- page path (`/index.html` folded into `/`); the page language is derived by the Worker from the path prefix (`/` = `de`)
- previous page of this site (`prev`; `seq` is 1 for entry views, 2 otherwise)
- referrer host + path without query (from `document.referrer`)
- `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`
- the NAME of an ad-click parameter (`gclid`, `fbclid`, `msclkid`, ...), never its value
- time on page: total and visible (timers only)
- clicks on links and labelled buttons, as `{k, l, t}`: kind (`click`, `mailto`, `outbound`, `nav`, `menu`), label or target, ms since view start. `outbound` = host + path, `nav` = path + hash (internal links), `menu` = menu open/close, `click` = element with a code-defined `data-sm-label`, `mailto` = a mailto link. No coordinates, no rage/dead-click detection, no text or selection reading. Max 40 per view.
- 404 flag
- technical: random per-view id (memory only), beacon counter, view start time (to pick the storage day)

**Derived by the Worker from the request:** country, region, continent, EU flag, Cloudflare timezone (`tz`) turned into local hour and weekday, UTC hour; browser family + major version, OS and device class parsed from the User-Agent (the raw UA is never stored); daily visitor hash `SHA-256(daily salt | IP | UA | host)`, truncated to 8 bytes (salt deleted daily). City, ASN and network organisation are **not** derived or stored. The IP address is never stored. Fields that an old cached client may still send (viewport, language, performance, scroll, errors, sections, positions, ...) are ignored.

**Stored in `views`:** `day, id, ts, hour_utc, hour_local, weekday, vid, parts, path, page_lang, is_home, prev_path, seq, is_404, ref_host, ref_path, utm_source, utm_medium, utm_campaign, utm_term, utm_content, ad_click, country, region, continent, tz, eu, browser, browser_ver, os, device, t_total, t_visible, clicks, contact, contact_kind, contact_ms, data` where `data` is `{"ix":[{"k","l","t"}, ...]}`. Legacy columns still exist in the table but are NULL and no longer written: `city, asn, as_org, lang, vw, vh, dpr, pointer, t_engaged, hidden_count, max_depth, scroll_stops, scroll_ups, rage, dead, errors, ttfb, fcp, lcp, cls, inp`.

A **conversion** (column `contact`) is a mailto click (`contact_ms` = time to that click).

**No banner needed:** no cookies, no persistent ID, nothing in storage except the visitor's own opt-out flag (`skinmetrics-analytics-opt-out`, set only when they press the button on the privacy pages). GPC and Do Not Track switch tracking off; the tracker is also off when framed, with `?hm=1`, and on localhost. The opt-out buttons (`<button data-sm-optout>`) are wired by `analytics.js`, which is why it is also loaded on the two privacy pages. The privacy text must stay in sync with this list.

## Pages with and without the beacon

The beacon (`analytics.js`) is on the home pages, guides, privacy pages, `legal/support.html` and `404.html`. `404.html` needs `<main class="missing">`: the tracker sets the 404 flag from that selector.

The four photo-compare tool pages (`en/guides/compare-skin-photos/`, `ratgeber/hautfotos-vergleichen/`, `pl/porownaj-zdjecia-skory/`, `sv/jamfor-hudfoton/`) are beacon-free **on purpose**. They are self-contained, handle the visitor's photos in the browser and ship a CSP with `connect-src 'none'; script-src 'self'`. Do not add the script there. `tests/analytics-beacon.test.cjs` asserts this list.

## Conversions

`ingest.ts` (rule in `src/conversion.ts`) stores the first conversion of a view in `contact` / `contact_kind` / `contact_ms`: `mailto` for an email link, `store` for an outbound click to `apps.apple.com` (the tracker records outbound links as host + path, so campaign tokens such as `?ct=` never reach the Worker). The dashboard counts both. Test: `tests/analytics-conversion.test.cjs` (`node --test tests/`).

The engagement fields scroll depth, Web Vitals and viewport are NULL on purpose (EDPB data minimisation, migration 0002). Do not re-add them.

## Quota (Cloudflare free plan)

A page view costs about one Worker request and one D1 row write. The beacon is re-sent only if something changed (another 5 s of visible time or a new click), at most 6 times, and pages that were never visible send nothing. The free plan allows 100k requests and 100k row writes per day. Dashboard loads read roughly 15-20 times the rows in the selected range (5M reads per day free). Optionally add a free WAF rate-limiting rule on `/api/e` (e.g. 20 requests per 10 s per IP) against quota abuse.

## Adding a field

Do not add anything that reads device or browser properties. For other fields: add it to `Beacon` in `src/payload.ts`, fill it in `assets/js/analytics.js`, whitelist and clamp it in `sanitize()` in `src/ingest.ts`, add a migration for new columns and extend the `INSERT` (and the placeholder count). Update this list and the privacy text.

## Differences from the QSYS version

- Cross-origin beacon with Origin allow-list and CORS.
- No heatmap, scroll, attention, section, performance, error or device-context measurement.
- MPA instead of client-side routing: one view per page load, `prev` comes from the same-site referrer, `seq` is 1 or 2, and campaign attribution is not carried to later pages (it would need storage).
- Time hidden in the background is not counted as visible.
- Columns `page_lang` and `is_home`.

-- One row per page view. WITHOUT ROWID + composite PK keeps every write to a
-- single b-tree (1 D1 "row written" per beacon) while still making
-- `WHERE day >= ?` a range scan for the dashboard.
CREATE TABLE views (
  day          TEXT    NOT NULL,  -- YYYY-MM-DD (UTC) of view start
  id           TEXT    NOT NULL,  -- random per-view id from the browser
  ts           INTEGER NOT NULL,  -- view start, unix seconds rounded to the minute
  hour_utc     INTEGER,
  hour_local   INTEGER,           -- visitor's local hour (Cloudflare timezone)
  weekday      INTEGER,           -- 0 = Sunday, visitor-local
  vid          TEXT,              -- daily-rotating hash (salt deleted after the day)
  parts        INTEGER NOT NULL DEFAULT 1,
  path         TEXT    NOT NULL,  -- e.g. / , /en/ , /legal/datenschutz.html
  page_lang    TEXT,              -- language of the page, derived from the path prefix (/ = de)
  is_home      INTEGER NOT NULL DEFAULT 0, -- 1 for / and the language landing pages (/en/ ...)
  prev_path    TEXT,
  seq          INTEGER,
  is_404       INTEGER,
  ref_host     TEXT,
  ref_path     TEXT,
  utm_source   TEXT,
  utm_medium   TEXT,
  utm_campaign TEXT,
  utm_term     TEXT,
  utm_content  TEXT,
  ad_click     TEXT,
  country      TEXT,
  region       TEXT,
  city         TEXT,
  continent    TEXT,
  tz           TEXT,
  eu           INTEGER,
  asn          INTEGER,
  as_org       TEXT,
  browser      TEXT,
  browser_ver  INTEGER,
  os           TEXT,
  device       TEXT,              -- mobile | tablet | desktop
  lang         TEXT,
  vw           INTEGER,
  vh           INTEGER,
  dpr          REAL,
  pointer      TEXT,
  t_total      INTEGER,
  t_visible    INTEGER,
  t_engaged    INTEGER,
  hidden_count INTEGER,
  max_depth    INTEGER,
  scroll_stops INTEGER,
  scroll_ups   INTEGER,
  clicks       INTEGER,
  rage         INTEGER,
  dead         INTEGER,
  contact      INTEGER,           -- conversion: 1 if store click, mailto click or email copy
  contact_kind TEXT,              -- first conversion action: store | mailto | copy-email
  contact_ms   INTEGER,           -- ms from view start to first contact action
  errors       INTEGER,
  ttfb         INTEGER,
  fcp          INTEGER,
  lcp          INTEGER,
  cls          INTEGER,           -- CLS × 1000
  inp          INTEGER,
  data         TEXT    NOT NULL,  -- JSON: sections, bands, order, ix, dev, perf, err
  PRIMARY KEY (day, id)
) WITHOUT ROWID;

-- Daily salts for the visitor hash. The cron deletes yesterday's salt, after
-- which a hash can no longer be recomputed from an IP address.
CREATE TABLE salts (
  day  TEXT PRIMARY KEY,
  salt TEXT NOT NULL
) WITHOUT ROWID;

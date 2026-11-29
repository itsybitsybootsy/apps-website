import { heatGroup, heatmapData, heatmapSection, HEAT_CSS } from "./heatmap";
// Private analytics dashboard. Server-rendered HTML (no JS, no external assets),
// plus ?format=json (aggregates) and ?format=csv (raw rows). Auth is the caller's job.
// The heatmap is the one part with script: it talks to the live site in an iframe
// via postMessage (see heatmap.ts), because the site is on another origin.
//
// Definitions (also shown on the page):
//  - visitor: COUNT(DISTINCT vid). vid rotates daily, so this is "daily-unique":
//    the same person on two days counts twice.
//  - visit: a view with seq = 1 (entry view of a tab session).
//  - bounce: a (day, vid) pair with exactly one view and engaged time < 10 s;
//    bounce rate = bounced pairs / all (day, vid) pairs.
//  - conversion = a store click (App Store / Google Play), mailto click or email copy
//    (column `contact`). Rate in tables: converting views / views. KPI: visitors with
//    contact=1 / visitors.
//  - homepage = `/` and the language landing pages (`/en/`, `/fr/` ...), column is_home.
//
// Every query filters `day >= ?1` (range scan on the (day, id) PK). Each CTE /
// aggregate scans that range once; all statements go out in one db.batch().

type Row = Record<string, unknown>;

const DAY_CHOICES = [1, 7, 30, 90, 365, 760];
const HOME_ORDER = ["hero6", "so-funktionierts", "funktionen", "datenschutz", "stimmen", "fragen", "laden", "footer"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CSV_ROW_LIMIT = 50000;

// ---------- small helpers ----------

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const num = (r: Row | undefined, k: string): number => {
  const v = r?.[k];
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
};
const numOrNull = (r: Row | undefined, k: string): number | null => {
  const v = r?.[k];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
const str = (r: Row, k: string): string => (r[k] == null ? "" : String(r[k]));

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const fInt = (n: number | null) => (n == null ? "–" : Math.round(n).toLocaleString("en-US"));
const fPct = (n: number | null, d = 1) => (n == null || !Number.isFinite(n) ? "–" : `${n.toFixed(d)}%`);
const ratio = (a: number, b: number): number | null => (b > 0 ? (a / b) * 100 : null);
const fSec = (ms: number | null) => {
  if (ms == null) return "–";
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  return `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`;
};
const fMs = (ms: number | null) => (ms == null ? "–" : `${Math.round(ms)} ms`);

// ---------- query layer ----------

type Dim = { dim: string; expr: string };
const DIMS: Dim[] = [
  { dim: "ref_host", expr: "COALESCE(NULLIF(ref_host,''),'(direct)')" },
  { dim: "utm_source", expr: "COALESCE(NULLIF(utm_source,''),'(none)')" },
  { dim: "utm_medium", expr: "COALESCE(NULLIF(utm_medium,''),'(none)')" },
  { dim: "utm_campaign", expr: "COALESCE(NULLIF(utm_campaign,''),'(none)')" },
  { dim: "ad_click", expr: "COALESCE(NULLIF(ad_click,''),'(none)')" },
  { dim: "page_lang", expr: "COALESCE(NULLIF(page_lang,''),'(other pages)')" },
  { dim: "country", expr: "COALESCE(NULLIF(country,''),'(unknown)')" },
  {
    dim: "place",
    expr: "COALESCE(NULLIF(city,''),'?') || ', ' || COALESCE(NULLIF(region,''),'?') || ' (' || COALESCE(NULLIF(country,''),'?') || ')'",
  },
  {
    dim: "network",
    expr: "COALESCE(NULLIF(as_org,''),'(unknown)') || CASE WHEN asn IS NOT NULL THEN ' · AS' || asn ELSE '' END",
  },
  { dim: "device", expr: "COALESCE(NULLIF(device,''),'(unknown)')" },
  { dim: "browser", expr: "COALESCE(NULLIF(browser,''),'(unknown)')" },
  { dim: "os", expr: "COALESCE(NULLIF(os,''),'(unknown)')" },
  { dim: "lang", expr: "COALESCE(NULLIF(lang,''),'(unknown)')" },
  {
    dim: "vw",
    expr: `CASE WHEN vw IS NULL THEN '9 (unknown)' WHEN vw < 400 THEN '1 <400 px' WHEN vw < 768 THEN '2 400–767 px'
      WHEN vw < 1024 THEN '3 768–1023 px' WHEN vw < 1440 THEN '4 1024–1439 px' ELSE '5 ≥1440 px' END`,
  },
  { dim: "pointer", expr: "COALESCE(NULLIF(pointer,''),'(unknown)')" },
  { dim: "motion", expr: "COALESCE(motion,'(unknown)')" },
  { dim: "scheme", expr: "COALESCE(scheme,'(unknown)')" },
  { dim: "net", expr: "COALESCE(net,'(unknown)')" },
  { dim: "hour", expr: "CASE WHEN hour_local IS NULL THEN '99' ELSE printf('%02d', hour_local) END" },
  { dim: "weekday", expr: "CASE WHEN weekday IS NULL THEN '9' ELSE CAST(weekday AS TEXT) END" },
];

const PERF = ["lcp", "inp", "cls", "ttfb", "fcp"] as const;

type Filter = { since: string; path: string | null };

function buildStatements(db: D1Database, f: Filter) {
  const W = "day >= ?1 AND (?2 IS NULL OR path = ?2)";
  const H = "day >= ?1 AND is_home = 1";
  const bw = (sql: string) => db.prepare(sql).bind(f.since, f.path);
  const bh = (sql: string) => db.prepare(sql).bind(f.since);

  // One SELECT fanned out over a JSON list of dimension names (D1 rejects
  // long UNION ALL chains: "too many terms in compound SELECT").
  const dimNames = JSON.stringify(DIMS.map((d) => d.dim));
  const dimCase = `CASE d.value ${DIMS.map((d) => `WHEN '${d.dim}' THEN ${d.expr}`).join(" ")} END`;
  const dimUnion = `SELECT d.value AS dim, ${dimCase} AS k, COUNT(*) AS views, COUNT(DISTINCT vid) AS visitors,
      COALESCE(SUM(contact = 1), 0) AS contacts, AVG(t_engaged) AS eng
    FROM w, json_each('${dimNames}') d GROUP BY d.value, k`;

  // nearest-rank percentile of a column, optionally per device
  const p75 = PERF.map(
    (m) => `SELECT '${m}' AS m, device, v, n FROM (
      SELECT COALESCE(NULLIF(device,''),'(unknown)') AS device, ${m} AS v,
        row_number() OVER (PARTITION BY device ORDER BY ${m}) AS rn,
        count(*) OVER (PARTITION BY device) AS n
      FROM views WHERE ${W} AND ${m} IS NOT NULL) WHERE rn = (n * 75 + 99) / 100`,
  ).join("\nUNION ALL\n");

  const med = (name: string, col: string, extra: string) =>
    `SELECT '${name}' AS m, v FROM (SELECT ${col} AS v, row_number() OVER (ORDER BY ${col}) AS rn,
      count(*) OVER () AS n FROM views WHERE ${W} AND ${col} IS NOT NULL ${extra}) WHERE rn = (n + 1) / 2`;

  const stmts: Record<string, D1PreparedStatement> = {
    kpi: bw(`SELECT COUNT(*) AS views, COUNT(DISTINCT vid) AS visitors, COALESCE(SUM(seq = 1), 0) AS visits,
        AVG(t_engaged) AS eng, AVG(max_depth) AS depth, COALESCE(SUM(contact = 1), 0) AS contacts,
        COUNT(DISTINCT CASE WHEN contact = 1 THEN vid END) AS contact_visitors,
        COALESCE(SUM(errors), 0) AS errors, COALESCE(SUM(is_404 = 1), 0) AS n404
      FROM views WHERE ${W}`),
    median: bw(`${med("eng", "t_engaged", "")} UNION ALL ${med("contact_ms", "contact_ms", "AND contact = 1")}`),
    bounce: bw(`SELECT COUNT(*) AS pairs, COALESCE(SUM(c = 1 AND e < 10000), 0) AS bounced FROM (
        SELECT COUNT(*) AS c, MAX(COALESCE(t_engaged, 0)) AS e FROM views
        WHERE ${W} AND vid IS NOT NULL GROUP BY day, vid)`),
    daily: bw(`SELECT day, COUNT(*) AS views, COUNT(DISTINCT vid) AS visitors, COALESCE(SUM(contact = 1), 0) AS contacts
      FROM views WHERE ${W} GROUP BY day ORDER BY day`),
    pages: bw(`SELECT path, COUNT(*) AS views, COUNT(DISTINCT vid) AS visitors, COALESCE(SUM(contact = 1), 0) AS contacts,
        AVG(t_engaged) AS eng, AVG(max_depth) AS depth
      FROM views WHERE ${W} AND COALESCE(is_404, 0) = 0 GROUP BY path ORDER BY views DESC LIMIT 30`),
    notFound: bw(`SELECT path, COUNT(*) AS hits, MAX(NULLIF(ref_host,'')) AS ref_host
      FROM views WHERE ${W} AND is_404 = 1 GROUP BY path ORDER BY hits DESC LIMIT 20`),
    dims: bw(`WITH w AS MATERIALIZED (
        SELECT vid, contact, t_engaged, page_lang, ref_host, utm_source, utm_medium, utm_campaign, ad_click, country, region, city,
          as_org, asn, device, browser, os, lang, vw, pointer, weekday, hour_local,
          json_extract(data, '$.dev.motion') AS motion, json_extract(data, '$.dev.scheme') AS scheme,
          json_extract(data, '$.dev.net') AS net
        FROM views WHERE ${W})
      SELECT * FROM (SELECT *, row_number() OVER (PARTITION BY dim ORDER BY views DESC, k) AS rn FROM (${dimUnion}))
      WHERE rn <= CASE dim WHEN 'hour' THEN 25 WHEN 'weekday' THEN 8 WHEN 'vw' THEN 8 ELSE 15 END`),
    // homepage-only blocks (path = '/')
    home: bh(`SELECT COUNT(*) AS n, COALESCE(SUM(max_depth >= 25), 0) AS d25, COALESCE(SUM(max_depth >= 50), 0) AS d50,
        COALESCE(SUM(max_depth >= 75), 0) AS d75, COALESCE(SUM(max_depth >= 90), 0) AS d90
      FROM views WHERE ${H}`),
    sections: bh(`SELECT COALESCE(v.contact, 0) AS c, s.key AS k, COUNT(*) AS present,
        COALESCE(SUM(json_extract(s.value, '$.f') >= 0), 0) AS reached,
        COALESCE(SUM(json_extract(s.value, '$.r') = 1), 0) AS rd,
        COALESCE(SUM(json_extract(s.value, '$.v')), 0) AS sumv,
        COALESCE(SUM(CASE WHEN json_extract(s.value, '$.f') >= 0 THEN json_extract(s.value, '$.v') END), 0) AS sumv_r,
        COALESCE(SUM(CASE WHEN json_extract(s.value, '$.f') >= 0 THEN json_extract(s.value, '$.f') END), 0) AS sumf_r
      FROM views v, json_each(v.data, '$.sections') s
      WHERE v.day >= ?1 AND v.is_home = 1 GROUP BY c, k`),
    order: bh(`SELECT o.value AS k, AVG(o.key) AS pos FROM views v, json_each(v.data, '$.order') o
      WHERE v.day >= ?1 AND v.is_home = 1 GROUP BY k`),
    bands: bh(`SELECT b.key AS i, AVG(b.value) AS ms FROM views v, json_each(v.data, '$.bands') b
      WHERE v.day >= ?1 AND v.is_home = 1 GROUP BY i ORDER BY i`),
    drivers: bh(`SELECT COALESCE(contact, 0) AS c, COUNT(*) AS n, AVG(t_engaged) AS eng, AVG(max_depth) AS depth
      FROM views WHERE ${H} GROUP BY c`),
    ix: bw(`WITH x AS MATERIALIZED (
        SELECT json_extract(i.value, '$.k') AS k, json_extract(i.value, '$.l') AS l, json_extract(i.value, '$.s') AS s
        FROM views v, json_each(v.data, '$.ix') i WHERE v.day >= ?1 AND (?2 IS NULL OR v.path = ?2))
      SELECT * FROM (SELECT *, row_number() OVER (PARTITION BY kind ORDER BY n DESC, k, l, s) AS rn FROM (
        SELECT 'top' AS kind, k, l, s, COUNT(*) AS n FROM x WHERE k NOT IN ('rage','dead') GROUP BY k, l, s
        UNION ALL SELECT 'rage', k, l, s, COUNT(*) FROM x WHERE k = 'rage' GROUP BY k, l, s
        UNION ALL SELECT 'dead', k, l, s, COUNT(*) FROM x WHERE k = 'dead' GROUP BY k, l, s
        UNION ALL SELECT 'copy', k, '', s, COUNT(*) FROM x WHERE k = 'copy-text' GROUP BY s))
      WHERE rn <= CASE kind WHEN 'top' THEN 30 ELSE 12 END`),
    quality: bw(p75),
    errors: bw(`SELECT json_extract(data, '$.err') AS m, COUNT(*) AS n, SUM(errors) AS total
      FROM views WHERE ${W} AND errors > 0 GROUP BY m ORDER BY n DESC LIMIT 15`),
    flow: bw(`SELECT prev_path, path, COUNT(*) AS n FROM views
      WHERE ${W} AND prev_path IS NOT NULL AND prev_path <> '' GROUP BY prev_path, path ORDER BY n DESC LIMIT 20`),
  };
  return stmts;
}

// ---------- aggregation ----------

async function collect(db: D1Database, f: Filter) {
  const stmts = buildStatements(db, f);
  const names = Object.keys(stmts);
  const res = await db.batch<Row>(names.map((n) => stmts[n]));
  const r: Record<string, Row[]> = {};
  names.forEach((n, i) => (r[n] = (res[i]?.results ?? []) as Row[]));

  const k = r.kpi[0] ?? {};
  const med = (m: string) => numOrNull(r.median.find((x) => x.m === m), "v");
  const b = r.bounce[0] ?? {};
  const views = num(k, "views");
  const visitors = num(k, "visitors");
  const kpis = {
    views,
    visitors,
    visits: num(k, "visits"),
    avgEngagedMs: numOrNull(k, "eng"),
    medianEngagedMs: med("eng"),
    avgMaxDepth: numOrNull(k, "depth"),
    bouncePct: ratio(num(b, "bounced"), num(b, "pairs")),
    contacts: num(k, "contacts"),
    contactVisitors: num(k, "contact_visitors"),
    conversionPctPerVisitor: ratio(num(k, "contact_visitors"), visitors),
    medianTimeToContactMs: med("contact_ms"),
    errors: num(k, "errors"),
    notFoundHits: num(k, "n404"),
  };

  const dims: Record<string, Row[]> = {};
  for (const row of r.dims) (dims[str(row, "dim")] ??= []).push(row);
  const dimOut = (d: string, sortKey = false) => {
    const rows = (dims[d] ?? []).map((x) => ({
      key: str(x, "k"),
      views: num(x, "views"),
      visitors: num(x, "visitors"),
      contacts: num(x, "contacts"),
      contactPct: ratio(num(x, "contacts"), num(x, "views")),
      avgEngagedMs: numOrNull(x, "eng"),
    }));
    if (sortKey) rows.sort((a, c) => (a.key < c.key ? -1 : a.key > c.key ? 1 : 0));
    return rows;
  };

  // homepage sections
  const homeN = num(r.home[0], "n");
  const pos = new Map(r.order.map((o) => [str(o, "k"), num(o, "pos")]));
  const secMap = new Map<string, { present: number; reached: number; read: number; sumvR: number; sumfR: number }>();
  const secByContact = new Map<string, Map<number, number>>(); // key -> contact -> sumv
  for (const s of r.sections) {
    const key = str(s, "k");
    const a = secMap.get(key) ?? { present: 0, reached: 0, read: 0, sumvR: 0, sumfR: 0 };
    a.present += num(s, "present");
    a.reached += num(s, "reached");
    a.read += num(s, "rd");
    a.sumvR += num(s, "sumv_r");
    a.sumfR += num(s, "sumf_r");
    secMap.set(key, a);
    const m = secByContact.get(key) ?? new Map<number, number>();
    m.set(num(s, "c"), num(s, "sumv"));
    secByContact.set(key, m);
  }
  const rank = (key: string) => {
    const p = pos.get(key);
    const h = HOME_ORDER.indexOf(key);
    return p ?? (h >= 0 ? h : 999);
  };
  const sectionKeys = [...secMap.keys()].sort((a, c) => rank(a) - rank(c) || (a < c ? -1 : 1));
  const sections = sectionKeys.map((key) => {
    const a = secMap.get(key)!;
    return {
      key,
      // Base = views where the section exists (e.g. "stimmen" is desktop only).
      reachedPct: ratio(a.reached, a.present),
      readPct: ratio(a.read, a.present),
      present: a.present,
      avgVisibleMs: a.reached ? a.sumvR / a.reached : null,
      avgFirstReachMs: a.reached ? a.sumfR / a.reached : null,
    };
  });

  const bands = Array.from({ length: 10 }, (_, i) => numOrNull(r.bands.find((x) => num(x, "i") === i), "ms"));
  const depth = {
    views: homeN,
    ge25Pct: ratio(num(r.home[0], "d25"), homeN),
    ge50Pct: ratio(num(r.home[0], "d50"), homeN),
    ge75Pct: ratio(num(r.home[0], "d75"), homeN),
    ge90Pct: ratio(num(r.home[0], "d90"), homeN),
  };

  const drv = (c: number) => r.drivers.find((x) => num(x, "c") === c);
  const driverGroup = (c: number) => {
    const d = drv(c);
    const n = num(d, "n");
    return {
      views: n,
      avgEngagedMs: numOrNull(d, "eng"),
      avgDepth: numOrNull(d, "depth"),
      sectionAvgVisibleMs: Object.fromEntries(
        sectionKeys.map((key) => [key, n ? (secByContact.get(key)?.get(c) ?? 0) / n : null]),
      ),
    };
  };

  const ixRows = (kind: string) =>
    r.ix
      .filter((x) => x.kind === kind)
      .map((x) => ({ kind: str(x, "k"), label: str(x, "l"), section: str(x, "s"), count: num(x, "n") }));

  const quality: Record<string, Record<string, { p75: number; n: number }>> = {};
  for (const q of r.quality) {
    (quality[str(q, "device")] ??= {})[str(q, "m")] = { p75: num(q, "v"), n: num(q, "n") };
  }

  return {
    kpis,
    daily: r.daily.map((x) => ({
      day: str(x, "day"),
      views: num(x, "views"),
      visitors: num(x, "visitors"),
      contacts: num(x, "contacts"),
    })),
    pages: r.pages.map((x) => ({
      path: str(x, "path"),
      views: num(x, "views"),
      visitors: num(x, "visitors"),
      contactPct: ratio(num(x, "contacts"), num(x, "views")),
      avgEngagedMs: numOrNull(x, "eng"),
      avgDepth: numOrNull(x, "depth"),
    })),
    notFound: r.notFound.map((x) => ({ path: str(x, "path"), hits: num(x, "hits"), refHost: str(x, "ref_host") })),
    acquisition: {
      refHost: dimOut("ref_host"),
      utmSource: dimOut("utm_source"),
      utmMedium: dimOut("utm_medium"),
      utmCampaign: dimOut("utm_campaign"),
      adClick: dimOut("ad_click"),
    },
    geography: { country: dimOut("country"), place: dimOut("place"), network: dimOut("network") },
    tech: {
      pageLang: dimOut("page_lang"),
      device: dimOut("device"),
      browser: dimOut("browser"),
      os: dimOut("os"),
      lang: dimOut("lang"),
      viewport: dimOut("vw", true),
      pointer: dimOut("pointer"),
      motion: dimOut("motion"),
      scheme: dimOut("scheme"),
      net: dimOut("net"),
    },
    time: { hour: dimOut("hour", true), weekday: dimOut("weekday", true) },
    homeSections: { views: homeN, sections },
    scroll: { bandsAvgMs: bands, depth },
    interactions: { top: ixRows("top"), rage: ixRows("rage"), dead: ixRows("dead"), copyText: ixRows("copy") },
    drivers: { converted: driverGroup(1), notConverted: driverGroup(0), sections: sectionKeys },
    quality: {
      p75ByDevice: quality,
      errors: r.errors.map((x) => ({ message: str(x, "m"), views: num(x, "n"), total: num(x, "total") })),
    },
    flow: r.flow.map((x) => ({ from: str(x, "prev_path"), to: str(x, "path"), count: num(x, "n") })),
  };
}

type Agg = Awaited<ReturnType<typeof collect>>;

// ---------- HTML rendering ----------

const bar = (pct: number | null, cls = "") =>
  `<span class="bar ${cls}"><i style="width:${clamp(pct ?? 0, 0, 100).toFixed(1)}%"></i></span>`;

function table(head: string[], rows: string[][], opts: { empty?: string; num?: number } = {}): string {
  if (!rows.length) return `<p class="muted">${esc(opts.empty ?? "No data in this range.")}</p>`;
  const first = opts.num ?? 1;
  const th = head.map((h, i) => `<th${i >= first ? ' class="r"' : ""}>${esc(h)}</th>`).join("");
  const tr = rows
    .map((r) => `<tr>${r.map((c, i) => `<td${i >= first && !c.startsWith("<span class=\"bar") ? ' class="r"' : ""}>${c}</td>`).join("")}</tr>`)
    .join("");
  return `<div class="tw"><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>`;
}

type DimRow = Agg["acquisition"]["refHost"][number];
function dimTable(title: string, rows: DimRow[], label?: (k: string) => string): string {
  const max = Math.max(1, ...rows.map((r) => r.views));
  return `<div class="card"><h3>${esc(title)}</h3>${table(
    ["", "Views", "", "Visitors", "Conv.", "Engaged"],
    rows.map((r) => [
      esc(label ? label(r.key) : r.key),
      fInt(r.views),
      bar((r.views / max) * 100),
      fInt(r.visitors),
      fPct(r.contactPct),
      fSec(r.avgEngagedMs),
    ]),
    { num: 1 },
  )}</div>`;
}

const section = (id: string, title: string, body: string, note = "") =>
  `<section id="${id}"><h2>${esc(title)}</h2>${note ? `<p class="note">${esc(note)}</p>` : ""}${body}</section>`;

function render(agg: Agg, days: number, since: string, path: string | null, heatmap: string): string {
  const k = agg.kpis;
  const tile = (label: string, value: string, sub = "") =>
    `<div class="tile"><div class="tl">${esc(label)}</div><div class="tv">${esc(value)}</div>${sub ? `<div class="ts">${esc(sub)}</div>` : ""}</div>`;

  const qs = (d: number) => `?days=${d}${path ? `&path=${encodeURIComponent(path)}` : ""}`;
  const selector = DAY_CHOICES.map(
    (d) => `<a href="${esc(qs(d))}"${d === days ? ' class="on"' : ""}>${d}</a>`,
  ).join("");
  const extra = `days=${days}${path ? `&path=${encodeURIComponent(path)}` : ""}`;

  const kpiHtml = `<div class="tiles">
    ${tile("Page views", fInt(k.views))}
    ${tile("Visitors", fInt(k.visitors), "daily-unique")}
    ${tile("Visits", fInt(k.visits), "views with seq = 1")}
    ${tile("Engaged time", fSec(k.avgEngagedMs), `median ${fSec(k.medianEngagedMs)}`)}
    ${tile("Avg scroll depth", fPct(k.avgMaxDepth, 0))}
    ${tile("Bounce", fPct(k.bouncePct), "1 view / visitor-day, < 10 s engaged")}
    ${tile("Conversions", fInt(k.contacts), "store click, mailto or email copy")}
    ${tile("Conversion rate", fPct(k.conversionPctPerVisitor, 2), `${fInt(k.contactVisitors)} of ${fInt(k.visitors)} visitors`)}
    ${tile("Time to conversion", fSec(k.medianTimeToContactMs), "median")}
    ${tile("Errors / 404s", `${fInt(k.errors)} / ${fInt(k.notFoundHits)}`)}
  </div>`;

  const maxDaily = Math.max(1, ...agg.daily.map((d) => d.views));
  const daily = table(
    ["Day", "Views", "", "Visitors", "Conversions"],
    [...agg.daily].reverse().map((d) => [esc(d.day), fInt(d.views), bar((d.views / maxDaily) * 100), fInt(d.visitors), fInt(d.contacts)]),
  );

  const maxPage = Math.max(1, ...agg.pages.map((p) => p.views));
  const pages =
    table(
      ["Path", "Views", "", "Visitors", "Engaged", "Depth", "Conv."],
      agg.pages.map((p) => [
        `<code>${esc(p.path)}</code>`,
        fInt(p.views),
        bar((p.views / maxPage) * 100),
        fInt(p.visitors),
        fSec(p.avgEngagedMs),
        fPct(p.avgDepth, 0),
        fPct(p.contactPct),
      ]),
    ) +
    `<h3>404 hits</h3>` +
    table(
      ["Path", "Hits", "Example referrer"],
      agg.notFound.map((n) => [`<code>${esc(n.path)}</code>`, fInt(n.hits), esc(n.refHost || "–")]),
      { empty: "No 404s." },
    );

  const a = agg.acquisition;
  const acquisition = `<div class="grid">${dimTable("Referrer", a.refHost)}${dimTable("UTM source", a.utmSource)}${dimTable("UTM medium", a.utmMedium)}${dimTable("UTM campaign", a.utmCampaign)}${dimTable("Ad click parameter", a.adClick)}</div>`;

  const g = agg.geography;
  const geography = `<div class="grid">${dimTable("Country", g.country)}${dimTable("Region / city", g.place)}${dimTable("Network / company", g.network)}</div>`;

  const t = agg.tech;
  const tech = `<div class="grid">${dimTable("Page language (from path)", t.pageLang)}${dimTable("Device", t.device)}${dimTable("Browser", t.browser)}${dimTable("OS", t.os)}${dimTable("Browser language", t.lang)}${dimTable("Viewport width", t.viewport, (x) => x.replace(/^\d /, ""))}${dimTable("Pointer", t.pointer)}${dimTable("Reduced motion", t.motion)}${dimTable("Colour scheme", t.scheme)}${dimTable("Connection", t.net)}</div>`;

  const time = `<div class="grid">${dimTable("Hour (visitor-local)", agg.time.hour, (x) => (x === "99" ? "(unknown)" : `${x}:00`))}${dimTable("Weekday (visitor-local)", agg.time.weekday, (x) => WEEKDAYS[Number(x)] ?? "(unknown)")}</div>`;

  const hs = agg.homeSections;
  const funnel = hs.sections.length
    ? `<div class="funnel">${hs.sections
        .map(
          (s) => `<div class="fr">
        <div class="fn">${esc(s.key)}</div>
        <div class="fb"><span class="reach" style="width:${clamp(s.reachedPct ?? 0, 0, 100).toFixed(1)}%"></span><span class="read" style="width:${clamp(s.readPct ?? 0, 0, 100).toFixed(1)}%"></span></div>
        <div class="fs"><b>${fPct(s.reachedPct, 0)}</b> reached · <b>${fPct(s.readPct, 0)}</b> read · ${fSec(s.avgVisibleMs)} visible · first at ${fSec(s.avgFirstReachMs)}</div>
      </div>`,
        )
        .join("")}</div>
      <p class="legend"><span class="sw reach"></span>reached (any pixel visible) <span class="sw read"></span>read (≥ 50% visible for ≥ 2 s). Visible time and first-reach are averaged over views that reached the section. Base: views where the section exists (${fInt(hs.views)} homepage views in total).</p>`
    : `<p class="muted">No homepage views in this range.</p>`;

  const maxBand = Math.max(1, ...agg.scroll.bandsAvgMs.map((v) => v ?? 0));
  const heat = `<div class="heat">${agg.scroll.bandsAvgMs
    .map((v, i) => {
      const a = ((v ?? 0) / maxBand).toFixed(3);
      return `<div class="hb" style="background:rgba(94,176,255,${(0.08 + Number(a) * 0.82).toFixed(3)})"><span>${i * 10}–${(i + 1) * 10}%</span><b>${v == null ? "–" : fSec(v)}</b></div>`;
    })
    .join("")}</div>`;
  const d = agg.scroll.depth;
  const depthRows = [
    ["≥ 25%", d.ge25Pct],
    ["≥ 50%", d.ge50Pct],
    ["≥ 75%", d.ge75Pct],
    ["≥ 90%", d.ge90Pct],
  ] as const;
  const scroll = `<div class="two"><div class="card"><h3>Average time per 10% of page height</h3>${heat}</div>
    <div class="card"><h3>Scroll depth reached</h3>${table(["Depth", "Share of views", ""], depthRows.map(([l, v]) => [l, fPct(v, 0), bar(v)]))}</div></div>`;

  const ixTable = (title: string, rows: Agg["interactions"]["top"], withKind: boolean) =>
    `<div class="card"><h3>${esc(title)}</h3>${table(
      withKind ? ["Kind", "Label", "Section", "Count"] : ["Label", "Section", "Count"],
      rows.map((r) =>
        withKind
          ? [esc(r.kind), esc(r.label), esc(r.section), fInt(r.count)]
          : [esc(r.label), esc(r.section), fInt(r.count)],
      ),
      { empty: "None.", num: withKind ? 3 : 2 },
    )}</div>`;
  const copy = agg.interactions.copyText;
  const interactions = `${ixTable("Top interactions", agg.interactions.top, true)}<div class="grid">${ixTable("Rage clicks", agg.interactions.rage, false)}${ixTable("Dead clicks", agg.interactions.dead, false)}<div class="card"><h3>Text copied, by section</h3>${table(
    ["Section", "Count"],
    copy.map((r) => [esc(r.section), fInt(r.count)]),
    { empty: "None." },
  )}</div></div>`;

  const dv = agg.drivers;
  const drvRows: string[][] = [
    ["Views", fInt(dv.converted.views), fInt(dv.notConverted.views)],
    ["Avg engaged", fSec(dv.converted.avgEngagedMs), fSec(dv.notConverted.avgEngagedMs)],
    ["Avg scroll depth", fPct(dv.converted.avgDepth, 0), fPct(dv.notConverted.avgDepth, 0)],
    ...dv.sections.map((s) => [
      `Seconds on <code>${esc(s)}</code>`,
      fSec(dv.converted.sectionAvgVisibleMs[s] ?? null),
      fSec(dv.notConverted.sectionAvgVisibleMs[s] ?? null),
    ]),
  ];
  const drivers = table(["Homepage views", "Converted", "Did not convert"], drvRows, { empty: "No homepage views." });

  const devices = Object.keys(agg.quality.p75ByDevice).sort();
  const qCell = (m: string, v: { p75: number; n: number } | undefined) => {
    if (!v) return "–";
    const val = m === "cls" ? (v.p75 / 1000).toFixed(3) : fMs(v.p75);
    const good: Record<string, [number, number]> = { lcp: [2500, 4000], inp: [200, 500], cls: [100, 250], ttfb: [800, 1800], fcp: [1800, 3000] };
    const [g1, g2] = good[m]!;
    const cls = v.p75 <= g1 ? "good" : v.p75 <= g2 ? "warn" : "bad";
    return `<span class="${cls}">${val}</span>`;
  };
  const quality =
    table(
      ["Device (p75)", ...PERF.map((m) => m.toUpperCase()), "Samples"],
      devices.map((dev) => {
        const q = agg.quality.p75ByDevice[dev];
        return [esc(dev), ...PERF.map((m) => qCell(m, q[m])), fInt(Math.max(...Object.values(q).map((x) => x.n)))];
      }),
      { empty: "No performance samples." },
    ) +
    `<h3>Errors</h3>` +
    table(
      ["Message", "Views", "Total"],
      agg.quality.errors.map((e) => [`<code>${esc(e.message.slice(0, 200) || "(empty)")}</code>`, fInt(e.views), fInt(e.total)]),
      { empty: "No errors recorded." },
    );

  const flow = table(
    ["From", "To", "Count"],
    agg.flow.map((f) => [`<code>${esc(f.from)}</code>`, `<code>${esc(f.to)}</code>`, fInt(f.count)]),
    { num: 2 },
  );

  const nav = [
    ["kpis", "KPIs"], ["daily", "Trend"], ["pages", "Pages"], ["acq", "Acquisition"], ["geo", "Geography"],
    ["tech", "Tech"], ["time", "Time"], ["heatmap", "Heatmap"], ["attention", "Attention"], ["scroll", "Scroll"], ["ix", "Interactions"],
    ["drivers", "Drivers"], ["quality", "Quality"], ["flow", "Flow"],
  ].map(([id, l]) => `<a href="#${id}">${l}</a>`).join("");

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Stats · Skinmetrics</title>
<style>${CSS}</style></head><body><main>
<header><h1>Skinmetrics stats</h1>
<div class="sel"><span>Last</span>${selector}<span>days</span></div></header>
<p class="muted">Since ${esc(since)} (UTC)${path ? ` · path filter <code>${esc(path)}</code>` : ""} · <a href="?${esc(extra)}&amp;format=json">JSON</a> · <a href="?${esc(extra)}&amp;format=csv">CSV</a></p>
<nav>${nav}</nav>
${section("kpis", "Overview", kpiHtml)}
${section("daily", "Daily trend", daily)}
${section("pages", "Pages", pages)}
${section("acq", "Acquisition: what source converts", acquisition, "Conv. = share of views with a store click, mailto click or email copy.")}
${section("geo", "Geography", geography)}
${section("tech", "Tech", tech)}
${section("time", "Time", time)}
${section("heatmap", "Heatmap", heatmap, "Where visitors spent their time and clicked, on the live page (skinmetrics.app, framed). Pick the language page below.")}
${section("attention", "Homepage section attention", funnel, "Landing pages only (/ and /<lang>/, all languages). Sections in page order.")}
${section("scroll", "Scroll heat", scroll, "Landing pages only (/ and /<lang>/, all languages).")}
${section("ix", "Interactions", interactions)}
${section("drivers", "Conversion drivers", drivers, "Homepage views (all languages), converted vs. not converted.")}
${section("quality", "Quality", quality, "Core web vitals at p75 (nearest rank). CLS shown unitless.")}
${section("flow", "Navigation flow", flow)}
<footer>Cookieless · no device storage · IP never stored · visitor hash rotates daily</footer>
</main></body></html>`;
}

const CSS = HEAT_CSS + `
:root{color-scheme:dark;--bg:#080b10;--card:#0e131b;--line:#1b2330;--fg:#e6ebf2;--mut:#8b97a8;--acc:#5eb0ff;--acc2:#2f7fd1}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1180px;margin:0 auto;padding:24px 16px 48px}
a{color:var(--acc);text-decoration:none}a:hover{text-decoration:underline}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:baseline;justify-content:space-between}
h1{font-size:22px;margin:0;letter-spacing:.02em}
h2{font-size:16px;margin:40px 0 8px;padding-top:8px;border-top:1px solid var(--line)}
h3{font-size:13px;margin:16px 0 8px;color:var(--mut);font-weight:600;text-transform:uppercase;letter-spacing:.06em}
.card h3{margin-top:0}
.sel{display:flex;gap:6px;align-items:center;color:var(--mut)}
.sel a{padding:2px 10px;border:1px solid var(--line);border-radius:999px;color:var(--fg)}
.sel a.on{background:var(--acc);border-color:var(--acc);color:#04101c;font-weight:600}
nav{display:flex;flex-wrap:wrap;gap:4px 14px;margin:12px 0 0;font-size:13px}
.muted,.note{color:var(--mut)}.note{margin:0 0 12px;font-size:13px}
code{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;color:#c9d6e8;word-break:break-all}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px}
.tile{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.tl{color:var(--mut);font-size:12px}.tv{font-size:24px;font-weight:600;margin-top:2px}.ts{color:var(--mut);font-size:11px;margin-top:2px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(440px,1fr));gap:12px}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;min-width:0}
.tw{overflow-x:auto}
table{border-collapse:collapse;width:100%}
th,td{padding:4px 8px;text-align:left;border-bottom:1px solid var(--line);white-space:nowrap}
td:first-child{white-space:normal;overflow-wrap:anywhere;min-width:9em;max-width:260px}
th{color:var(--mut);font-weight:500;font-size:12px}
.r{text-align:right;font-variant-numeric:tabular-nums}
.bar{display:block;min-width:40px;height:8px;background:#161d28;border-radius:4px;overflow:hidden}
.bar i{display:block;height:100%;background:var(--acc2);border-radius:4px}
.funnel{display:flex;flex-direction:column;gap:10px}
.fr{display:grid;grid-template-columns:110px 1fr;gap:2px 12px;align-items:center}
.fn{font-weight:600}
.fb{position:relative;height:22px;background:#111823;border-radius:5px;overflow:hidden}
.fb span{position:absolute;left:0;top:0;bottom:0}
.reach{background:#25496f}.read{background:var(--acc)}
.fb .read{height:10px;top:6px;border-radius:0 5px 5px 0}
.fs{grid-column:2;color:var(--mut);font-size:12px}.fs b{color:var(--fg)}
.legend{color:var(--mut);font-size:12px}
.sw{display:inline-block;width:10px;height:10px;border-radius:2px;margin:0 4px 0 10px;vertical-align:middle}
.sw.reach{background:#25496f}.sw.read{background:var(--acc)}
.heat{display:flex;flex-direction:column;gap:2px;max-width:320px}
.hb{display:flex;justify-content:space-between;padding:6px 10px;border-radius:4px;font-size:12px}
.hb span{color:#dbe6f5}.hb b{font-weight:600;font-variant-numeric:tabular-nums}
.good{color:#58d68d}.warn{color:#f5b041}.bad{color:#ec7063}
footer{margin-top:48px;padding-top:12px;border-top:1px solid var(--line);color:var(--mut);font-size:12px;text-align:center}
@media(max-width:520px){.grid{grid-template-columns:1fr}.fr{grid-template-columns:1fr}.fs{grid-column:1}}
`;

// ---------- CSV ----------

function csvCell(v: unknown): string {
  if (v == null) return "";
  let s = String(v);
  // neutralise spreadsheet formula injection (data comes from untrusted browsers)
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function csv(db: D1Database, f: Filter, days: number): Promise<Response> {
  const { results } = await db
    .prepare(`SELECT * FROM views WHERE day >= ?1 AND (?2 IS NULL OR path = ?2) ORDER BY day, ts, id LIMIT ${CSV_ROW_LIMIT}`)
    .bind(f.since, f.path)
    .all<Row>();
  const rows = results ?? [];
  const cols = rows.length ? Object.keys(rows[0]) : ["day", "id", "data"];
  const body = [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\r\n") + "\r\n";
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="views-${f.since}-${days}d.csv"`,
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
    },
  });
}

// ---------- entry ----------

export async function renderStats(db: D1Database, url: URL, site: string): Promise<Response> {
  const rawDays = parseInt(url.searchParams.get("days") ?? "", 10);
  const days = Number.isFinite(rawDays) ? clamp(rawDays, 1, 800) : 30;
  const rawPath = (url.searchParams.get("path") ?? "").trim().slice(0, 200);
  const filter: Filter = {
    since: new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10),
    path: rawPath || null,
  };
  const format = url.searchParams.get("format");

  if (format === "csv") return csv(db, filter, days);

  const agg = await collect(db, filter);
  const headers = { "cache-control": "no-store", "x-robots-tag": "noindex" };

  if (format === "json") {
    return new Response(JSON.stringify({ range: { days, since: filter.since, path: filter.path }, ...agg }, null, 1), {
      headers: { ...headers, "content-type": "application/json; charset=utf-8" },
    });
  }
  const group = heatGroup(url.searchParams.get("hm"));
  const heatPath = filter.path && filter.path.startsWith("/") ? filter.path : "/";
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const heat = heatmapSection(
    await heatmapData(db, filter.since, heatPath, group),
    days,
    agg.pages.filter((p) => !p.path.startsWith("/legal/")).map((p) => p.path),
    nonce,
    site,
  );
  return new Response(render(agg, days, filter.since, filter.path, heat), {
    headers: {
      ...headers,
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; frame-src ${site}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}

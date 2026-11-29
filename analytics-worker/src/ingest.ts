// Beacon ingestion: validate, enrich with Cloudflare request metadata, upsert
// one row per page view. Never stores the IP address or the raw user agent.
import {
  SCHEMA_VERSION,
  SCROLL_BANDS,
  ATT_SLOTS,
  type Beacon,
  type Interaction,
  type SectionStat,
} from "./payload";
import { siteOrigin, type Env } from "./env";
import { isBot, parseUA } from "./ua";
import { randomHex, utcDay } from "./maintenance";

export const MAX_BODY = 16_384;
const DAY_MS = 86_400_000;

/** Caller (index.ts) has already checked the Origin header against the allow-list. */
export async function ingest(request: Request, text: string, env: Env): Promise<void> {
  const ua = request.headers.get("User-Agent") ?? "";
  if (isBot(ua)) return;

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return;
  }
  const b = sanitize(raw);
  if (!b) return;

  const now = Date.now();
  // Client clock decides the storage day so that re-sends of the same view
  // land on the same primary key; fall back to server time if it is off.
  const start = Math.abs(b.st - now) < DAY_MS ? b.st : now;
  const day = utcDay(start);
  const cf = (request.cf ?? {}) as IncomingRequestCfProperties;
  const tz = typeof cf.timezone === "string" ? cf.timezone : "";
  const local = localParts(start, tz);
  const u = parseUA(ua);
  const ip = request.headers.get("CF-Connecting-IP") ?? "";
  const vid = ip ? await visitorHash(env.DB, ip, ua, new URL(siteOrigin(env)).host) : null;

  const [ref_host, ref_path] = splitRef(b.ref);
  const { lang: pageLang, home } = pageInfo(b.path);
  // Conversion: App Store / Play click, mailto click or email copy.
  const contact = b.ix.find((i) => i.k === "store" || i.k === "mailto" || i.k === "copy-email");
  const count = (k: string) => b.ix.filter((i) => i.k === k).length;
  const data = JSON.stringify({
    sections: b.sections,
    bands: b.bands,
    att: b.att,
    order: b.order,
    ix: b.ix,
    dev: b.dev,
    perf: b.perf,
    err: b.err,
  });

  await env.DB.prepare(
    `INSERT INTO views (
      day, id, ts, hour_utc, hour_local, weekday, vid, parts, path, page_lang, is_home, prev_path, seq, is_404,
      ref_host, ref_path, utm_source, utm_medium, utm_campaign, utm_term, utm_content, ad_click,
      country, region, city, continent, tz, eu, asn, as_org,
      browser, browser_ver, os, device, lang, vw, vh, dpr, pointer,
      t_total, t_visible, t_engaged, hidden_count, max_depth, scroll_stops, scroll_ups,
      clicks, rage, dead, contact, contact_kind, contact_ms, errors,
      ttfb, fcp, lcp, cls, inp, data
    ) VALUES (${Array(59).fill("?").join(",")})
    ON CONFLICT (day, id) DO UPDATE SET
      parts = MAX(views.parts, excluded.parts),
      t_total = MAX(views.t_total, excluded.t_total),
      t_visible = MAX(views.t_visible, excluded.t_visible),
      t_engaged = MAX(views.t_engaged, excluded.t_engaged),
      hidden_count = MAX(views.hidden_count, excluded.hidden_count),
      max_depth = MAX(views.max_depth, excluded.max_depth),
      scroll_stops = excluded.scroll_stops, scroll_ups = excluded.scroll_ups,
      clicks = excluded.clicks, rage = excluded.rage, dead = excluded.dead,
      contact = MAX(views.contact, excluded.contact),
      contact_kind = COALESCE(views.contact_kind, excluded.contact_kind),
      contact_ms = COALESCE(views.contact_ms, excluded.contact_ms),
      errors = excluded.errors,
      ttfb = COALESCE(excluded.ttfb, views.ttfb), fcp = COALESCE(excluded.fcp, views.fcp),
      lcp = COALESCE(excluded.lcp, views.lcp), cls = COALESCE(excluded.cls, views.cls),
      inp = COALESCE(excluded.inp, views.inp),
      data = excluded.data
    WHERE excluded.parts > views.parts`,
  )
    .bind(
      day, b.id, Math.round(start / 60_000) * 60, new Date(start).getUTCHours(),
      local.hour, local.weekday, vid, b.n, b.path, pageLang, home, b.prev || null, b.seq, b.is404,
      ref_host, ref_path, b.utm.source ?? null, b.utm.medium ?? null, b.utm.campaign ?? null,
      b.utm.term ?? null, b.utm.content ?? null, b.ad || null,
      str(cf.country, 2), str(cf.region, 80), str(cf.city, 80), str(cf.continent, 2), tz || null,
      cf.isEUCountry === "1" ? 1 : 0, typeof cf.asn === "number" ? cf.asn : null,
      str(cf.asOrganization, 120),
      u.browser, u.ver || null, u.os, u.device, b.dev.lang || null, b.dev.vw, b.dev.vh,
      b.dev.dpr, b.dev.ptr,
      b.tTotal, b.tVisible, b.tEngaged, b.hidden, b.depth, b.stops, b.ups,
      count("click") + count("store") + count("mailto") + count("copy-email") + count("outbound") + count("nav"),
      count("rage"), count("dead"), contact ? 1 : 0, contact?.k ?? null, contact?.t ?? null,
      b.errors,
      b.perf.ttfb ?? null, b.perf.fcp ?? null, b.perf.lcp ?? null, b.perf.cls ?? null,
      b.perf.inp ?? null, data,
    )
    .run();
}

// ---- visitor hash ---------------------------------------------------------
// Same idea as Plausible: SHA-256(daily salt + IP + UA + host). Nothing is
// stored on the device; once the cron deletes the salt the hash is unlinkable.
let saltCache: { day: string; salt: string } | null = null;

async function visitorHash(db: D1Database, ip: string, ua: string, host: string) {
  const day = utcDay(Date.now());
  if (saltCache?.day !== day) {
    let row = await db.prepare("SELECT salt FROM salts WHERE day = ?").bind(day).first<{ salt: string }>();
    if (!row) {
      await db.prepare("INSERT OR IGNORE INTO salts (day, salt) VALUES (?, ?)").bind(day, randomHex(32)).run();
      row = await db.prepare("SELECT salt FROM salts WHERE day = ?").bind(day).first<{ salt: string }>();
    }
    if (!row) return null;
    saltCache = { day, salt: row.salt };
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${saltCache.salt}|${ip}|${ua}|${host}`),
  );
  return Array.from(new Uint8Array(digest).slice(0, 8), (x) => x.toString(16).padStart(2, "0")).join("");
}

// ---- validation -----------------------------------------------------------
const int = (x: unknown, max: number, min = 0) =>
  typeof x === "number" && Number.isFinite(x) ? Math.min(max, Math.max(min, Math.round(x))) : min;
const optInt = (x: unknown, max: number) =>
  typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.min(max, Math.round(x)) : undefined;
const s = (x: unknown, max: number) =>
  typeof x === "string" ? x.replace(/[\u0000-\u001f]/g, "").slice(0, max) : "";
const str = (x: unknown, max: number) => s(x, max) || null;
const key = (x: unknown) => s(x, 40).replace(/[^\w-]/g, "");
const oneOf = <T extends string>(x: unknown, opts: readonly T[], d: T): T =>
  opts.includes(x as T) ? (x as T) : d;
const HOUR = 3_600_000;
const KINDS = ["click", "mailto", "copy-email", "copy-text", "store", "outbound", "nav", "rage", "dead", "menu"] as const;

function sanitize(x: unknown): Beacon | null {
  if (!x || typeof x !== "object") return null;
  const r = x as Record<string, unknown>;
  if (r.v !== SCHEMA_VERSION) return null;
  const id = s(r.id, 32);
  const path = normPath(s(r.path, 200));
  if (!/^[\w-]{8,32}$/.test(id) || !path.startsWith("/")) return null;

  const sections: Record<string, SectionStat> = {};
  if (r.sections && typeof r.sections === "object") {
    for (const [k, v] of Object.entries(r.sections as Record<string, unknown>).slice(0, 30)) {
      const sv = (v ?? {}) as Record<string, unknown>;
      const kk = key(k);
      if (kk) sections[kk] = { v: int(sv.v, 6 * HOUR), f: int(sv.f, 6 * HOUR, -1), r: sv.r === 1 ? 1 : 0 };
    }
  }
  const ix: Interaction[] = Array.isArray(r.ix)
    ? r.ix.slice(0, 40).flatMap((i) => {
        const o = (i ?? {}) as Record<string, unknown>;
        const k = oneOf(o.k, KINDS, "click");
        const ix: Interaction = { k, l: s(o.l, 80), s: key(o.s), t: int(o.t, 6 * HOUR) };
        const x = optInt(o.x, 1000);
        const y = optInt(o.y, 1000);
        if (x !== undefined && y !== undefined) Object.assign(ix, { x, y });
        return [ix];
      })
    : [];
  const bands = Array.from({ length: SCROLL_BANDS }, (_, i) =>
    int(Array.isArray(r.bands) ? r.bands[i] : 0, 6 * HOUR),
  );
  const att = Array.from({ length: ATT_SLOTS }, (_, i) =>
    int(Array.isArray(r.att) ? r.att[i] : 0, 6 * HOUR),
  );
  const utmIn = (r.utm ?? {}) as Record<string, unknown>;
  const utm: Beacon["utm"] = {};
  for (const f of ["source", "medium", "campaign", "term", "content"] as const) {
    const v = s(utmIn[f], 100);
    if (v) utm[f] = v;
  }
  const p = (r.perf ?? {}) as Record<string, unknown>;
  const d = (r.dev ?? {}) as Record<string, unknown>;
  return {
    v: SCHEMA_VERSION,
    id,
    n: int(r.n, 50, 1),
    st: int(r.st, Number.MAX_SAFE_INTEGER),
    path,
    prev: normPath(s(r.prev, 200)),
    seq: int(r.seq, 500, 1),
    is404: r.is404 === 1 ? 1 : 0,
    ref: s(r.ref, 300),
    utm,
    ad: s(r.ad, 20).replace(/[^\w]/g, ""),
    tTotal: int(r.tTotal, 24 * HOUR),
    tVisible: int(r.tVisible, 24 * HOUR),
    tEngaged: int(r.tEngaged, 24 * HOUR),
    hidden: int(r.hidden, 1000),
    depth: int(r.depth, 100),
    bands,
    att,
    stops: int(r.stops, 10_000),
    ups: int(r.ups, 10_000),
    sections,
    order: Array.isArray(r.order) ? r.order.slice(0, 30).map(key).filter(Boolean) : [],
    ix,
    perf: {
      ttfb: optInt(p.ttfb, 120_000),
      fcp: optInt(p.fcp, 120_000),
      lcp: optInt(p.lcp, 120_000),
      cls: optInt(p.cls, 100_000),
      inp: optInt(p.inp, 120_000),
      load: optInt(p.load, 300_000),
    },
    errors: int(r.errors, 1000),
    err: s(r.err, 200),
    dev: {
      vw: int(d.vw, 10_000),
      vh: int(d.vh, 10_000),
      dpr: Math.round(Math.min(8, Math.max(0, Number(d.dpr) || 1)) * 2) / 2,
      ptr: oneOf(d.ptr, ["coarse", "fine", "none"] as const, "none"),
      hover: d.hover === 1 ? 1 : 0,
      motion: oneOf(d.motion, ["reduce", "no-preference"] as const, "no-preference"),
      scheme: oneOf(d.scheme, ["dark", "light"] as const, "light"),
      lang: s(d.lang, 20).replace(/[^\w-]/g, ""),
      net: s(d.net, 10).replace(/[^\w-]/g, ""),
      save: d.save === 1 ? 1 : 0,
      orient: oneOf(d.orient, ["portrait", "landscape"] as const, "landscape"),
    },
  };
}

/** Drop index.html so /en/ and /en/index.html count as one page. Empty stays empty. */
function normPath(p: string): string {
  return p.replace(/\/index\.html$/, "/");
}

// Page languages of the site (see assets/js/locales.js). Pages live at /<code>/;
// the German page is the root.
const LANGS = new Set(["de", "en", "fr", "es", "it", "pt-br", "nl", "sv", "da", "pl", "cs", "hu", "ro", "ru", "uk", "tr", "ar", "he", "hi"]);

/** Language (from the path prefix) and whether this is a landing page (/ or /<lang>/). */
export function pageInfo(path: string): { lang: string | null; home: 0 | 1 } {
  if (path === "/") return { lang: "de", home: 1 };
  const m = path.match(/^\/([a-z]{2}(?:-[a-z]{2})?)\//);
  if (!m || !LANGS.has(m[1])) return { lang: null, home: 0 };
  return { lang: m[1], home: path === m[0] ? 1 : 0 };
}

function splitRef(ref: string): [string | null, string | null] {
  if (!ref) return [null, null];
  const i = ref.indexOf("/");
  return i < 0 ? [ref.toLowerCase(), null] : [ref.slice(0, i).toLowerCase(), ref.slice(i) || null];
}

function localParts(ms: number, tz: string): { hour: number | null; weekday: number | null } {
  if (!tz) return { hour: null, weekday: null };
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "numeric",
      hourCycle: "h23",
      weekday: "short",
    }).formatToParts(new Date(ms));
    const hour = Number(parts.find((p) => p.type === "hour")?.value);
    const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
      parts.find((p) => p.type === "weekday")?.value ?? "",
    );
    return { hour: Number.isFinite(hour) ? hour : null, weekday: wd >= 0 ? wd : null };
  } catch {
    return { hour: null, weekday: null };
  }
}

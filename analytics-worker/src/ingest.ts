// Beacon ingestion: validate, enrich with Cloudflare request metadata, upsert
// one row per page view. Never stores the IP address or the raw user agent.
import { SCHEMA_VERSION, type Beacon, type Interaction } from "./payload";
import { siteOrigin, type Env } from "./env";
import { isBot, parseUA } from "./ua";
import { randomHex, utcDay } from "./maintenance";
import { findConversion } from "./conversion";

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
  // Conversion: a mailto click or an outbound click to the App Store (contact_kind 'mailto' | 'store').
  const contact = findConversion(b.ix);
  const data = JSON.stringify({ ix: b.ix });

  await env.DB.prepare(
    `INSERT INTO views (
      day, id, ts, hour_utc, hour_local, weekday, vid, parts, path, page_lang, is_home, prev_path, seq, is_404,
      ref_host, ref_path, utm_source, utm_medium, utm_campaign, utm_term, utm_content, ad_click,
      country, region, continent, tz, eu,
      browser, browser_ver, os, device,
      t_total, t_visible, clicks, contact, contact_kind, contact_ms, data
    ) VALUES (${Array(38).fill("?").join(",")})
    ON CONFLICT (day, id) DO UPDATE SET
      parts = MAX(views.parts, excluded.parts),
      t_total = MAX(views.t_total, excluded.t_total),
      t_visible = MAX(views.t_visible, excluded.t_visible),
      clicks = excluded.clicks,
      contact = MAX(views.contact, excluded.contact),
      contact_kind = COALESCE(views.contact_kind, excluded.contact_kind),
      contact_ms = COALESCE(views.contact_ms, excluded.contact_ms),
      data = excluded.data
    WHERE excluded.parts > views.parts`,
  )
    .bind(
      day, b.id, Math.round(start / 60_000) * 60, new Date(start).getUTCHours(),
      local.hour, local.weekday, vid, b.n, b.path, pageLang, home, b.prev || null, b.seq, b.is404,
      ref_host, ref_path, b.utm.source ?? null, b.utm.medium ?? null, b.utm.campaign ?? null,
      b.utm.term ?? null, b.utm.content ?? null, b.ad || null,
      str(cf.country, 2), str(cf.region, 80), str(cf.continent, 2), tz || null,
      cf.isEUCountry === "1" ? 1 : 0,
      u.browser, u.ver || null, u.os, u.device,
      b.tTotal, b.tVisible, b.ix.length, contact ? 1 : 0, contact?.kind ?? null, contact?.t ?? null,
      data,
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
const s = (x: unknown, max: number) =>
  typeof x === "string" ? x.replace(/[\u0000-\u001f]/g, "").slice(0, max) : "";
const str = (x: unknown, max: number) => s(x, max) || null;
const HOUR = 3_600_000;
const KINDS = ["click", "mailto", "outbound", "nav", "menu"] as const;

function sanitize(x: unknown): Beacon | null {
  if (!x || typeof x !== "object") return null;
  const r = x as Record<string, unknown>;
  if (r.v !== SCHEMA_VERSION) return null;
  const id = s(r.id, 32);
  const path = normPath(s(r.path, 200));
  if (!/^[\w-]{8,32}$/.test(id) || !path.startsWith("/")) return null;

  const ix: Interaction[] = Array.isArray(r.ix)
    ? r.ix.slice(0, 40).flatMap((i) => {
        const o = (i ?? {}) as Record<string, unknown>;
        // Old cached clients also send rage/dead/copy/store kinds, section and x/y: dropped.
        if (!KINDS.includes(o.k as (typeof KINDS)[number])) return [];
        return [{ k: o.k as string, l: s(o.l, 80), t: int(o.t, 6 * HOUR) }];
      })
    : [];
  const utmIn = (r.utm ?? {}) as Record<string, unknown>;
  const utm: Beacon["utm"] = {};
  for (const f of ["source", "medium", "campaign", "term", "content"] as const) {
    const v = s(utmIn[f], 100);
    if (v) utm[f] = v;
  }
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
    ix,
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

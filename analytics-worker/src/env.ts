// Worker bindings and the origin allow-list shared by the request handler and ingestion.
export interface Env {
  DB: D1Database;
  STATS_PASSWORD?: string;
  /** Allowed site origin, e.g. https://skinmetrics.app */
  SITE_ORIGIN?: string;
  /** "1" also accepts http://localhost:* and http://127.0.0.1:* */
  ALLOW_LOCAL?: string;
}

export const DEFAULT_SITE_ORIGIN = "https://skinmetrics.app";
export const siteOrigin = (env: Env) => (env.SITE_ORIGIN || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");

const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

/** The request's Origin if it is allowed to send beacons, else null. A missing Origin is not allowed. */
export function allowedOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get("Origin");
  if (!origin) return null;
  if (origin === siteOrigin(env)) return origin;
  if (env.ALLOW_LOCAL === "1" && LOCAL.test(origin)) return origin;
  return null;
}

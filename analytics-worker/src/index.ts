// Cloudflare Worker for the Skinmetrics website analytics.
// Standalone: the site itself is static on GitHub Pages (another origin), so
// this Worker only serves /api/e (beacons) and /api/stats (private dashboard).
import { BEACON_PATH } from "./payload";
import { ingest, MAX_BODY } from "./ingest";
import { renderStats } from "./stats";
import { rotate } from "./maintenance";
import { allowedOrigin, siteOrigin, type Env } from "./env";

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === BEACON_PATH) {
      const origin = allowedOrigin(request, env);
      // CORS headers only for the allowed origin; everyone else gets a bare 204.
      const cors: Record<string, string> = origin
        ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" }
        : { Vary: "Origin" };
      if (request.method === "OPTIONS") {
        // Beacons are "simple" requests (text/plain), so browsers do not
        // preflight them. Answer sensibly anyway, for the allowed origin only.
        return new Response(null, {
          status: 204,
          headers: origin
            ? {
                ...cors,
                "Access-Control-Allow-Methods": "POST, OPTIONS",
                "Access-Control-Allow-Headers": "Content-Type",
                "Access-Control-Max-Age": "86400",
              }
            : cors,
        });
      }
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...cors, Allow: "POST, OPTIONS" } });
      if (origin) {
        // Read the (small) body now; the D1 write runs after the response.
        const len = Number(request.headers.get("Content-Length") ?? 0);
        const body = len > MAX_BODY ? "" : await request.text().catch(() => "");
        if (body && body.length <= MAX_BODY)
          ctx.waitUntil(ingest(request, body, env).catch((e) => console.error("ingest failed", e)));
      }
      // Same answer whether stored or dropped.
      return new Response(null, { status: 204, headers: cors });
    }
    if (url.pathname === "/api/stats" || url.pathname === "/api/stats/") {
      if (!(await authorized(request, env))) {
        return new Response("Authentication required", {
          status: 401,
          headers: { "WWW-Authenticate": 'Basic realm="Skinmetrics stats"', "X-Robots-Tag": "noindex" },
        });
      }
      const res = await renderStats(env.DB, url, siteOrigin(env));
      const headers = new Headers(res.headers);
      headers.set("Cache-Control", "no-store");
      headers.set("X-Robots-Tag", "noindex");
      return new Response(res.body, { status: res.status, headers });
    }
    return new Response("Not found", { status: 404, headers: { "X-Robots-Tag": "noindex" } });
  },
  async scheduled(_event, env): Promise<void> {
    await rotate(env.DB);
  },
} satisfies ExportedHandler<Env>;

async function authorized(request: Request, env: Env): Promise<boolean> {
  const secret = env.STATS_PASSWORD;
  if (!secret) return false;
  const header = request.headers.get("Authorization") ?? "";
  if (!header.startsWith("Basic ")) return false;
  let decoded = "";
  try {
    decoded = atob(header.slice(6));
  } catch {
    return false;
  }
  const password = decoded.slice(decoded.indexOf(":") + 1);
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(password)),
    crypto.subtle.digest("SHA-256", enc.encode(secret)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

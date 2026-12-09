// Daily cron: create today's visitor-hash salt, delete older salts (so past
// hashes can never be recomputed) and drop raw rows older than 25 months.
export const RETENTION_MONTHS = 25;

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export async function rotate(db: D1Database): Promise<void> {
  const now = Date.now();
  const today = utcDay(now);
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS);
  await db.batch([
    db.prepare("DELETE FROM salts WHERE day < ?").bind(today),
    db
      .prepare("INSERT OR IGNORE INTO salts (day, salt) VALUES (?, ?)")
      .bind(today, randomHex(32)),
    db.prepare("DELETE FROM views WHERE day < ?").bind(utcDay(cutoff.getTime())),
  ]);
}

export function randomHex(bytes: number): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
